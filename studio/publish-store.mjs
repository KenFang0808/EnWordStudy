import { randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { templateSchema } from "../src/models/input.ts";
import { instant, platformId, snapshot } from "./publish-analysis.mjs";

export class PublishError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function check(condition, status, message) {
  if (!condition) throw new PublishError(status, message);
}

export const normalizeWord = (word) => word.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
export const wordSchema = z.string().transform(normalizeWord).pipe(z.string().max(100).regex(/^[a-z]+(?:[- ][a-z]+)*$/));
export const fileSchema = z.string().regex(/^output\/(?:final\/(?:posted\/)?|previews\/)[a-z0-9][a-z0-9._-]*\.mp4$/i);
export const details = {
  voice: z.string().trim().min(1).max(100).nullable().default(null),
  template: templateSchema.unwrap().nullable().default(null),
};

const recordSchema = z.strictObject({
  id: z.uuid(),
  word: wordSchema,
  pos: z.string().nullable(),
  ...details,
  duration: z.number().positive().nullable(),
  file: fileSchema.nullable(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/).nullable(),
  copy: z.strictObject({
    title: z.string(), description: z.string(), topics: z.array(z.string()),
  }).nullable(),
  createdAt: instant,
  exportedAt: instant.nullable(),
  publishedAt: instant.nullable(),
  platformId: platformId.nullable(),
  status: z.enum(["draft", "exported", "published"]),
  metrics: snapshot.nullable(),
}).refine((r) =>
  (r.status === "published") === Boolean(r.platformId) &&
  (!r.metrics || r.metrics.platformId === r.platformId) &&
  (r.status === "published" || (r.sha256 && r.file && r.copy && !r.publishedAt)) &&
  (r.status !== "exported" || r.exportedAt) &&
  (r.status !== "draft" || !r.exportedAt)
);

const ledger = z.strictObject({
  version: z.literal(1),
  records: z.array(recordSchema),
}).refine(({ records }) => ["id", "word", "platformId", "sha256"].every((key) => {
  const values = records.map((r) => r[key]).filter(Boolean);
  return new Set(values).size === values.length;
}));

// Only fixed application paths or fileSchema-checked inventory paths enter here.
export async function localPath(root, relative) {
  let path = root;
  for (const name of relative.split("/")) {
    check(name && name !== "." && name !== ".." && !name.includes("\\"), 400, "路径无效");
    path = join(path, name);
    const stat = await lstat(path).catch((error) => {
      if (error.code !== "ENOENT") throw error;
    });
    check(!stat?.isSymbolicLink(), 409, "发布模块不读取或写入符号链接");
  }
  return path;
}

async function optionalJson(root, name, fallback) {
  const path = await localPath(root, name);
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return fallback;
    throw new PublishError(500, `无法读取 ${name}，请检查文件后重试`);
  }
}

const ledgerName = "data/publish/records.json";
export async function readRecords(root) {
  const result = ledger.safeParse(await optionalJson(root, ledgerName, { version: 1, records: [] }));
  check(result.success, 500, "发布记录损坏或版本不兼容，已停止处理");
  return result.data.records;
}

// Lock the entire read/check/write transaction, including media verification.
export async function transaction(root, change) {
  const dir = await localPath(root, "data/publish");
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const lock = join(dir, ".lock");
  await mkdir(lock).catch((error) => {
    if (error.code === "EEXIST") throw new PublishError(409, "正在处理其他发布操作，请稍后重试");
    throw error;
  });
  const tmp = join(dir, `${randomUUID()}.tmp`);
  try {
    const records = await readRecords(root);
    const result = await change(records, dir);
    const next = ledger.parse({ version: 1, records });
    await writeFile(tmp, JSON.stringify(next, null, 2), { flag: "wx", mode: 0o600, flush: true });
    await rename(tmp, join(root, ledgerName));
    return result;
  } finally {
    await Promise.all([rm(tmp, { force: true }), rm(lock, { recursive: true, force: true })]);
  }
}

export async function catalogEntries(root) {
  const rows = await optionalJson(root, "data/words/catalog.json", []);
  check(Array.isArray(rows), 500, "本地词库格式错误");
  const catalog = new Map();
  for (const row of rows) {
    const word = wordSchema.parse(row.word);
    if (!catalog.has(word) || row.style === "bilingual") catalog.set(word, row);
  }
  return catalog;
}

const postedDir = "output/final/posted";
export async function inventory(root, catalog, postedOnly = false) {
  const files = [];
  const words = [...catalog.keys()].sort((a, b) => b.length - a.length);
  for (const dir of postedOnly ? [postedDir] : ["output/final", "output/previews", postedDir]) {
    const path = await localPath(root, dir);
    const entries = await readdir(path, { withFileTypes: true }).catch((error) => {
      if (error.code === "ENOENT") return [];
      throw error;
    });
    for (const entry of entries) {
      const file = `${dir}/${entry.name}`;
      if (!entry.isFile() || !fileSchema.safeParse(file).success) continue;
      const stem = entry.name.slice(0, -4).toLowerCase();
      const word = words.find((key) => stem === key || stem.startsWith(key + "-") ||
        stem.startsWith(key + ".") || stem.startsWith(key + "_")) ?? stem.match(/^[a-z]+/)?.[0];
      if (!word) continue;
      files.push({ file, word, historical: dir === postedDir });
    }
  }
  return files.sort((a, b) => a.file.localeCompare(b.file));
}

export function wordSets(records, files) {
  return {
    words: [...new Set(records.filter((r) => r.status === "published").map((r) => r.word))].sort(),
    blockedWords: [...new Set([...records, ...files.filter((f) => f.historical)].map((r) => r.word))].sort(),
  };
}

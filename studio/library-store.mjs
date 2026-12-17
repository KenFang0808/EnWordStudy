import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, readFile, readdir, rename, rm, rmdir } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import {
  VOCABULARY_SECTION_IDS,
  vocabularyCatalogSchema,
  vocabularyEntrySchema,
} from "../src/models/vocabulary.ts";

export class LibraryError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const keyOf = (entry) => `${entry.word.toLowerCase()}:${entry.style}`;
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");

// The generator strips unknown keys. Refuse them here instead of quietly
// dropping local fields or copying unrelated data into a snapshot.
const entrySchema = vocabularyEntrySchema
  .extend({
    categories: z
      .array(
        z
          .string()
          .min(1)
          .max(32)
          .regex(/^[^\p{C},，]+$/u),
      )
      .max(12)
      .refine((tags) => tags.every((tag) => tag === tag.trim()) && new Set(tags).size === tags.length)
      .optional(),
    sections: z.array(vocabularyEntrySchema.shape.sections.element.strict()).length(4),
  })
  .strict();

function validate(raw) {
  const result = z.array(entrySchema).safeParse(raw);
  if (!result.success) {
    const path = result.error.issues[0].path.join(".");
    throw new LibraryError(
      422,
      `词库格式错误${path ? `（${path}）` : ""}，请检查必填内容、分类、列表长度和未知字段。`,
    );
  }
  const entries = result.data;
  if (!vocabularyCatalogSchema.safeParse(entries).success) {
    throw new LibraryError(422, "同一单词和语言的词条不能重复。");
  }
  for (const entry of entries) {
    if (entry.sections.some((section, i) => section.id !== VOCABULARY_SECTION_IDS[i])) {
      throw new LibraryError(422, `${keyOf(entry)} 的章节须依次为释义、用法、例句、辨析。`);
    }
  }
  return entries;
}

const snapshotPattern = /^(\d{13})-(manual|save|restore)-([a-f0-9]{64})\.json$/;
function describe(id) {
  const match = snapshotPattern.exec(id);
  if (!match) throw new LibraryError(400, "无效的备份编号。");
  const [, timestamp, reason, revision] = match;
  return { id, createdAt: new Date(Number(timestamp)).toISOString(), reason, revision };
}

async function stat(path) {
  try {
    const info = await lstat(path);
    if (info.isSymbolicLink()) throw new LibraryError(409, "词库路径不能是符号链接。");
    return info;
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

async function readCatalog(path, snapshot) {
  const info = await stat(path);
  if (snapshot && !info) throw new LibraryError(404, "未找到备份。");
  if (info && !info.isFile()) throw new LibraryError(409, "词库路径不是普通文件。");
  const bytes = info
    ? await readFile(path, { flag: constants.O_RDONLY | constants.O_NOFOLLOW })
    : Buffer.from("[]\n");
  const revision = digest(bytes);
  if (snapshot && revision !== snapshot.revision) {
    throw new LibraryError(422, "备份内容与校验值不符，已停止操作。");
  }
  let raw;
  try {
    raw = JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes));
  } catch {
    throw new LibraryError(422, "词库不是有效的 UTF-8 JSON。");
  }
  return { bytes, revision, raw, entries: validate(raw) };
}

async function atomicWrite(directory, name, bytes, beforeReplace) {
  const temp = join(directory, `.library-${randomUUID()}.tmp`);
  const file = await open(temp, "wx", 0o600);
  try {
    try {
      await file.writeFile(bytes);
      await file.sync();
    } finally {
      await file.close();
    }
    await beforeReplace?.();
    await rename(temp, join(directory, name));
  } catch (error) {
    await rm(temp, { force: true });
    throw error;
  }
}

function diff(current, target) {
  const index = (entries) => new Map(entries.map((entry) => [keyOf(entry), entry]));
  const from = index(current);
  const to = index(target);
  const changes = [];
  for (const key of new Set([...from.keys(), ...to.keys()])) {
    const before = from.get(key) ?? null;
    const after = to.get(key) ?? null;
    if (!isDeepStrictEqual(before, after)) changes.push({ key, before, after });
  }
  return changes;
}

function editedBytes(current, { entry, originalKey }) {
  const [next] = validate([entry]);
  const index = current.entries.findIndex((item) => keyOf(item) === originalKey);
  if (originalKey && index === -1) throw new LibraryError(409, "原词条已不存在。");
  if (current.entries.some((item, i) => i !== index && keyOf(item) === keyOf(next))) {
    throw new LibraryError(409, "该单词的同语言版本已存在。");
  }
  if (isDeepStrictEqual(current.entries[index], next)) return current.bytes;
  // Keep untouched records in their original shape (including omitted style).
  const raw = [...current.raw];
  raw[index === -1 ? raw.length : index] = next;
  validate(raw);
  return Buffer.from(`${JSON.stringify(raw, null, 2)}\n`);
}

function checkRevision(current, revision) {
  if (current.revision !== revision) {
    throw new LibraryError(409, "词库已变更，请保留草稿并刷新后重新核对。");
  }
}

export async function libraryOperation(root, action, input) {
  const data = join(root, "data");
  const words = join(data, "words");
  const history = join(words, "history");
  const catalog = join(words, "catalog.json");
  const writing = ["save", "backup", "restore"].includes(action);
  for (const directory of [data, words, history]) {
    const info = await stat(directory);
    if (info && !info.isDirectory()) throw new LibraryError(409, "词库目录不可用。");
    if (writing && !info) await mkdir(directory, { recursive: true, mode: 0o700 });
  }
  const loadSnapshot = (id) => {
    const snapshot = describe(id);
    return readCatalog(join(history, id), snapshot);
  };
  if (!writing) {
    const { revision, entries } = await readCatalog(catalog);
    if (action === "diff") {
      const target = await loadSnapshot(input.id);
      return { revision, id: input.id, changes: diff(entries, target.entries) };
    }
    const names = (await stat(history)) ? await readdir(history) : [];
    const snapshots = names
      .filter((name) => snapshotPattern.test(name))
      .sort()
      .reverse()
      .map(describe);
    return { revision, entries, history: snapshots };
  }

  const lock = join(words, ".library.lock");
  try {
    await mkdir(lock, { mode: 0o700 });
  } catch (error) {
    if (error.code === "EEXIST") throw new LibraryError(409, "词库正在写入，请稍后重试。");
    throw error;
  }
  try {
    const current = await readCatalog(catalog);
    checkRevision(current, input.revision);
    const manual = action === "backup";
    const next =
      action === "restore"
        ? (await loadSnapshot(input.id)).bytes
        : manual
          ? current.bytes
          : editedBytes(current, input);
    if (!manual && next.equals(current.bytes)) return { revision: current.revision, backup: null };

    const reason = manual ? "manual" : action;
    let time = Date.now();
    let id;
    do {
      id = `${time++}-${reason}-${current.revision}.json`;
    } while (await stat(join(history, id)));
    await atomicWrite(history, id, current.bytes);
    if (!manual) {
      await atomicWrite(words, "catalog.json", next, async () => {
        checkRevision(await readCatalog(catalog), current.revision);
      });
    }
    return { revision: digest(next), backup: describe(id) };
  } finally {
    await rmdir(lock);
  }
}

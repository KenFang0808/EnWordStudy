import { randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { z } from "zod";
import { analyze, instant, partOfSpeech, platformId, snapshot } from "./publish-analysis.mjs";
import { checkLegacyCopies, cover, inspect, makePackage } from "./publish-media.mjs";
import {
  catalogEntries, check, details, fileSchema, inventory, PublishError, readRecords,
  transaction, wordSchema, wordSets,
} from "./publish-store.mjs";

export { normalizeWord } from "./publish-store.mjs";

export async function publishedWords(root = process.cwd()) {
  const records = await readRecords(root);
  return new Set(records.filter((r) => r.status === "published").map((r) => r.word));
}

async function guard(root) {
  const records = await readRecords(root);
  const posted = await inventory(root, await catalogEntries(root), true);
  return wordSets(records, posted);
}

export async function blockedWords(root = process.cwd()) {
  return new Set((await guard(root)).blockedWords);
}

const confirmation = {
  confirmed: z.literal(true), platformId,
  publishedAt: instant.refine((date) => Date.parse(date) <= Date.now()).nullable().default(null),
};
const id = z.uuid();
const requests = new Map([
  ["draft", z.strictObject({ file: fileSchema, ...details })],
  ["history", z.strictObject({
    word: wordSchema, file: fileSchema.optional(), duration: z.number().positive().optional(),
    ...details, ...confirmation,
  })],
  ["export", z.strictObject({ id, repeat: z.boolean().optional() })],
  ["confirm", z.strictObject({ id, ...confirmation })],
  ["discard", z.strictObject({ id, confirmed: z.literal(true) })],
  ["metrics", z.strictObject({ authorized: z.literal(true), rows: z.array(snapshot).min(1).max(500) })],
]);

function generateCopy(word, entry) {
  const title = `每天一个英语单词｜${word}`;
  const description = [
    [word, entry?.pronunciation, entry?.partOfSpeech].filter(Boolean).join(" "),
    entry?.definition, entry?.examples?.[0], `试着用 ${word} 造个句子吧！`,
  ].filter(Boolean).join("\n");
  return { title, description, topics: ["#英语学习", "#每日一词", "#英语词汇", `#${word.replace(/[- ]/g, "")}`] };
}

function getRecord(records, id) {
  const record = records.find((row) => row.id === id);
  check(record, 404, "未找到发布记录");
  return record;
}

function checkId(records, platformId) {
  check(!records.some((r) => r.platformId === platformId), 409, "平台作品 ID 已登记");
}

async function createRecord(root, records, body, historical) {
  const catalog = await catalogEntries(root);
  const files = await inventory(root, catalog);
  const item = files.find((f) => f.file === body.file);
  if (body.file) {
    check(item && item.historical === historical, 400, "请从对应的本地成片列表选择文件");
    check(!historical || item.word === body.word, 400, "词条与历史文件不一致");
  }
  const word = historical ? body.word : item.word;
  check(!records.some((r) => r.word === word), 409, "该词已有发布记录或草稿");
  if (historical) checkId(records, body.platformId);
  else check(!files.some((f) => f.historical && f.word === word), 409, "该词已有 posted 历史成片，请核对后补录");
  const media = body.file ? await inspect(root, body.file) : { duration: body.duration ?? null, sha256: null };
  check(!media.sha256 || !records.some((r) => r.sha256 === media.sha256), 409, "同一视频内容已登记");
  if (!historical) await checkLegacyCopies(root, body.file, media.sha256, files);
  const entry = catalog.get(word);
  const record = {
    id: randomUUID(), word, pos: partOfSpeech(entry?.partOfSpeech),
    voice: body.voice, template: body.template, file: body.file ?? null, ...media,
    createdAt: new Date().toISOString(), exportedAt: null, metrics: null,
    status: historical ? "published" : "draft",
    publishedAt: body.publishedAt ?? null, platformId: body.platformId ?? null,
    copy: historical ? null : generateCopy(word, entry),
  };
  records.unshift(record);
  return { record };
}

function importMetrics(records, rows) {
  const seen = new Set();
  for (const [index, row] of rows.entries()) {
    const label = `第 ${index + 1} 行：`;
    const record = records.find((r) => r.status === "published" && r.platformId === row.platformId);
    check(record, 404, label + "没有此平台作品 ID 的已发布记录");
    check(!seen.has(row.platformId), 409, label + "同批作品 ID 重复");
    seen.add(row.platformId);
    const at = Date.parse(row.asOf);
    check(at <= Date.now() && (!record.publishedAt || at >= Date.parse(record.publishedAt)),
      400, label + "快照不能早于发布或晚于当前时间");
    check(!record.metrics || at > Date.parse(record.metrics.asOf), 409, label + "请提供更新的累计快照");
    check(record.duration == null || record.duration >= 3 ||
      (row.retained3s == null && row.retentionRate == null), 400, label + "不足 3 秒的作品没有 3 秒留存");
    record.metrics = row;
  }
  return { imported: rows.length };
}

async function update(root, records, action, body) {
  if (action === "metrics") return importMetrics(records, body.rows);
  if (action === "draft" || action === "history") return createRecord(root, records, body, action === "history");
  const record = getRecord(records, body.id);
  check(record.status !== "published", 409, "已发布，不可重复操作");
  if (action === "discard") {
    records.splice(records.indexOf(record), 1);
    return { discarded: record.id };
  }
  check(action === "confirm" && record.status === "exported", 409, "请先生成上传包，再人工回填");
  checkId(records, body.platformId);
  Object.assign(record, { status: "published", platformId: body.platformId, publishedAt: body.publishedAt });
  return { record };
}

async function download(root, body, res) {
  let temp;
  try {
    const result = await transaction(root, async (records, dir) => {
      const record = getRecord(records, body.id);
      check(record.status === "draft" || (record.status === "exported" && body.repeat), 409,
        "作品已发布或已打包，请勿重复上传");
      const posted = await inventory(root, await catalogEntries(root), true);
      check(!posted.some((f) => f.word === record.word), 409, "发现 posted 历史成片，请先核对");
      await checkLegacyCopies(root, record.file, record.sha256, posted);
      temp = await mkdtemp(join(dir, ".export-"));
      const zip = await makePackage(root, record, temp);
      record.status = "exported";
      record.exportedAt = new Date().toISOString();
      return { zip, word: record.word };
    });
    res.setHeader("Content-Type", "application/zip");
    res.setHeader("Content-Length", (await stat(result.zip)).size);
    res.setHeader("Content-Disposition", `attachment; filename="${result.word}-upload.zip"`);
    await pipeline(createReadStream(result.zip), res);
  } finally {
    if (temp) await rm(temp, { recursive: true, force: true });
  }
}

async function bodyOf(req, schema) {
  check(/^application\/json(?:\s*;|$)/i.test(req.headers["content-type"] ?? ""), 415, "请使用 JSON");
  const chunks = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > 512 * 1024) {
      req.resume();
      throw new PublishError(413, "请求超过 512 KiB");
    }
    chunks.push(chunk);
  }
  let input;
  try {
    input = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new PublishError(400, "请检查 JSON 格式");
  }
  const result = schema.safeParse(input);
  if (!result.success) {
    const path = result.error.issues[0].path.join(".");
    throw new PublishError(400, `${path || "请求"} 数据无效，请检查字段、类型、范围和确认项`);
  }
  return result.data;
}

function json(res, data, status = 200) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(JSON.stringify(data));
}

async function dashboard(root) {
  const records = await readRecords(root);
  const catalog = await catalogEntries(root);
  const files = await inventory(root, catalog);
  const excluded = new Set([...files, ...records].map((r) => r.word));
  return { records, files, ...wordSets(records, files), analysis: analyze(records, catalog, excluded) };
}

export function createPublishHandler(root) {
  return async (req, res, url) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    try {
      const match = /^\/api\/publish(?:\/([a-z]+))?$/.exec(url.pathname);
      check(match, 404, "无此发布接口");
      const action = match[1];
      if (req.method === "GET") {
        if (!action) return json(res, await dashboard(root));
        if (action === "words") return json(res, await guard(root));
        if (action === "cover") {
          const record = getRecord(await readRecords(root), url.searchParams.get("id"));
          check(record.file && record.sha256, 404, "未关联本地成片");
          const image = await cover(root, record);
          res.setHeader("Content-Type", "image/jpeg");
          return res.end(image);
        }
        throw new PublishError(404, "无此发布接口");
      }
      check(req.method === "POST", 405, "仅支持 GET 和 POST");
      check(requests.has(action), 404, "无此发布接口");
      const body = await bodyOf(req, requests.get(action));
      if (action === "export") return await download(root, body, res);
      json(res, await transaction(root, (records) => update(root, records, action, body)));
    } catch (error) {
      if (res.headersSent || res.destroyed) return res.destroy();
      if (error instanceof PublishError) return json(res, { error: error.message }, error.status);
      json(res, { error: "本地发布操作失败，请检查文件格式、权限与可用空间" }, 500);
    }
  };
}

export async function handle(req, res, url) {
  return createPublishHandler(process.cwd())(req, res, url);
}

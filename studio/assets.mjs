import { randomUUID } from "node:crypto";
import {
  linkSync, lstatSync, mkdirSync, readFileSync, readdirSync,
  renameSync, unlinkSync, writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { crc32, inflateSync } from "node:zlib";
import { illustrationSlots } from "../src/agents/illustrationAgent.ts";
import { resolvePrompt } from "../src/agents/voiceConfig.ts";

export class StudioError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export const wordPattern = /^[a-z]+(?:-[a-z]+)*$/;
export const moviePattern = /^([\w-]+)-v(\d+)\.mp4$/;
const info = (file) => lstatSync(file, { throwIfNoEntry: false });

// Only the project and the configured IndexTTS installation are trusted roots.
// Reject symlinks at every existing level, even before creating a new file.
export function localPath(root, ...parts) {
  let path = root;
  for (const part of parts) {
    if (!/^[\w.-]+$/.test(part) || part === ".." || part === ".")
      throw new StudioError(404, "路径无效");
    path = join(path, part);
    if (info(path)?.isSymbolicLink()) throw new StudioError(403, "不支持符号链接");
  }
  return path;
}

function list(path) {
  return info(path)?.isDirectory() ? readdirSync(path, { withFileTypes: true }) : [];
}

export function localConfig(root) {
  const file = localPath(root, ".env");
  const env = {};
  const allowed = new Set([
    "INDEX_TTS_ROOT", "INDEX_TTS_PYTHON", "INDEX_TTS_DEVICE", "INDEX_TTS_MODEL_DIR",
    "INDEX_TTS_BATCH_REUSE", "IMAGE_MODEL",
  ]);
  // The CLI loads .env again, but only for undefined values. Shadow its keys
  // including unrelated credentials; never copy the parent's whole environment.
  if (info(file)?.isFile()) {
    for (const line of readFileSync(file, "utf8").split("\n")) {
      const split = line.indexOf("=");
      const name = line.slice(0, split).trim();
      if (split < 1 || !/^[A-Za-z_]\w*$/.test(name)) continue;
      const text = line.slice(split + 1).trim().replace(/^(["'])(.*)\1$/, "$2");
      env[name] = allowed.has(name) ? text : "";
    }
  }
  for (const name of [...allowed, "PATH", "HOME", "LANG", "TMPDIR"]) {
    if (process.env[name] !== undefined) env[name] = process.env[name];
  }
  const tts = resolve(root, env.INDEX_TTS_ROOT?.trim() || "/Users/bytedance/index-tts");
  return {
    tts,
    env: {
      ...env, INDEX_TTS_ROOT: tts, HF_HUB_OFFLINE: "1", TRANSFORMERS_OFFLINE: "1",
      IMAGE_FORCE_REGEN: "0", IMAGE_API_KEY: "", OPENAI_API_KEY: "",
      FISH_API_KEY: "", ELEVENLABS_API_KEY: "", ANTHROPIC_API_KEY: "",
    },
  };
}

export function catalog(root) {
  const file = localPath(root, "data", "words", "catalog.json");
  const words = { en: [], zh: [] };
  if (!info(file)?.isFile()) return words;
  const entries = JSON.parse(readFileSync(file, "utf8"));
  for (const entry of entries) {
    const word = entry.word?.toLowerCase();
    const style = entry.style ?? "en";
    if (word && wordPattern.test(word) && ["en", "bilingual"].includes(style))
      words[style === "en" ? "en" : "zh"].push(word);
  }
  for (const key of ["en", "zh"]) words[key] = [...new Set(words[key])].sort();
  return words;
}

export function voices(tts) {
  const items = new Map();
  function add(name, parts, source) {
    if (!/^[a-zA-Z0-9][\w-]{0,79}$/.test(name)) return;
    try {
      const path = localPath(tts, ...parts);
      const stat = info(path);
      // The CLI gives named presets precedence over example WAVs.
      if (stat?.isFile() && stat.size && resolvePrompt(tts, name) === path)
        items.set(name, { name, source, size: stat.size, path });
    } catch {
      // Unsupported names, missing presets and symlinks are not selectable.
    }
  }
  for (const entry of list(localPath(tts, "outputs", "presets"))) {
    if (entry.isDirectory())
      add(entry.name, ["outputs", "presets", entry.name, "prompt.wav"], "预设");
  }
  for (const entry of list(localPath(tts, "examples"))) {
    if (entry.isFile() && entry.name.endsWith(".wav"))
      add(entry.name.slice(0, -4).replaceAll("_", "-"), ["examples", entry.name], "示例");
  }
  return items;
}

const videoDirs = new Map([
  ["", ["output", "final"]],
  ["posted/", ["output", "final", "posted"]],
  ["previews/", ["output", "previews"]],
]);
const videoName = /^[a-zA-Z0-9][\w.-]*\.mp4$/;

export function moviePath(root, file) {
  const prefix = file?.slice(0, file.lastIndexOf("/") + 1);
  const name = file?.slice(prefix.length);
  if (!videoDirs.has(prefix) || !videoName.test(name))
    throw new StudioError(404, "成片不存在");
  return localPath(root, ...videoDirs.get(prefix), name);
}

export function movies(root) {
  const result = [];
  for (const [prefix, parts] of videoDirs) {
    const dir = localPath(root, ...parts);
    for (const entry of list(dir)) {
      if (!entry.isFile() || !videoName.test(entry.name)) continue;
      const stat = info(localPath(dir, entry.name));
      if (!stat?.size) continue;
      const match = moviePattern.exec(entry.name);
      result.push({
        file: prefix + entry.name, stem: match?.[1] ?? entry.name.slice(0, -4),
        version: match ? Number(match[2]) : null, updated: stat.mtimeMs, size: stat.size,
      });
    }
  }
  return result.sort((a, b) => b.updated - a.updated);
}

export function artwork(root, word) {
  const words = catalog(root);
  if (!words.en.includes(word) && !words.zh.includes(word))
    throw new StudioError(400, "请选择本地词库中的单词");
  const dir = localPath(root, "public", "illustrations", word);
  return illustrationSlots.map((slot) => {
    const path = localPath(dir, `${slot}.png`);
    const stat = info(path);
    return { slot, path, size: stat?.isFile() ? stat.size : 0, updated: stat?.mtimeMs };
  });
}

export function artFile(root, word, slot) {
  const item = artwork(root, word).find((entry) => slot === entry.slot);
  if (!item) throw new StudioError(400, "无效图位");
  return item;
}

// Accept only bounded, non-interlaced 8-bit RGB/RGBA artwork. The renderer
// also checks PNG integrity, but never let a bad import replace a usable slot.
function checkPng(bytes) {
  const invalid = () => { throw new StudioError(400, "需要完整的 3:2 PNG（8 位 RGB/RGBA、非隔行，最大宽度 4096）"); };
  if (bytes.length < 57 || bytes.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a" ||
      bytes.readUInt32BE(8) !== 13 || bytes.toString("ascii", 12, 16) !== "IHDR") invalid();
  const w = bytes.readUInt32BE(16), h = bytes.readUInt32BE(20);
  if (!w || w > 4096 || w * 2 !== h * 3 || bytes[24] !== 8 ||
      ![2, 6].includes(bytes[25]) || bytes.readUIntBE(26, 3)) invalid();
  const stride = w * (bytes[25] === 2 ? 3 : 4) + 1;
  const data = [];
  for (let at = 8; at + 12 <= bytes.length;) {
    const end = at + 8 + bytes.readUInt32BE(at);
    if (end + 4 > bytes.length || crc32(bytes.subarray(at + 4, end)) !== bytes.readUInt32BE(end)) invalid();
    const type = bytes.toString("latin1", at + 4, at + 8);
    if (type === "IDAT") data.push(bytes.subarray(at + 8, end));
    if (type === "IEND" && end === at + 8 && end + 4 === bytes.length) {
      try {
        const rows = inflateSync(Buffer.concat(data), { maxOutputLength: h * stride });
        if (rows.length !== h * stride) invalid();
        for (let i = 0; i < rows.length; i += stride) if (rows[i] > 4) invalid();
        return;
      } catch { invalid(); }
    }
    at = end + 4;
  }
  invalid();
}

export function importArt(root, word, slot, bytes, revision) {
  checkPng(bytes);
  const { path, updated } = artFile(root, word, slot);
  if (String(updated ?? 0) !== revision) throw new StudioError(409, "图位已变化，请刷新确认");
  mkdirSync(dirname(path), { recursive: true });
  if (updated !== undefined) {
    const backup = localPath(root, "data", "studio", "art-backups", word, `${slot}-${randomUUID()}.png`);
    mkdirSync(dirname(backup), { recursive: true });
    linkSync(path, backup);
  }
  const tmp = `${path}.${randomUUID()}.tmp`;
  writeFileSync(tmp, bytes, { flag: "wx" });
  try {
    renameSync(tmp, path);
  } catch (error) {
    unlinkSync(tmp);
    throw error;
  }
}

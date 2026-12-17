import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { copyFile, lstat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { check, localPath, PublishError } from "./publish-store.mjs";

const execute = promisify(execFile);
async function run(command, args, cwd) {
  try {
    const { stdout } = await execute(command, args, {
      cwd, timeout: 90_000, maxBuffer: 16 * 1024 * 1024, encoding: "buffer",
      env: { PATH: process.env.PATH },
    });
    return stdout;
  } catch {
    throw new PublishError(422, `${command} 处理失败，请检查本地工具、成片和可用空间`);
  }
}

async function digest(path) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

async function source(root, file) {
  const path = await localPath(root, file);
  const stat = await lstat(path).catch(() => null);
  check(stat?.isFile() && stat.size, 409, "成片不存在或为空");
  return path;
}

// Legacy posted files have no stored digest. Only hash possible byte-for-byte copies.
export async function checkLegacyCopies(root, file, sha256, inventory) {
  const size = (await lstat(await source(root, file))).size;
  for (const item of inventory) {
    if (!item.historical) continue;
    const path = await localPath(root, item.file);
    const stat = await lstat(path);
    if (stat.isFile() && stat.size === size) {
      check(await digest(path) !== sha256, 409, "posted 中存在内容完全相同的成片，请先核对");
    }
  }
}

const inputFlags = ["-v", "error", "-protocol_whitelist", "file", "-f", "mov"];

export async function inspect(root, file) {
  const path = await source(root, file);
  const data = JSON.parse(await run("ffprobe", [
    ...inputFlags, "-show_entries", "stream=codec_type:format=duration", "-of", "json", path,
  ]));
  const duration = Number(data.format?.duration);
  check(Number.isFinite(duration) && duration > 0 &&
    ["video", "audio"].every((type) => data.streams?.some((s) => s.codec_type === type)),
  422, "成片必须包含音视频流和有效时长");
  return { duration, sha256: await digest(path) };
}

async function verifiedFrame(path, sha256) {
  check(await digest(path) === sha256, 409, "成片内容已变，请核对版本后重新建稿");
  const image = await run("ffmpeg", [
    "-nostdin", ...inputFlags, "-i", path, "-map", "0:v:0", "-frames:v", "1",
    "-q:v", "2", "-c:v", "mjpeg", "-f", "image2pipe", "pipe:1",
  ]);
  check(image.length, 422, "未提取到封面");
  return image;
}

export async function cover(root, record) {
  return verifiedFrame(await source(root, record.file), record.sha256);
}

export async function makePackage(root, record, dir) {
  const path = join(dir, "video.mp4");
  await copyFile(await source(root, record.file), path);
  await writeFile(join(dir, "cover.jpg"), await verifiedFrame(path, record.sha256));
  const { title, description, topics } = record.copy;
  await writeFile(join(dir, "caption.txt"), `${title}\n\n${description}\n\n${topics.join(" ")}\n`);
  await run("zip", ["-q", "-0", "-X", "upload.zip", "video.mp4", "cover.jpg", "caption.txt"], dir);
  return join(dir, "upload.zip");
}

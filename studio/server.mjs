import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { createServer } from "node:http";
import { basename, extname, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import {
  artFile, artwork, catalog, importArt, localConfig, localPath, moviePath,
  movies, StudioError, voices,
} from "./assets.mjs";
import { createQueue } from "./jobs.mjs";

const host = "127.0.0.1";
const publicDir = fileURLToPath(new URL("./public/", import.meta.url));
const types = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".mp4": "video/mp4", ".wav": "audio/wav", ".png": "image/png",
};

function guard(req, res) {
  res.setHeader("Content-Security-Policy", "default-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'");
  res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Cache-Control", "no-store");
  const authority = req.headers.host;
  const port = req.socket.localPort;
  if (req.socket.remoteAddress !== host ||
      ![`${host}:${port}`, `localhost:${port}`].includes(authority) ||
      req.headersDistinct.host?.length !== 1)
    throw new StudioError(403, "仅允许本机访问");
  const origin = `http://${authority}`;
  const write = req.method !== "GET" && req.method !== "HEAD";
  if ((write || req.headers.origin !== undefined) && req.headers.origin !== origin)
    throw new StudioError(403, "请从本机工作台发起请求");
  if (req.headers["sec-fetch-site"] === "cross-site")
    throw new StudioError(403, "不允许跨站访问");
  if (!req.url.startsWith("/") || req.url.startsWith("//") || req.url.includes("\\"))
    throw new StudioError(400, "无效地址");
  const url = new URL(req.url, origin);
  if (url.origin !== origin || url.pathname !== req.url.split("?")[0])
    throw new StudioError(400, "无效路径");
  return url;
}

function json(res, status, data) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(data));
}

async function readBody(req, type, limit) {
  if (req.headers["content-type"]?.split(";")[0].trim().toLowerCase() !== type)
    throw new StudioError(415, "请求格式错误");
  const chunks = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > limit) {
      req.resume();
      throw new StudioError(413, "内容超过大小限制");
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

// Single-range requests cover seeking in mobile Safari and desktop players.
function byteRange(range, size) {
  if (range === undefined) return [0, size - 1];
  const match = /^bytes=(\d*)-(\d*)$/.exec(range);
  if (!match || (!match[1] && !match[2])) return;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  if (start <= end) return [start, end];
}

async function serveFile(req, res, path, attachment) {
  if (!path) throw new StudioError(404, "文件不存在");
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || !stat.size) throw new StudioError(404, "文件不可用");
    const range = req.headers.range;
    const bounds = byteRange(range, stat.size);
    res.setHeader("Accept-Ranges", "bytes");
    if (!bounds) {
      res.writeHead(416, { "Content-Range": `bytes */${stat.size}` });
      return res.end();
    }
    const [start, end] = bounds;
    if (range) res.setHeader("Content-Range", `bytes ${start}-${end}/${stat.size}`);
    if (attachment) res.setHeader("Content-Disposition", `attachment; filename="${attachment}"`);
    res.writeHead(range ? 206 : 200, {
      "Content-Length": end - start + 1, "Content-Type": types[extname(path)],
    });
    if (req.method === "HEAD") return res.end();
    await pipeline(file.createReadStream({ start, end, autoClose: false }), res);
  } finally {
    await file.close();
  }
}

export function createStudioServer() {
  const root = process.cwd();
  const queue = createQueue(root);
  const voiceList = () => voices(localConfig(root).tts);
  return createServer(async (req, res) => {
    try {
      const url = guard(req, res);
      const { pathname, searchParams } = url;
      if (/^\/api\/library(?:\/|$)/.test(pathname)) {
        const { handle } = await import("./library.mjs");
        return await handle(req, res, url);
      }
      if (/^\/api\/publish(?:\/|$)/.test(pathname)) {
        const { handle } = await import("./publish.mjs");
        return await handle(req, res, url);
      }
      if (pathname === "/api/jobs" && req.method === "POST") {
        const bytes = await readBody(req, "application/json", 16384);
        let settings;
        try { settings = JSON.parse(bytes.toString()); }
        catch { throw new StudioError(400, "无法解析任务"); }
        return json(res, 202, await queue.add(settings));
      }
      const cancel = /^\/api\/jobs\/([a-f0-9-]{36})\/cancel$/.exec(pathname);
      if (cancel && req.method === "POST") return json(res, 200, queue.cancel(cancel[1]));
      const word = searchParams.get("word");
      const slot = searchParams.get("slot");
      if (pathname === "/api/art" && req.method === "PUT") {
        const bytes = await readBody(req, "image/png", 12 * 1024 ** 2);
        importArt(root, word, slot, bytes, searchParams.get("revision"));
        return json(res, 200, { saved: true });
      }
      if (!["GET", "HEAD"].includes(req.method)) throw new StudioError(405, "不支持该请求方式");
      if (pathname === "/api/options") return json(res, 200, {
        words: catalog(root),
        voices: [...voiceList().values()].map(({ name, source, size }) => ({ name, source, size })),
      });
      if (pathname === "/api/jobs") return json(res, 200, queue.list());
      if (pathname === "/api/movies") return json(res, 200, movies(root));
      if (pathname === "/api/art") return json(res, 200,
        artwork(root, word).map(({ slot, size, updated }) => ({ slot, size, updated })));
      if (pathname === "/media/art")
        return await serveFile(req, res, artFile(root, word, slot).path);
      if (pathname === "/media/voice")
        return await serveFile(req, res, voiceList().get(searchParams.get("name"))?.path);
      if (pathname === "/media/movie") {
        const path = moviePath(root, searchParams.get("file"));
        return await serveFile(req, res, path, searchParams.has("download") ? basename(path) : null);
      }
      const name = pathname === "/" ? "index.html" : pathname.slice(1);
      if (/^[\w-]+\.(html|css|m?js|png)$/.test(name))
        return await serveFile(req, res, localPath(publicDir, name));
      throw new StudioError(404, "未找到资源");
    } catch (error) {
      if (res.headersSent || res.destroyed) return res.destroy();
      if (error instanceof StudioError) return json(res, error.status, { error: error.message });
      if (["ENOENT", "ENOTDIR", "ERR_MODULE_NOT_FOUND"].includes(error.code))
        return json(res, 404, { error: "资源尚未就绪" });
      json(res, 500, { error: "本地操作失败，请检查数据格式、权限和磁盘空间" });
    }
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.STUDIO_PORT ?? 4173);
  const server = createStudioServer();
  server.listen(port, host, () => {
    console.log(`单词视频工作台 http://${host}:${server.address().port}`);
  });
}

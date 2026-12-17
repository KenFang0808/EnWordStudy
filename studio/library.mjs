import { z } from "zod";
import { LibraryError, libraryOperation } from "./library-store.mjs";

const revision = z.string().regex(/^[a-f0-9]{64}$/);
const routes = new Map([
  ["/api/library", ["GET", "list"]],
  ["/api/library/diff", ["GET", "diff", z.strictObject({ id: z.string() })]],
  [
    "/api/library/save",
    [
      "POST",
      "save",
      z.strictObject({
        revision,
        originalKey: z
          .string()
          .regex(/^[a-z-]+:(en|bilingual)$/)
          .optional(),
        entry: z.unknown(),
      }),
    ],
  ],
  ["/api/library/backup", ["POST", "backup", z.strictObject({ revision })]],
  ["/api/library/restore", ["POST", "restore", z.strictObject({ revision, id: z.string() })]],
]);

async function jsonBody(req) {
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers["content-type"] ?? "")) {
    throw new LibraryError(415, "仅支持 application/json。");
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > 512 * 1024) {
      req.resume();
      throw new LibraryError(413, "请求不能超过 512 KiB。");
    }
    chunks.push(chunk);
  }
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
  } catch {
    throw new LibraryError(400, "请求不是有效的 JSON。");
  }
}

// Only the service (or an isolated fixture) supplies root, never the client.
export async function handle(req, res, url, root = process.cwd()) {
  const send = (status, body) => {
    res.writeHead(status, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    });
    res.end(JSON.stringify(body));
  };
  try {
    const route = routes.get(url.pathname);
    if (!route) throw new LibraryError(404, "未找到词库接口。");
    const [method, action, schema] = route;
    if (method !== req.method) throw new LibraryError(405, "不支持该请求方式。");
    const input = method === "POST" ? await jsonBody(req) : Object.fromEntries(url.searchParams);
    if (schema && !schema.safeParse(input).success) {
      throw new LibraryError(400, "请提供有效的版本号和请求参数。");
    }
    send(200, await libraryOperation(root, action, input));
  } catch (error) {
    if (error instanceof LibraryError) send(error.status, { error: error.message });
    else send(500, { error: "词库读写失败，请检查本地权限与磁盘空间。" });
  }
}

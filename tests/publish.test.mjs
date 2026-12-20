import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import test from "node:test";
import { blockedWords, createPublishHandler, normalizeWord, publishedWords } from "../studio/publish.mjs";

const file = "output/final/alpha-voice-1p2x-v1.mp4";
const catalog = ["alpha", "beta", "gamma", "delta", "epsilon", "zeta", "omega"].map((word) => ({
  word, partOfSpeech: ["beta", "gamma"].includes(word) ? "动词" : "noun",
  pronunciation: "/test/", definition: `Definition of ${word}`, examples: ["Example."],
}));

async function fixture(t) {
  const root = await mkdtemp(join(process.cwd(), ".publish-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const dir of ["data/words", "output/final/posted", "output/previews"]) {
    await mkdir(join(root, dir), { recursive: true });
  }
  await writeFile(join(root, "data/words/catalog.json"), JSON.stringify(catalog));
  const handle = createPublishHandler(root);
  const server = createServer((req, res) => handle(req, res, new URL(req.url, "http://localhost")));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}/api/publish`;
  const request = async (path = "", body, status = 200) => {
    const response = await fetch(base + path, body == null ? {} : {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    const type = response.headers.get("content-type");
    assert.equal(response.headers.get("cache-control"), "no-store");
    if (type.startsWith("application/json")) {
      const json = await response.json();
      assert.equal(response.status, status, JSON.stringify(json.error));
      return json;
    }
    assert.equal(response.status, status);
    return Buffer.from(await response.arrayBuffer());
  };
  return { root, request };
}

function generateClip(root) {
  execFileSync("ffmpeg", [
    "-v", "error", "-nostdin", "-f", "lavfi", "-i", "color=c=blue:s=90x160:r=5:d=4",
    "-f", "lavfi", "-i", "anullsrc=r=16000:cl=mono", "-shortest",
    "-c:v", "mpeg4", "-c:a", "aac", join(root, file),
  ]);
}

test("posted reserves normalized words, without claiming platform publication or metrics", async (t) => {
  const { root, request } = await fixture(t);
  for (const name of ["alpha-v1", "ALPHA-v2", "beta.woman.1.3"]) {
    await writeFile(join(root, `output/final/posted/${name}.mp4`), "fixture");
  }
  await writeFile(join(root, file), "fixture");
  const result = await request();
  assert.deepEqual(await request("/words"), { words: [], blockedWords: ["alpha", "beta"] });
  assert.deepEqual(await publishedWords(root), new Set());
  assert.deepEqual(await blockedWords(root), new Set(["alpha", "beta"]));
  assert.equal(normalizeWord(" ＡＬＰＨＡ   Test "), "alpha test");
  assert.equal(result.records.length, 0);
  assert.equal(result.analysis.overall.views, null);
  assert.equal(result.analysis.overall.retentionRate, null);
  assert.deepEqual(result.analysis.recommendations.items, []);
  assert.deepEqual(await readdir(join(root, "data")), ["words"]);
  await request("/draft", { file }, 409);
  await request("/history", { word: "alpha", platformId: "p1" }, 400);
  const input = { word: " ＡＬＰＨＡ ", platformId: "00010000000000000001", confirmed: true };
  const { record } = await request("/history", input);
  assert.equal(record.word, "alpha");
  assert.equal(record.publishedAt, null);
  assert.equal(record.copy, null);
  assert.equal(record.duration, null);
  assert.equal(record.metrics, null);
  await request("/history", { ...input, word: "beta" }, 409);
  await request("/history", { ...input, word: "Alpha", platformId: "other" }, 409);
  assert.deepEqual(await publishedWords(root), new Set(["alpha"]));
});

test("draft → verified cover and ZIP → confirmed ID; no duplicate word, digest or re-export", async (t) => {
  const { root, request } = await fixture(t);
  generateClip(root);
  const original = await readFile(join(root, file));
  const { record } = await request("/draft", { file, voice: "A", template: "classic" });
  const { id } = record;
  assert.match(record.copy.title, /alpha/);
  assert.match(record.copy.description, /Definition of alpha/);
  assert.ok(record.copy.topics.includes("#alpha"));
  assert.ok(record.duration >= 4 && record.duration < 5);
  assert.equal(record.status, "draft");
  assert.deepEqual(await request("/words"), { words: [], blockedWords: ["alpha"] });
  await request("/draft", { file }, 409);
  const alias = "output/previews/beta.mp4";
  await copyFile(join(root, file), join(root, alias));
  await request("/draft", { file: alias }, 409);
  const confirmation = { id, platformId: "00042", confirmed: true };
  await request("/confirm", confirmation, 409);
  const jpeg = await request(`/cover?id=${id}`);
  assert.equal(jpeg.readUInt16BE(0), 0xffd8);
  const archive = await request("/export", { id });
  const zip = join(root, "upload.zip");
  await writeFile(zip, archive);
  const unzip = (name) => execFileSync("unzip", ["-p", zip, name]);
  assert.deepEqual(unzip("video.mp4"), original);
  assert.deepEqual(unzip("cover.jpg"), jpeg);
  assert.match(unzip("caption.txt").toString(), /#alpha/);
  assert.deepEqual(await readFile(join(root, file)), original);
  assert.equal((await request()).records[0].status, "exported");
  await request("/export", { id }, 409);
  await request("/confirm", { ...confirmation, platformId: 42 }, 400);
  const result = await request("/confirm", confirmation);
  assert.equal(result.record.platformId, "00042");
  assert.equal(result.record.status, "published");
  assert.deepEqual(await publishedWords(root), new Set(["alpha"]));
  await request("/export", { id, repeat: true }, 409);
  await request("/confirm", confirmation, 409);
  await request("/discard", { id, confirmed: true }, 409);
  assert.deepEqual(await readdir(join(root, "data/publish")), ["records.json"]);
});

test("changed media or new posted history blocks export; dropping a draft leaves originals", async (t) => {
  const { root, request } = await fixture(t);
  generateClip(root);
  const { record: { id } } = await request("/draft", { file });
  await writeFile(join(root, file), "replaced");
  await request(`/cover?id=${id}`, null, 409);
  await request("/export", { id }, 409);
  assert.equal((await request()).records[0].status, "draft");
  await writeFile(join(root, "output/final/posted/alpha.mp4"), "posted");
  assert.match((await request("/export", { id }, 409)).error, /posted/);
  await request("/discard", { id, confirmed: true });
  assert.equal(await readFile(join(root, file), "utf8"), "replaced");
  assert.deepEqual((await request()).records, []);
  assert.deepEqual(await readdir(join(root, "data/publish")), ["records.json"]);
});

const asOf = "2025-01-02T00:00:00Z";
const history = (word, extra) => ({ word, platformId: word, confirmed: true, ...extra });
const metrics = (...rows) => ({ authorized: true, rows });

test("weighted metrics use distinct denominators; suggestions reflect comparable history only", async (t) => {
  const { root, request } = await fixture(t);
  await request("/history", history("alpha", { voice: "A", template: "classic", duration: 45 }));
  await request("/history", history("beta", { voice: "B", template: "illustrated", duration: 82 }));
  await request("/history", history("delta", { voice: "A", template: "classic-pro", duration: 54 }));
  await request("/history", history("omega"));
  await writeFile(join(root, "output/previews/zeta-v1.mp4"), "preview");
  const rows = [
    { platformId: "alpha", asOf, views: 100, retained3s: 80, completed: 60, likes: 0, saves: 5 },
    { platformId: "beta", asOf, views: 300, retentionRate: 0.6, completionRate: 0.4, likes: 20 },
    { platformId: "delta", asOf, views: 100, completed: 80 },
    { platformId: "omega", asOf, views: 0, likes: 0 },
  ];
  await request("/metrics", metrics(...rows));
  const { analysis: { overall, voice, duration, template, recommendations } } = await request();
  assert.equal(overall.samples, 4);
  assert.equal(overall.views, 500);
  assert.equal(overall.retentionRate, 260 / 400);
  assert.equal(overall.completionRate, 260 / 500);
  assert.equal(overall.likeRate, 20 / 400);
  assert.equal(overall.saveRate, 5 / 100);
  assert.deepEqual(overall.coverage.saveRate, { samples: 1, views: 100 });
  assert.equal(voice.find((g) => g.label === "A").completionRate, 0.7);
  assert.equal(voice.find((g) => g.label === null).likeRate, null);
  assert.equal(template.find((g) => g.label === "classic").likeRate, 0);
  assert.equal(template.find((g) => g.label === "classic-pro").completionRate, 0.8);
  assert.equal(duration.find((g) => g.label === "≤45 秒").views, 100);
  assert.equal(recommendations.metric, "completionRate");
  assert.deepEqual(recommendations.items.map((r) => r.word), ["epsilon", "gamma"]);
  assert.equal(recommendations.items[0].historicalRate, 0.7);
  await request("/metrics", metrics(...rows), 409);
  await request("/metrics", metrics({ platformId: "alpha", asOf: "2025-01-03T00:00:00Z", views: 120 }));
  const next = (await request()).analysis.overall;
  assert.equal(next.views, 520);
  assert.equal(next.saves, null);
  assert.equal(next.saveRate, null);
});

test("import is atomic and rejects missing authorization, future timestamps and invalid counters", async (t) => {
  const { request } = await fixture(t);
  await request("/history", history("alpha", { publishedAt: "2025-01-01T00:00:00Z" }));
  const row = { asOf, views: 4, platformId: "alpha" };
  await request("/metrics", { authorized: false, rows: [row] }, 400);
  await request("/metrics", metrics(row, row), 409);
  await request("/metrics", metrics(row, { ...row, platformId: "absent" }), 404);
  for (const bad of [
    { completed: 4, retained3s: 2 }, { likes: -1 }, { views: "3" }, { saves: 5 },
    { completionRate: 50 }, { completionRate: 0.5, completed: 2 }, { views: 0, retentionRate: 0 },
    { asOf: "2039-01-01T00:00:00Z" }, { asOf: "2024-01-01T00:00:00Z" }, { fake: 1 },
  ]) await request("/metrics", metrics({ ...row, ...bad }), 400);
  assert.equal((await request()).records[0].metrics, null);
});

test("posted files may only be registered as verified history; preserve unknown dimensions", async (t) => {
  const { root, request } = await fixture(t);
  generateClip(root);
  const posted = "output/final/posted/alpha-v1.mp4";
  await copyFile(join(root, file), join(root, posted));
  await request("/draft", { file: posted }, 400);
  const alias = "output/previews/gamma.mp4";
  await copyFile(join(root, file), join(root, alias));
  assert.match((await request("/draft", { file: alias }, 409)).error, /内容完全相同/);
  await request("/history", history("beta", { file: posted }), 400);
  const { record } = await request("/history", history("alpha", { file: posted }));
  assert.equal(record.status, "published");
  assert.equal(record.publishedAt, null);
  assert.equal(record.voice, null);
  assert.equal(record.template, null);
  assert.equal(record.sha256.length, 64);
  assert.ok(record.duration >= 4 && record.duration < 5);
  assert.deepEqual(await request("/words"), { words: ["alpha"], blockedWords: ["alpha"] });
});

test("paths, request size, corrupt ledger and concurrent writes fail closed", async (t) => {
  const { root, request } = await fixture(t);
  await request("/draft", { file: "output/final/../../outside.mp4" }, 400);
  await request("/metrics", { rows: "x".repeat(524288) }, 413);
  await symlink(join(root, "data/words/catalog.json"), join(root, file));
  await request("/draft", { file }, 400);
  await mkdir(join(root, "data/publish/.lock"), { recursive: true });
  await request("/history", history("beta"), 409);
  await rm(join(root, "data/publish/.lock"), { recursive: true });
  const path = join(root, "data/publish/records.json");
  await writeFile(path, '{"version":1,"records":[{}]}');
  await assert.rejects(publishedWords(root));
  await assert.rejects(blockedWords(root));
  await request("/words", null, 500);
  await request("/history", history("alpha"), 500);
  assert.equal(await readFile(path, "utf8"), '{"version":1,"records":[{}]}');
});

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import {
  existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync,
  symlinkSync, writeFileSync,
} from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { crc32, deflateSync } from "node:zlib";

const entry = fileURLToPath(new URL("../studio/server.mjs", import.meta.url));
const options = {
  words: ["Alpha", "beta", "alpha", "gamma"], language: "en", voice: "Bill", speed: 1.2,
  lesson: "ielts", template: "illustrated", quiz: true, alignSpeech: true, resume: true,
};

function png(color) {
  function chunk(type, data) {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length);
    out.write(type, 4);
    data.copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, -4)), out.length - 4);
    return out;
  }
  const row = Buffer.alloc(10, color);
  row[0] = 0;
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", Buffer.from("00000003000000020802000000", "hex")),
    chunk("IDAT", deflateSync(Buffer.concat([row, row]))), chunk("IEND", Buffer.alloc(0)),
  ]);
}

// The service and its mock batch command run in the fixture, never in the
// checkout. The mock cannot import the real generator, renderer or TTS worker.
async function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "video-studio-"));
  const put = (name, bytes) => {
    const path = join(root, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, bytes);
  };
  put(".env", "INDEX_TTS_ROOT=tts\nIMAGE_API_KEY=test-private\nOPENAI_API_KEY=test-private\nSOME_SECRET=test-private\n");
  put("data/words/catalog.json", JSON.stringify([
    { word: "alpha" }, { word: "beta" }, { word: "gamma" }, { word: "delta" }, { word: "beta", style: "bilingual" },
  ]));
  put("tts/outputs/presets/Bill/prompt.wav", "fixture-wav");
  put("tts/examples/woman_09.wav", "example");
  put("output/final/alpha-bill-1x-v1.mp4", "first");
  put("output/final/alpha-bill-1x-v2.mp4", "second");
  symlinkSync(join(root, ".env"), join(root, "output/final/leak-v1.mp4"));
  symlinkSync(join(root, ".env"), join(root, "tts/examples/link.wav"));
  put("src/pipeline/generateBatch.ts", `
    import {readFileSync,writeFileSync,existsSync} from "node:fs";
    import {setTimeout as wait} from "node:timers/promises";
    import {loadDotEnv} from ${JSON.stringify(new URL("../src/utils/env.ts", import.meta.url).href)};
    loadDotEnv();
    const args = process.argv.slice(2);
    const words = readFileSync(args[args.indexOf("--file") + 1], "utf8").split("\\n");
    const local = ["IMAGE_API_KEY","OPENAI_API_KEY","SOME_SECRET","FISH_API_KEY","ELEVENLABS_API_KEY"].every(k => process.env[k] === "");
    writeFileSync("invocation.json",JSON.stringify({args,words,local,offline:process.env.STUDIO_OFFLINE}));
    const stage = (word, value) => console.log("[" + word + "-12345678-1234-1234-1234-1234567890ab] " + value);
    stage("alpha", "voice");
    await wait(150);
    console.log("Done: output/final/alpha-bill-1x-v1.mp4");
    stage("beta", "render");
    for (let i = 0; i < 150 && !existsSync("continue"); i++) await wait(20);
    console.log("Already complete: output/final/beta-bill-1x-v1.mp4");
    console.error("[gamma] test-private");
    console.error("[gamma-12345678-1234-1234-1234-1234567890ab] failed during script");
    process.exitCode = 1;
  `);
  const child = spawn(process.execPath, [
    "--experimental-strip-types", "--experimental-default-type=module", entry,
  ], {
    cwd: root, env: { PATH: process.env.PATH, STUDIO_PORT: "0", OPENAI_API_KEY: "test-private" },
    shell: false, stdio: ["ignore", "pipe", "inherit"],
  });
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill();
      await once(child, "exit");
    }
    rmSync(root, { recursive: true, force: true });
  });
  const reader = createInterface({ input: child.stdout });
  const [line] = await Promise.race([once(reader, "line"), once(child, "exit")]);
  assert.match(line, /http:\/\/127\.0\.0\.1:\d+$/);
  const origin = line.split(" ").pop();
  const get = (path, init) => fetch(origin + path, init);
  const json = async (path) => (await get(path)).json();
  const post = (path, body = {}) => get(path, {
    method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify(body),
  });
  return { root, put, origin, get, json, post };
}

test("studio: loopback, static links, shared guards and local-only choices", async (t) => {
  const { root, origin, get, json, put } = await fixture(t);
  const home = await get("/");
  assert.equal(home.status, 200);
  assert.match(home.headers.get("content-security-policy"), /default-src 'self'/);
  const body = await home.text();
  for (const path of ["/library.html", "/publish.html", "/studio.css", "/studio.js"]) {
    assert.ok(body.includes(path));
    const res = await get(path);
    assert.equal(res.status, 200);
    await res.text();
  }
  const req = request(origin + "/api/options", { headers: { host: "not-local.invalid" } });
  req.end();
  assert.equal((await once(req, "response"))[0].statusCode, 403);
  for (const path of ["/api/library/save", "/api/publish/export", "/api/jobs", "/api/art"]) {
    for (const headers of [{}, { origin: "https://invalid.example" }])
      assert.equal((await get(path, { method: "POST", headers })).status, 403);
  }
  const data = await json("/api/options");
  assert.deepEqual(data.words, { en: ["alpha", "beta", "delta", "gamma"], zh: ["beta"] });
  assert.deepEqual(data.voices.map((v) => v.name), ["Bill", "woman-09"]);
  assert.doesNotMatch(JSON.stringify(data), /test-private|\.wav|API_KEY/);
  assert.deepEqual(await json("/api/jobs"), []);
  put("data/words/catalog.json", "[]");
  assert.deepEqual((await json("/api/library")).entries, []);
  assert.deepEqual((await json("/api/publish/words")).blockedWords, []);
  assert.equal(existsSync(join(root, "data/studio")), false);
  assert.equal(existsSync(join(root, "invocation.json")), false);
});

test("studio: history, media ranges, downloads and constrained directories", async (t) => {
  const { root, get, json, put } = await fixture(t);
  const videos = await json("/api/movies");
  assert.deepEqual(videos.map((v) => v.version).sort(), [1, 2]);
  assert.equal(videos[0].stem, "alpha-bill-1x");
  put("output/previews/alpha-demo.mp4", "sample");
  put("output/final/posted/alpha-old.mp4", "posted");
  assert.equal((await json("/api/movies")).length, 4);
  assert.equal(await (await get("/media/movie?file=previews%2Falpha-demo.mp4")).text(), "sample");
  assert.equal(await (await get("/media/movie?file=posted%2Falpha-old.mp4")).text(), "posted");
  const path = "/media/movie?file=alpha-bill-1x-v2.mp4&download=1";
  const partial = await get(path, { headers: { range: "bytes=1-3" } });
  assert.equal(partial.status, 206);
  assert.equal(partial.headers.get("content-range"), "bytes 1-3/6");
  assert.match(partial.headers.get("content-disposition"), /attachment;/);
  assert.equal(await partial.text(), "eco");
  assert.equal((await get(path, { headers: { range: "bytes=8-" } })).status, 416);
  assert.equal((await get(path, { method: "HEAD" })).headers.get("content-length"), "6");
  const wav = await get("/media/voice?name=Bill", { headers: { range: "bytes=-3" } });
  assert.equal(await wav.text(), "wav");
  for (const url of ["/.env", "/server.mjs", "/media/voice?name=link", "/media/movie?file=leak-v1.mp4",
    "/media/movie?file=..%2F.env", "/media/art?word=alpha&slot=..%2F.env"]) {
    const res = await get(url);
    assert.ok(!res.ok);
    assert.doesNotMatch(await res.text(), /test-private/);
  }
  symlinkSync(join(root, "tts"), join(root, "public"));
  assert.equal((await get("/api/art?word=alpha")).status, 403);
});

test("studio: local slot import validates PNG, revision and backup", async (t) => {
  const { root, get, json, origin } = await fixture(t);
  const art = "/api/art?word=alpha";
  const put = (bytes, revision = 0) => get(`${art}&slot=hero&revision=${revision}`, {
    method: "PUT", headers: { origin, "content-type": "image/png" }, body: bytes,
  });
  assert.equal((await json(art)).length, 8);
  assert.equal((await put(png(1).subarray(0, -1))).status, 400);
  assert.equal((await put(png(1))).status, 200);
  assert.equal((await put(png(2))).status, 409);
  const hero = (await json(art)).find((i) => i.slot === "hero");
  assert.equal((await put(png(2), hero.updated)).status, 200);
  const backups = join(root, "data/studio/art-backups/alpha");
  assert.deepEqual(readFileSync(join(backups, readdirSync(backups)[0])), png(1));
  const image = await get("/media/art?word=alpha&slot=hero");
  assert.deepEqual(Buffer.from(await image.arrayBuffer()), png(2));
});

test("studio: batch validation, queue control, ETA, CLI options and safe failures", async (t) => {
  const { root, put, json, post } = await fixture(t);
  for (const changes of [{ language: "zh" }, { voice: "tts/examples/woman_09.wav" },
    { words: ["missing"] }, { speed: 3 }, { lesson: "other" }, { voice: "link" }, { file: "x" }])
    assert.equal((await post("/api/jobs", { ...options, ...changes })).status, 400);
  assert.equal(existsSync(join(root, "invocation.json")), false);
  const first = await (await post("/api/jobs", { ...options, template: undefined })).json();
  assert.equal(first.settings.template, "illustrated");
  assert.equal(first.state, "running");
  assert.equal(first.etaMs, null);
  assert.equal((await post("/api/jobs", { ...options, lesson: "quick" })).status, 409);
  const second = await (await post("/api/jobs", { ...options, words: ["delta"], lesson: "quick", template: "classic" })).json();
  assert.equal(second.settings.template, "classic");
  assert.equal(second.state, "queued");
  assert.equal((await post("/api/jobs", { ...options, words: ["Delta"] })).status, 409);
  assert.equal((await post(`/api/jobs/${first.id}/cancel`)).status, 409);
  assert.equal((await (await post(`/api/jobs/${second.id}/cancel`)).json()).state, "cancelled");
  const pro = await (await post("/api/jobs", { ...options, words: ["delta"], template: "classic-pro" })).json();
  assert.equal(pro.settings.template, "classic-pro");
  assert.equal((await (await post(`/api/jobs/${pro.id}/cancel`)).json()).state, "cancelled");
  async function until(predicate) {
    for (let attempt = 0; attempt < 150; attempt++) {
      const job = (await json("/api/jobs")).find((item) => item.id === first.id);
      if (predicate(job)) return job;
      await delay(20);
    }
    assert.fail("missing progress event");
  }
  const active = await until((job) => job.items[1].stage === "render");
  assert.equal(active.done, 1);
  assert.ok(active.etaMs > 0);
  put("continue", "");
  const final = await until((job) => job.state === "failed");
  assert.deepEqual(final.items.map((i) => i.result), ["completed", "skipped", "failed"]);
  assert.equal(final.items[2].stage, "script");
  assert.doesNotMatch(JSON.stringify(final), /test-private|SOME_SECRET/);
  const run = JSON.parse(readFileSync(join(root, "invocation.json"), "utf8"));
  assert.equal(run.local, true);
  assert.equal(run.offline, "1");
  assert.deepEqual(run.words, ["alpha", "beta", "gamma"]);
  assert.deepEqual(run.args.slice(2), [
    "--lesson", "ielts", "--template", "illustrated", "--voice", "Bill",
    "--speed", "1.2", "--language", "en", "--quiz", "--align-speech", "--resume",
  ]);
  assert.equal(existsSync(run.args[1]), false);
});

test("studio: publication history is rechecked before starting a queued batch", async (t) => {
  const { root, put, json, post } = await fixture(t);
  const later = { ...options, words: ["delta"] };
  assert.equal((await post("/api/jobs", options)).status, 202);
  const pending = await (await post("/api/jobs", later)).json();
  assert.equal(pending.state, "queued");
  const history = await post("/api/publish/history", {
    word: "Delta", platformId: "123456", confirmed: true,
  });
  assert.ok(history.ok, await history.text());
  put("continue", "");
  for (let i = 0; i < 150; i++) {
    const job = (await json("/api/jobs")).find((j) => j.id === pending.id);
    if (job.state === "failed") {
      assert.match(job.message, /发布记录.*delta/);
      assert.deepEqual(JSON.parse(readFileSync(join(root, "invocation.json"))).words, ["alpha", "beta", "gamma"]);
      assert.equal((await post("/api/jobs", later)).status, 409);
      return;
    }
    await delay(20);
  }
  assert.fail("Queued word was not stopped");
});

test("studio: posted files, concurrent submissions and unreadable publication data stop duplicates", async (t) => {
  const { root, put, post, json } = await fixture(t);
  put("output/final/posted/beta-bill-1x-v2.mp4", "history");
  assert.equal((await post("/api/jobs", options)).status, 409);
  put("data/publish/records.json", "invalid");
  const batch = { ...options, words: ["alpha"] };
  assert.equal((await post("/api/jobs", batch)).status, 503);
  assert.equal(existsSync(join(root, "invocation.json")), false);
  rmSync(join(root, "data/publish/records.json"));
  const requests = await Promise.all([post("/api/jobs", batch), post("/api/jobs", batch)]);
  assert.deepEqual(requests.map((r) => r.status).sort(), [202, 409]);
  put("continue", "");
  for (let i = 0; i < 150; i++) {
    if ((await json("/api/jobs"))[0].ended) {
      assert.ok(existsSync(join(root, "invocation.json")));
      return;
    }
    await delay(20);
  }
  assert.fail("Accepted batch did not finish");
});

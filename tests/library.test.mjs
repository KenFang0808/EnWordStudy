import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { IncomingMessage } from "node:http";
import { join, resolve } from "node:path";
import { PassThrough } from "node:stream";
import test from "node:test";
import { vocabularyCatalogSchema } from "../src/models/vocabulary.ts";
import { handle } from "../studio/library.mjs";
import { filterEntries } from "../studio/public/library.js";

const entry = {
  word: "Harbor",
  pronunciation: "/harbor/",
  partOfSpeech: "noun",
  definition: "A sheltered place for boats.",
  memoryHook: "A calm port.",
  examples: ["We saw the harbor.", "The harbor was full.", "They left the harbor."],
  hook: "Where do boats take shelter?",
  sections: ["meaning", "usage", "examples", "contrast"].map((id) => ({
    id,
    heading: id,
    narration: "Our harbor.",
    points: ["Ships", "Wind", "Waves"],
  })),
  closing: "Remember the harbor.",
};
const source = JSON.stringify([entry]);
const hash = (data) => createHash("sha256").update(data).digest("hex");

function fixture(t, initial = source) {
  const root = mkdtempSync(resolve(".library-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const words = join(root, "data", "words");
  const catalog = join(words, "catalog.json");
  const history = join(words, "history");
  if (initial !== null) {
    mkdirSync(words, { recursive: true });
    writeFileSync(catalog, initial);
  }
  const read = () => readFileSync(catalog, "utf8");
  // Exercise a real IncomingMessage, without a network listener or project data.
  async function call(path = "", input, expected = 200, type = "application/json") {
    const req = new IncomingMessage(new PassThrough());
    req.method = input === undefined ? "GET" : "POST";
    req.headers["content-type"] = type;
    if (input !== undefined) {
      const bytes = Buffer.from(typeof input === "string" ? input : JSON.stringify(input));
      req.push(bytes.subarray(0, 5));
      req.push(bytes.subarray(5));
    }
    req.push(null);
    let status;
    let result;
    await handle(
      req,
      {
        writeHead(code, headers) {
          status = code;
          assert.equal(headers["Cache-Control"], "no-store");
        },
        end(body) {
          result = JSON.parse(body);
        },
      },
      new URL(`/api/library${path}`, "http://localhost"),
      root,
    );
    if (expected === null) return status;
    assert.equal(status, expected, JSON.stringify(result));
    if (expected !== 200) assert.ok(result.error);
    return result;
  }
  return { root, words, catalog, history, read, call };
}

test("library: read-only GET and creating the first entry", async (t) => {
  const { root, call, read, history } = fixture(t, null);
  const { revision, entries } = await call();
  assert.deepEqual(entries, []);
  assert.deepEqual(readdirSync(root), []);
  const saved = await call("/save", { revision, entry });
  assert.equal(saved.revision, hash(read()));
  assert.deepEqual(JSON.parse(readFileSync(join(history, saved.backup.id))), []);
  assert.equal((await call()).entries[0].style, "en");
  assert.deepEqual(readdirSync(root), ["data"]);
});

test("library: page combines word, definition, language, multi-tag and uncategorized filters", async (t) => {
  const second = { ...entry, style: "bilingual", categories: ["旅行", "雅思"], definition: "港湾" };
  const { call } = fixture(t, JSON.stringify([entry, second]));
  const { entries } = await call();
  const search = (query, style = "", category = "") =>
    filterEntries(entries, { query, style, category });
  assert.deepEqual(search(" HARBOR "), entries);
  assert.deepEqual(search("港", "bilingual", "+旅行"), [second]);
  assert.deepEqual(search("雅思", "", "+旅行"), [second]);
  assert.deepEqual(search("", "en", "+旅行"), []);
  assert.deepEqual(search("", "", "-"), [entries[0]]);
});

test("library: save by word/style, edit categories and prevent collisions", async (t) => {
  const { call, read, history, catalog } = fixture(t);
  const { revision, entries } = await call();
  assert.equal(revision, hash(source));
  assert.equal(entries[0].style, "en");
  await call("/save", { revision, entry: { ...entry, word: "harbor" } }, 409);
  await call("/save", { revision, entry, originalKey: "missing:en" }, 409);
  const bilingual = { ...entry, style: "bilingual", categories: ["海洋", "雅思"], definition: "港湾" };
  const original = statSync(catalog).ino;
  const saved = await call("/save", { revision, entry: bilingual });
  assert.notEqual(statSync(catalog).ino, original);
  assert.equal(saved.backup.reason, "save");
  assert.equal(readFileSync(join(history, saved.backup.id), "utf8"), source);
  assert.deepEqual(JSON.parse(read()), [entry, bilingual]);
  const generated = vocabularyCatalogSchema.parse(JSON.parse(read()));
  assert.equal(generated.length, 2);
  assert.equal("categories" in generated[1], false);
  const edit = { revision: saved.revision, originalKey: "harbor:bilingual" };
  await call("/save", { ...edit, entry }, 409);
  const noop = await call("/save", { ...edit, entry: bilingual });
  assert.equal(noop.backup, null);
  await call("/save", { ...edit, entry: { ...bilingual, categories: ["地理"] } });
  assert.deepEqual((await call()).entries[1].categories, ["地理"]);
  assert.equal(readdirSync(history).length, 2);
});

test("library: manual snapshot, directional diff and reversible byte-exact restore", async (t) => {
  const { call, history, read, words } = fixture(t);
  const { revision } = await call();
  const { backup } = await call("/backup", { revision });
  assert.equal(backup.reason, "manual");
  assert.equal(backup.revision, revision);
  assert.deepEqual((await call()).history, [backup]);
  const originalKey = "harbor:en";
  const edited = await call("/save", {
    revision,
    originalKey,
    entry: { ...entry, categories: ["旅行"] },
  });
  const added = await call("/save", { revision: edited.revision, entry: { ...entry, word: "shore" } });
  const latest = read();
  const { changes } = await call(`/diff?id=${backup.id}`);
  assert.deepEqual(
    changes.map((item) => item.key),
    [originalKey, "shore:en"],
  );
  assert.deepEqual(changes[0].before.categories, ["旅行"]);
  assert.equal(changes[0].after.categories, undefined);
  assert.equal(changes[1].after, null);
  await call("/restore", { revision, id: backup.id }, 409);
  const restored = await call("/restore", { revision: added.revision, id: backup.id });
  assert.equal(restored.revision, revision);
  assert.equal(read(), source);
  assert.equal(restored.backup.reason, "restore");
  assert.equal(readFileSync(join(history, restored.backup.id), "utf8"), latest);
  assert.deepEqual((await call(`/diff?id=${backup.id}`)).changes, []);
  assert.equal((await call(`/diff?id=${restored.backup.id}`)).changes[1].before, null);
  await call("/restore", { revision, id: restored.backup.id });
  assert.equal(read(), latest);
  assert.deepEqual(readdirSync(words).sort(), ["catalog.json", "history"]);
});

test("library: schema failures, invalid categories and unknown metadata never reach backups", async (t) => {
  const { call, read } = fixture(t);
  const { revision } = await call();
  for (const invalid of [
    { word: "two words" },
    { style: "zh" },
    { examples: ["one"] },
    { sections: [...entry.sections].reverse() },
    { hook: "" },
    { categories: [" "] },
    { categories: ["A", "A"] },
    { categories: ["A，B"] },
    { apiKey: "not-for-backup" },
    { sections: entry.sections.map((item) => ({ ...item, token: "not-for-backup" })) },
  ]) {
    const error = await call("/save", { revision, entry: { ...entry, ...invalid } }, 422);
    assert.doesNotMatch(error.error, /not-for-backup/);
  }
  assert.equal(read(), source);
  assert.deepEqual((await call()).history, []);
});

test("library: corrupt or unrecognized catalog fails closed, without returning its contents", async (t) => {
  for (const raw of [
    "bad-json",
    JSON.stringify([entry, entry]),
    JSON.stringify([{ ...entry, secret: "private" }]),
  ]) {
    const { call, read } = fixture(t, raw);
    const response = await call("", undefined, 422);
    assert.doesNotMatch(response.error, /private|bad-json/);
    await call("/backup", { revision: hash(raw) }, 422);
    assert.equal(read(), raw);
  }
});

test("library: concurrent writers, external edits and pre-existing lock", async (t) => {
  const { call, words, catalog, read } = fixture(t);
  const { revision } = await call();
  const results = await Promise.all(
    ["boat", "port"].map((word) => call("/save", { revision, entry: { ...entry, word } }, null)),
  );
  assert.deepEqual(results.sort(), [200, 409]);
  const latest = await call();
  assert.equal(latest.history.length, 1);
  writeFileSync(catalog, source + "\n");
  await call("/backup", { revision: latest.revision }, 409);
  mkdirSync(join(words, ".library.lock"));
  await call("/backup", { revision: hash(read()) }, 409);
  assert.equal(read(), source + "\n");
});

test("library: damaged or missing backup cannot replace the current catalog", async (t) => {
  const { call, history, read } = fixture(t);
  const { revision } = await call();
  const {
    backup: { id },
  } = await call("/backup", { revision });
  writeFileSync(join(history, id), "[]");
  await call(`/diff?id=${id}`, undefined, 422);
  await call("/restore", { revision, id }, 422);
  rmSync(join(history, id));
  await call("/restore", { revision, id }, 404);
  await call("/restore", { revision, id: "../catalog.json" }, 400);
  assert.equal(read(), source);
  assert.deepEqual(readdirSync(history), []);
});

test("library: unavailable backup location aborts before writing", async (t) => {
  const { call, root, history, read } = fixture(t);
  const { revision } = await call();
  symlinkSync(root, history, "dir");
  await call("/save", { revision, entry: { ...entry, word: "boat" } }, 409);
  assert.deepEqual(readdirSync(root), ["data"]);
  assert.equal(read(), source);
});

test("library: bounded JSON requests, known methods and mandatory revision", async (t) => {
  const { call, read } = fixture(t);
  await call("/save", { entry }, 400);
  await call("/backup", "foo", 400);
  await call("/backup", {}, 415, "text/plain");
  await call("/save", "x".repeat(524289), 413);
  await call("/unknown", undefined, 404);
  await call("/restore", undefined, 405);
  assert.equal(read(), source);
});

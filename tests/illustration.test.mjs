import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { choosePractice, practiceScenes } from "../src/agents/practice.ts";
import {
  buildIllustrationPrompts,
  illustrate,
  missingIllustrations,
} from "../src/agents/illustrationAgent.ts";

// Solid black 3x2 and 2x2 grayscale PNGs.
const png =
  "iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAAAAAC4HznGAAAAC0lEQVR4nGNggAAAAAgAAbdYc5UAAAAASUVORK5CYII=";
const square =
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAAAAABX3VL4AAAAC0lEQVR4nGNgAAEAAAYAAf6MZ8gAAAAASUVORK5CYII=";
const manualDir = "public/illustrations/ambivalence";
const cache = "data/cache/illustrations";
const script = {
  hook: "Have you ever wanted to stay and go?",
  vocabulary: {
    word: "Ambivalence",
    definition: "Having conflicting feelings.",
    examples: [
      "She hesitated at the door.",
      "He pondered the job offer.",
      "They were torn about moving.",
    ],
    memoryHook: "Two magnets pulling in opposite directions.",
  },
};
const ids = [
  "intro",
  "definition",
  "usage",
  "examples",
  "contrast",
  "memory",
  "outro",
];
const board = {
  scenes: ids.map((id) => ({ id, visual: { highlightTerm: "Ambivalence" } })),
};
const success = () => Response.json({ data: [{ b64_json: png }] });

function fixture(t, respond = success) {
  const cwd = process.cwd();
  const env = process.env;
  const dir = mkdtempSync(join(cwd, ".illustration-test-"));
  t.after(() => {
    process.chdir(cwd);
    process.env = env;
    rmSync(dir, { recursive: true, force: true });
  });
  process.chdir(dir);
  process.env = { OPENAI_API_KEY: "not-an-image-key" };
  mkdirSync(manualDir, { recursive: true });
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push({ url, ...options, body: JSON.parse(options.body) });
    return respond(calls.length);
  });
  const manual = (slot, data = png) =>
    writeFileSync(join(manualDir, `${slot}.png`), Buffer.from(data, "base64"));
  const run = (name = "abc", input = script) =>
    illustrate(board, input, `public/runs/${name}`);
  return { calls, manual, run };
}

test("copies manual artwork, shares hero and memory, and preserves example order", async (t) => {
  const { calls, manual, run } = fixture(t);
  for (const slot of ["hero", "example-3", "example-1", "example-2", "memory"])
    manual(slot);
  process.env.IMAGE_API_KEY = "stub";
  process.env.IMAGE_FORCE_REGEN = "1";
  const result = await run();
  const hero = ["runs/abc/hero.png"];
  const memory = ["runs/abc/memory.png"];
  const examples = [1, 2, 3].map((n) => `runs/abc/example-${n}.png`);
  assert.deepEqual(
    result.scenes.map((s) => s.visual.images),
    [hero, hero, hero, examples, hero, memory, hero],
  );
  for (const file of [...hero, ...examples, ...memory]) {
    assert.equal(readFileSync(join("public", file), "base64"), png);
  }
  assert.equal(result.scenes[0].visual.highlightTerm, "Ambivalence");
  assert.equal(board.scenes[0].visual.images, undefined);
  assert.equal(calls.length, 0);
});

test("classic-pro only requests the examples and memory, even with extra local art", async (t) => {
  const { calls, manual } = fixture(t);
  for (const slot of ["definition", "usage", "contrast"]) manual(slot);
  const slots = ["example-1", "example-2", "example-3", "memory"];
  assert.deepEqual(missingIllustrations(script, "classic-pro"), slots);
  process.env.IMAGE_API_KEY = "stub";
  const result = await illustrate(board, script, "public/runs/pro", {
    template: "classic-pro",
  });
  assert.equal(calls.length, 4);
  assert.deepEqual(
    readdirSync("public/runs/pro").sort(),
    slots.map((s) => `${s}.png`),
  );
  assert.deepEqual(
    result.scenes.filter((s) => s.visual.images).map((s) => s.id),
    ["examples", "memory"],
  );
  assert.deepEqual(missingIllustrations(script, "classic-pro"), []);
});

test("classic-pro keeps memory separate from incomplete examples and the text outro", async (t) => {
  const { manual } = fixture(t);
  for (const slot of ["hero", "example-2", "example-3", "memory"]) manual(slot);
  const result = await illustrate(board, script, "public/runs/pro", {
    template: "classic-pro",
    offline: true,
  });
  assert.deepEqual(
    result.scenes.filter((s) => s.visual.images).map((s) => s.id),
    ["memory"],
  );
});

test("offline remakes never request missing artwork, even with forced regeneration", async (t) => {
  const { calls } = fixture(t);
  process.env.IMAGE_API_KEY = "stub";
  process.env.IMAGE_FORCE_REGEN = "1";
  const result = await illustrate(board, script, "public/runs/offline", {
    offline: true,
  });
  assert.deepEqual(result, board);
  assert.equal(calls.length, 0);
});

test("a bilingual quiz reserves the exact headword's image and reuses it for the answer", async (t) => {
  const { manual, calls } = fixture(t);
  for (const slot of ["hero", "memory", "example-1", "example-2", "example-3"])
    manual(slot);
  const input = {
    ...script,
    topic: "ambivalence",
    vocabulary: {
      ...script.vocabulary,
      word: "ambivalence",
      examples: [
        "She felt ambivalent about moving.",
        "He expressed ambivalence about the offer.",
        "The students were ambivalent about exams.",
      ],
    },
  };
  const scenes = practiceScenes(
    { language: "zh", lesson: "quick", duration: 45 },
    input,
    board.scenes.map((s) => ({
      ...s,
      visual: {},
      narration: "中文解说",
      onScreenText: {},
    })),
  );
  const result = await illustrate(
    { lesson: "quick", scenes },
    input,
    "public/runs/test",
  );
  const [, examples, , quiz, answer] = result.scenes;
  assert.deepEqual(examples.visual.images, [
    "runs/test/example-1.png",
    "runs/test/example-3.png",
  ]);
  assert.match(examples.narration, /听例句/);
  assert.doesNotMatch(examples.narration, /He expressed/);
  assert.deepEqual(quiz.visual.images, ["runs/test/example-2.png"]);
  assert.deepEqual(answer.visual.images, quiz.visual.images);
  assert.equal(quiz.onScreenText.title, "He expressed _____ about the offer.");
  assert.match(answer.narration, /答案是 ambivalence。He expressed ambivalence/);
  assert.equal(calls.length, 0);
});

test("practice masks a whole word once, preserves inflections and refuses ambiguous blanks", () => {
  const choose = (word, ...examples) =>
    choosePractice({ vocabulary: { word, examples } });
  assert.equal(
    choose("act", "React before you act.").question,
    "React before you _____.",
  );
  assert.equal(choose("anomaly", "Look for anomalies.").answer, "anomalies");
  assert.throws(
    () => choose("anomaly", "An anomaly or two anomalies?"),
    /single occurrence/,
  );
});

test("without IMAGE_API_KEY, invalid or partial assets fall back independently", async (t) => {
  const { calls, manual, run } = fixture(t);
  process.env.IMAGE_FORCE_REGEN = "1";
  manual("hero");
  manual("example-1");
  manual("example-2", png.slice(0, -12));
  manual("example-3");
  manual("memory", square);
  const result = await run();
  assert.deepEqual(result.scenes[0].visual.images, ["runs/abc/hero.png"]);
  for (const i of [3, 5]) assert.deepEqual(result.scenes[i], board.scenes[i]);
  assert.deepEqual(result.scenes[6].visual.images, ["runs/abc/hero.png"]);
  assert.deepEqual(readdirSync("public/runs/abc"), ["hero.png"]);
  rmSync(`${manualDir}/hero.png`);
  assert.deepEqual(await illustrate(result, script, "public/runs/b"), board);
  assert.equal(calls.length, 0);
});

test("optional local scene artwork overrides the hero without adding image requests", async (t) => {
  const { manual, run, calls } = fixture(t);
  for (const name of ["hero", "definition", "usage", "contrast"]) manual(name);
  const { scenes } = await run();
  for (const index of [1, 2, 4]) {
    assert.deepEqual(scenes[index].visual.images, [
      `runs/abc/${ids[index]}.png`,
    ]);
  }
  assert.deepEqual(scenes[6].visual.images, ["runs/abc/hero.png"]);
  assert.equal(calls.length, 0);
});

test("opt-in generation caches by request content, works offline and refreshes selectively", async (t) => {
  const { calls, run } = fixture(t);
  process.env.IMAGE_API_KEY = "stub";
  await run();
  const prompts = buildIllustrationPrompts(script);
  assert.deepEqual(
    calls.map((c) => c.body.prompt),
    Object.values(prompts),
  );
  assert.ok(prompts.hero.includes(script.hook));
  assert.ok(prompts.memory.includes(script.vocabulary.memoryHook));
  for (const [i, text] of script.vocabulary.examples.entries()) {
    assert.ok(prompts[`example-${i + 1}`].includes(text));
  }
  for (const call of calls) {
    assert.equal(call.url, "https://api.openai.com/v1/images/generations");
    assert.equal(call.headers.Authorization, "Bearer stub");
    assert.equal(call.body.size, "1536x1024");
    assert.equal(call.body.quality, "high");
    assert.equal(call.body.output_format, "png");
    assert.ok(call.signal instanceof AbortSignal);
  }
  assert.equal(readdirSync(cache).length, 5);
  delete process.env.IMAGE_API_KEY;
  const offline = await run("offline");
  assert.deepEqual(offline.scenes[0].visual.images, ["runs/offline/hero.png"]);
  assert.equal(calls.length, 5);

  process.env.IMAGE_API_KEY = "stub";
  const changed = structuredClone(script);
  changed.vocabulary.examples[1] = "A different situation.";
  await run("changed", changed);
  assert.equal(calls.length, 6);
  assert.match(calls.at(-1).body.prompt, /A different situation/);
  process.env.IMAGE_FORCE_REGEN = "example-1";
  await run();
  assert.equal(calls.length, 7);
  assert.equal(calls.at(-1).body.prompt, prompts["example-1"]);
  process.env.IMAGE_FORCE_REGEN = "1";
  await run();
  assert.equal(calls.length, 12);
});

test("bounds retries, skips permanent errors and does not publish invalid responses", async (t) => {
  const { calls, run } = fixture(t, (n) => {
    if (n <= 2) return new Response(null, { status: 503 });
    if (n === 3) return new Response(null, { status: 400 });
    return Response.json({ data: [{ b64_json: square }] });
  });
  process.env.IMAGE_API_KEY = "stub";
  assert.deepEqual(await run(), board);
  const prompts = buildIllustrationPrompts(script);
  assert.deepEqual(
    calls.map((c) => c.body.prompt),
    [prompts.hero, prompts.hero, prompts["example-1"], prompts.memory],
  );
  assert.equal(existsSync(cache), false);
});

test("a blocked cache does not prevent publishing a valid generated image", async (t) => {
  const { calls } = fixture(t);
  writeFileSync("data", "not a directory");
  process.env.IMAGE_API_KEY = "stub";
  const result = await illustrate(
    { scenes: [board.scenes[0]] },
    script,
    "public/runs/a",
  );
  assert.equal(calls.length, 1);
  assert.deepEqual(result.scenes[0].visual.images, ["runs/a/hero.png"]);
  assert.equal(readFileSync("public/runs/a/hero.png", "base64"), png);
});

test("retries a transient failure and keeps good cached art after a failed refresh", async (t) => {
  const { calls } = fixture(t, (n) => {
    if (n === 1) throw new Error("offline");
    return n === 2 ? success() : new Response(null, { status: 403 });
  });
  process.env.IMAGE_API_KEY = "stub";
  const intro = { scenes: [board.scenes[0]] };
  await illustrate(intro, script, "public/runs/a");
  process.env.IMAGE_FORCE_REGEN = "hero";
  const result = await illustrate(intro, script, "public/runs/b");
  assert.deepEqual(result.scenes[0].visual.images, ["runs/b/hero.png"]);
  assert.equal(calls.length, 3);
  writeFileSync(join(cache, readdirSync(cache)[0]), "corrupt");
  delete process.env.IMAGE_API_KEY;
  assert.deepEqual(await illustrate(intro, script, "public/runs/c"), intro);
});

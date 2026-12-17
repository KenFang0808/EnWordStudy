import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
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
import {
  IndexTtsSession,
  synthesizeIndexScenes,
} from "../src/agents/indexTtsEngine.ts";

// Use the actual worker and encoder with a tiny deterministic stand-in for
// IndexTTS. Each invocation logs its parameters and generates a different WAV.
const fakeModel = `
import json, os, wave
from pathlib import Path

root = Path(__file__).parents[1]
log = root / "calls"

def record(data):
    with log.open("a") as f:
        print(json.dumps(data), file=f)

class IndexTTS2:
    def __init__(self, **kwargs):
        print("arbitrary model output")
        record(kwargs)

    def infer(self, **kwargs):
        record(kwargs)
        if (root / "interrupt").exists() and kwargs["text"] == "second":
            os._exit(17)
        if (root / "fail").exists():
            raise RuntimeError("fake inference failure")
        if (root / "missing").exists():
            return
        with wave.open(kwargs["output_path"], "wb") as wav:
            wav.setparams((1, 2, 16000, 0, "NONE", ""))
            amplitude = len(log.read_text().splitlines()) * 100
            if (root / "silent").exists() or (root / "silent-once").exists():
                amplitude = 0
                (root / "silent-once").unlink(missing_ok=True)
            wav.writeframes((amplitude.to_bytes(2, "little") * 20 + bytes(40)) * 80)
`;

function fixture(t) {
  const cwd = process.cwd();
  const dir = mkdtempSync(join(cwd, ".index-tts-test-"));
  process.chdir(dir);
  t.after(() => {
    process.chdir(cwd);
    rmSync(dir, { recursive: true, force: true });
  });
  const root = join(dir, "local model '测试'");
  const modelDir = join(root, "checkpoints");
  const voice = join(root, "preset", "prompt.wav");
  const cache = join(dir, "data/cache/index-tts");
  mkdirSync(join(root, "indextts"), { recursive: true });
  mkdirSync(join(root, "preset"));
  mkdirSync(modelDir);
  writeFileSync(join(root, "indextts/__init__.py"), "");
  writeFileSync(join(root, "indextts/infer_v2_5.py"), fakeModel);
  writeFileSync(join(modelDir, "config.yaml"), "version: 1");
  writeFileSync(join(modelDir, "gpt.pth"), Buffer.alloc(1024 * 1024 + 1, 1));
  writeFileSync(voice, "voice-A");
  const config = {
    root,
    python: "python3",
    modelDir,
    voice,
    device: "mps",
    durationFactor: 1.2,
  };
  const scene = (id, text) => ({
    id,
    text,
    outputPath: join(dir, "out", `${id}.mp3`),
  });
  const scenes = [
    scene("a", "  <test|T EH1 S T> '你好'\n$(exit 12);  "),
    scene("b", "second"),
  ];
  const calls = () =>
    readFileSync(join(root, "calls"), "utf8")
      .trim()
      .split("\n")
      .map(JSON.parse);
  const run = (refresh) => synthesizeIndexScenes(config, "EN", scenes, refresh);
  return { config, scenes, scene, calls, run, cache };
}

test("a batch reuses the model across words and reloads on speaker or model changes", async (t) => {
  const {
    config,
    scenes: [a, b],
    calls,
    cache,
  } = fixture(t);
  const session = new IndexTtsSession();
  const run = (scene, language = "EN") =>
    synthesizeIndexScenes(config, language, [scene], undefined, session);
  try {
    await run(a);
    await run(a);
    config.durationFactor = 1.1;
    await run(b, "ZH");
    assert.equal(calls().length, 3);
    assert.equal(calls()[2].lang, "ZH");
    assert.equal(calls()[2].duration_factor, 1.1);
    writeFileSync(config.voice, "new speaker");
    await run(b);
    assert.equal(calls().length, 5);
    writeFileSync(join(config.modelDir, "config.yaml"), "version: 2");
    await run(a);
    assert.equal(calls().length, 7);
    assert.equal(
      readdirSync(cache).filter((name) => name.startsWith("work-")).length,
      1,
    );
  } finally {
    await session.close();
  }
  assert.equal(
    readdirSync(cache).some((name) => name.startsWith("work-")),
    false,
  );
});

test("memory pressure releases an idle worker but keeps the cache and the queue usable", async (t) => {
  const { config, scene, cache, calls } = fixture(t);
  const session = new IndexTtsSession();
  const run = (text) =>
    synthesizeIndexScenes(config, "EN", [scene("a", text)], undefined, session);
  const workers = () =>
    readdirSync(cache).filter((name) => name.startsWith("work-"));
  try {
    await session.beforeRender(() => assert.fail("No model to release"));
    await run("first");
    const active = workers();
    assert.equal(active.length, 1);
    for (const level of [1, undefined, NaN]) {
      await session.beforeRender(() => level);
      assert.deepEqual(workers(), active);
    }
    await session.beforeRender(() => 2);
    assert.deepEqual(workers(), []);
    await run("first");
    assert.deepEqual(workers(), []);
    await run("second");
    assert.equal(calls().length, 4);
    await session.beforeRender(() => 4);
    assert.deepEqual(workers(), []);
  } finally {
    await session.close();
  }
});

test("worker crash fails one lesson without poisoning the rest of the batch", async (t) => {
  const { config, scenes, calls, cache } = fixture(t);
  const session = new IndexTtsSession();
  const run = () =>
    synthesizeIndexScenes(config, "EN", scenes, undefined, session);
  try {
    writeFileSync(join(config.root, "interrupt"), "");
    await assert.rejects(run(), /17/);
    assert.equal(
      readdirSync(cache).some((name) => name.startsWith("work-")),
      false,
    );
    rmSync(join(config.root, "interrupt"));
    await run();
    assert.equal(calls().length, 5);
    assert.equal(calls().at(-1).text, "second");
  } finally {
    await session.close();
  }
});

test("batches distinct misses, preserves annotations and reuses audio across output paths", async (t) => {
  const { config, scenes, scene, calls } = fixture(t);
  const [a, b] = scenes;
  const copy = scene("copy", a.text);
  await synthesizeIndexScenes(config, "EN", [a, b, copy]);
  const [load, first, second] = calls();
  assert.equal(calls().length, 3);
  assert.equal(load.device, "mps");
  assert.equal(load.use_bf16, false);
  assert.equal(load.cfg_path, join(config.modelDir, "config.yaml"));
  assert.equal(first.spk_audio_prompt, config.voice);
  assert.equal(first.lang, "EN");
  assert.equal(first.text, a.text);
  assert.equal(first.duration_factor, 1.2);
  assert.equal(first.text_normalization, true);
  assert.equal(second.text, b.text);
  const audio = readFileSync(a.outputPath);
  assert.deepEqual(readFileSync(copy.outputPath), audio);
  const probe = execFileSync("ffprobe", [
    "-v",
    "error",
    "-show_entries",
    "stream=codec_name,sample_rate,channels",
    "-of",
    "json",
    a.outputPath,
  ]);
  assert.deepEqual(JSON.parse(probe).streams[0], {
    codec_name: "mp3",
    sample_rate: "44100",
    channels: 1,
  });
  rmSync(a.outputPath);
  await synthesizeIndexScenes(
    {
      ...config,
      python: "no-python-on-hits",
      voice: join(config.root, "preset"),
    },
    "EN",
    scenes,
  );
  assert.deepEqual(readFileSync(a.outputPath), audio);
});

test("keys on exact text, language, duration, voice content and model content", async (t) => {
  const {
    config,
    scenes: [a],
    calls,
  } = fixture(t);
  const synth = (language = "EN") =>
    synthesizeIndexScenes(config, language, [a]);
  await synth();
  a.text = a.text.trim();
  await synth();
  await synth("ZH");
  config.durationFactor = 0.9;
  await synth("ZH");
  writeFileSync(config.voice, "voice-B");
  await synth("ZH");
  writeFileSync(
    join(config.modelDir, "gpt.pth"),
    Buffer.alloc(1024 * 1024 + 1, 2),
  );
  await synth("ZH");
  await synth("ZH");
  assert.equal(calls().length, 12);
});

test("refreshes one scene or all and retains prior cache on a failed refresh", async (t) => {
  const {
    config,
    calls,
    run,
    scenes: [a, b],
  } = fixture(t);
  await run();
  const before = readFileSync(a.outputPath);
  const other = readFileSync(b.outputPath);
  await run(a.id);
  const refreshed = readFileSync(a.outputPath);
  assert.notDeepEqual(refreshed, before);
  assert.deepEqual(readFileSync(b.outputPath), other);
  assert.equal(calls().length, 5);
  writeFileSync(join(config.root, "fail"), "");
  await assert.rejects(run(a.id), /scene a: fake inference failure/);
  rmSync(a.outputPath);
  await run();
  assert.deepEqual(readFileSync(a.outputPath), refreshed);
  rmSync(join(config.root, "fail"));
  await run("all");
  assert.equal(calls().length, 10);
  assert.notDeepEqual(readFileSync(b.outputPath), other);
  await assert.rejects(run("unknown"), /Unknown/);
});

test("recovers completed work after an interrupted worker and rejects corrupt entries", async (t) => {
  const { config, calls, run, cache } = fixture(t);
  writeFileSync(join(config.root, "interrupt"), "");
  await assert.rejects(run(), /17/);
  assert.equal(
    readdirSync(cache).some((name) => name.startsWith("work-")),
    false,
  );
  rmSync(join(config.root, "interrupt"));
  await run();
  assert.equal(calls().length, 5);
  assert.equal(calls().at(-1).text, "second");
  const entries = readdirSync(cache).filter((name) => name.endsWith(".audio"));
  assert.equal(entries.length, 2);
  writeFileSync(join(cache, entries[0]), readFileSync(join(cache, entries[1])));
  await run();
  assert.equal(calls().length, 7);
  writeFileSync(join(cache, entries[0]), "");
  const truncated = join(cache, entries[1]);
  writeFileSync(truncated, readFileSync(truncated).subarray(0, -1));
  await run();
  assert.equal(calls().length, 10);
});

test("retry only the silent scene once, never replace a good cache with silence", async (t) => {
  const {
    config,
    calls,
    run,
    scenes: [a, b],
  } = fixture(t);
  writeFileSync(join(config.root, "silent-once"), "");
  await run();
  assert.deepEqual(
    calls()
      .slice(1)
      .map((item) => item.text),
    [a.text, a.text, b.text],
  );
  const before = readFileSync(a.outputPath);
  writeFileSync(join(config.root, "silent"), "");
  await assert.rejects(run("a"), /silent audio after retry/);
  assert.equal(calls().length, 7);
  rmSync(a.outputPath);
  await run();
  assert.deepEqual(readFileSync(a.outputPath), before);
  assert.equal(calls().length, 7);
});

test("rejects invalid inputs or missing model output without publishing audio", async (t) => {
  const {
    config,
    scenes: [a],
    run,
  } = fixture(t);
  config.durationFactor = Number.NaN;
  await assert.rejects(run(), /durationFactor/);
  config.durationFactor = 1;
  await assert.rejects(
    synthesizeIndexScenes(config, "EN", [{ ...a, outputPath: "a.mp3" }]),
    /absolute/,
  );
  writeFileSync(join(config.root, "missing"), "");
  await assert.rejects(run(), /scene a/);
  assert.equal(existsSync(a.outputPath), false);
});

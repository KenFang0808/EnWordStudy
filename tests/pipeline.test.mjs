import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import {
  parseCliArgs,
  parseCommand,
  selectWords,
  validateInput,
} from "../src/pipeline/validateInput.ts";
import { renderProps } from "../src/pipeline/render.ts";
import { lessonSchema } from "../src/pipeline/reillustrate.ts";
import { annotateSpokenPronunciations } from "../src/agents/englishPronunciation.ts";
import { generateScript } from "../src/agents/scriptAgent.ts";
import { fitVoiceTiming } from "../src/agents/voiceAgent.ts";
import {
  countdownAt,
  getSceneStartSeconds,
  getStoryboardDurationInFrames,
} from "../src/utils/duration.ts";

const args = (...options) => ["node", "generateVideo.ts", ...options];

test("voice timing fits 60 seconds exactly after individual frame rounding", () => {
  const board = {
    fps: 30,
    scenes: Array.from({ length: 7 }, () => ({
      durationInSeconds: 7.01,
      transition: { type: "fade", durationInSeconds: 0.35 },
    })),
  };
  const timed = fitVoiceTiming(board);
  assert.equal(getStoryboardDurationInFrames(timed), 1800);
  assert.equal(fitVoiceTiming(timed), timed);
  assert.throws(
    () =>
      fitVoiceTiming({
        ...board,
        scenes: board.scenes.map((s) => ({ ...s, durationInSeconds: 20 })),
      }),
    /exceeding/,
  );
});

test("new lessons default to illustrated and respect explicit classic requests", () => {
  assert.equal(validateInput({ topic: "advocate" }).template, "illustrated");
  assert.equal(parseCliArgs(args("advocate")).template, "illustrated");
  assert.equal(
    parseCliArgs(args("advocate", "--template", "classic")).template,
    "classic",
  );
});

test("voice, speed and template survive input validation; fail on bad values and unknown flags", () => {
  const input = parseCliArgs(
    args(
      "advocate",
      "--voice",
      "Bill",
      "--speed",
      "1.1",
      "--language",
      "en",
      "--template",
      "illustrated",
    ),
  );
  assert.equal(input.voice, "Bill");
  assert.equal(input.speed, 1.1);
  assert.equal(input.template, "illustrated");
  for (const speed of ["oops", "1.2x", "0", "2.01"]) {
    assert.throws(() => parseCommand(args("advocate", "--speed", speed)));
  }
  assert.throws(() => parseCommand(args("advocate", "--vocie", "Bill")));
  assert.throws(() =>
    parseCommand(args("advocate", "--refresh-scene", "intro", "--resume")),
  );
  assert.throws(() => parseCommand(args("--render-only", "../outside")));
  assert.throws(() => parseCommand(args("--range", "1-3")));
});

test("range is one-based, ignores comments, and deduplicates after slicing", () => {
  const list = "# set 2\nanomaly\narduous\n\nARDUOUS\ncatalyst";
  assert.deepEqual(selectWords(list, "2-4"), ["arduous", "catalyst"]);
  for (const range of ["0-2", "2-1", "1-5", "2-"])
    assert.throws(() => selectWords(list, range));
});

test("render props only reference local assets; changing props cannot redirect to another run", () => {
  const board = {
    scenes: [
      {
        voiceoverFile: "runs/a/intro.mp3",
        visual: { images: ["runs/a/hero.png"] },
      },
    ],
    musicFile: "runs/a/background.mp3",
  };
  const props = renderProps(board, "public/runs/a");
  assert.equal(props.storyboard.scenes[0].voiceoverFile, "intro.mp3");
  assert.deepEqual(props.storyboard.scenes[0].visual.images, ["hero.png"]);
  assert.equal(board.musicFile, "runs/a/background.mp3");
  assert.throws(() => renderProps(board, "public/runs/b"));
  assert.throws(() =>
    renderProps(
      { ...board, musicFile: "runs/a/../b/track.mp3" },
      "public/runs/a",
    ),
  );
});

test("the cover IPA selects the compatible unstressed vowel for catalyst", () => {
  assert.match(
    annotateSpokenPronunciations("Catalyst", "catalyst", {
      pronunciation: "/ˈkætəlɪst/",
    }),
    /L IH0 S T/,
  );
});

// Exercise the real entrypoints without a private catalog, model or API keys.
function workspace(t, { shortAudio = false } = {}) {
  const dir = mkdtempSync(resolve(".lesson-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  function put(name, value) {
    const file = join(dir, name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, value, { mode: 0o755 });
  }
  const examples = [
    "I advocate a longer lunch break.",
    "They advocate free meals for children.",
    "Teachers advocate small classes in schools.",
  ];
  const sections = [
    [
      "meaning",
      "When people advocate a proposal, they openly argue in its favor. A friend might agree with an idea privately and still choose not to speak about it in public.",
    ],
    [
      "usage",
      "We usually advocate a policy or advocate doing something. Try using a noun after the verb. Think of a person asking the council to install a new bus stop.",
    ],
    ["examples", examples.join(" ")],
    [
      "contrast",
      "Support can be silent. If you are an advocate for better transport, you actively encourage others to join your efforts. Suggest is softer and leaves more room for doubt.",
    ],
  ];
  put(
    "data/words/catalog.json",
    JSON.stringify([
      {
        word: "advocate",
        pronunciation: "/ˈædvəkeɪt/",
        partOfSpeech: "verb",
        definition: "argue publicly for",
        memoryHook: "a speaker",
        examples,
        hook: 'The word "advocate" describes speaking out in favor of a particular plan.',
        sections: sections.map(([id, narration]) => ({
          id,
          heading: id,
          narration,
          points: examples,
        })),
        closing:
          "To remember advocate, picture someone at a microphone at a town meeting. Use it when people take a public stand for a cause they believe in.",
      },
    ]),
  );
  put("words.txt", "# lessons\nadvocate\nAdvocate\nmissing");
  put(
    ".env",
    "INDEX_TTS_ROOT=./local\nINDEX_TTS_VOICE=bad.wav\nINDEX_TTS_DURATION_FACTOR=1.9\n",
  );
  put("local/examples/woman_09.wav", "test");
  put("local/outputs/presets/Bill/prompt.wav", "test");
  for (const name of [
    "gpt.pth",
    "s2mel.pth",
    "codec.pth",
    "feat1.pt",
    "feat2.pt",
    "config.yaml",
    "wav2vec2bert_stats.pt",
  ])
    put(`local/checkpoints/${name}`, "test");
  put("local/indextts/__init__.py", "");
  put(
    "local/indextts/infer_v2_5.py",
    `
import wave
class IndexTTS2:
    def __init__(self, **kwargs): pass
    def infer(self, **kwargs):
        with wave.open(kwargs["output_path"], "wb") as f:
            f.setparams((1, 2, 16000, 0, "NONE", ""))
            f.writeframes((bytes([0,8])*20 + bytes(40))*${shortAudio ? 1800 : 3600})
`,
  );
  symlinkSync(resolve("scripts"), join(dir, "scripts"));
  symlinkSync(resolve("src"), join(dir, "src"));
  // Only the browser is stubbed. Produce a small real two-stream MP4 so
  // ffprobe, publication, resume and invalidation run normally.
  put(
    "node_modules/.bin/remotion",
    `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
const value = key => args.find(s=>s.startsWith(key+'=')).split('=')[1];
const {storyboard} = JSON.parse(fs.readFileSync(value('--props')));
if (!fs.existsSync(value('--public-dir')+'/'+storyboard.scenes[0].voiceoverFile)) process.exit(2);
if (args[0]==='still') {fs.writeFileSync(args[2], 'frame'); process.exit(0);}
const seconds = storyboard.scenes.reduce((sum,s)=>sum+Math.round(s.durationInSeconds*30)-Math.round(s.transition.durationInSeconds*30),0)/30;
require('node:child_process').execFileSync('ffmpeg', ['-v','error','-f','lavfi','-i','color=s=1080x1920:r=5','-f','lavfi','-i','anullsrc','-c:v','libx264','-preset','ultrafast','-t',String(seconds),'-shortest',args[2]]);
`,
  );
  const run = (batch, ...flags) => {
    const cli = resolve(
      `src/pipeline/${batch ? "generateBatch" : "generateVideo"}.ts`,
    );
    const result = spawnSync(
      process.execPath,
      [
        "--experimental-strip-types",
        "--experimental-default-type=module",
        cli,
        ...flags,
      ],
      {
        cwd: dir,
        encoding: "utf8",
        env: { PATH: process.env.PATH, HOME: dir, INDEX_TTS_BATCH_REUSE: "1" },
        timeout: 90000,
      },
    );
    return { code: result.status, log: result.stdout + result.stderr };
  };
  return { dir, run, put };
}

const options = ["--language", "en", "--voice", "woman-09", "--speed", "1.2"];

test("only browser connection timeouts retry, at most once, without rerunning speech", (t) => {
  const { dir, run, put } = workspace(t);
  const binary = "node_modules/.bin/remotion";
  const renderer = readFileSync(join(dir, binary), "utf8");
  const timeout =
    "Timed out after 25000 ms while trying to connect to the browser!";
  const mock = (message, once = false) =>
    put(
      binary,
      renderer.replace(
        "const args =",
        `
      if (!${once} || !fs.existsSync("attempts")) {
        fs.appendFileSync("attempts", "x");
        console.error(${JSON.stringify(message)});
        process.exit(1);
      }
      const args =`,
      ),
    );
  mock(timeout, true);
  const result = run(false, "advocate", ...options);
  assert.equal(result.code, 0, result.log);
  assert.match(result.log, /retrying browser startup once/);
  assert.equal(result.log.match(/7 distinct synthesis requests/g)?.length, 1);
  const [id] = readdirSync(join(dir, "data/runs"));
  for (const [error, attempts] of [
    [timeout, "xx"],
    ["Invalid props", "x"],
  ]) {
    put("attempts", "");
    mock(error);
    const failed = run(false, "--render-only", id);
    assert.notEqual(failed.code, 0);
    assert.equal(readFileSync(join(dir, "attempts"), "utf8"), attempts);
  }
  assert.equal(readdirSync(join(dir, "output/final")).length, 1);
});

test("standard and IELTS share unchanged recordings, but keep separate movies and resume checks", (t) => {
  const { dir, run } = workspace(t);
  const generate = (lesson) =>
    run(false, "advocate", ...options, "--lesson", lesson, "--resume");
  const standard = generate("standard");
  assert.equal(standard.code, 0, standard.log);
  assert.match(standard.log, /-standard-v1\.mp4/);
  const advanced = generate("ielts");
  assert.equal(advanced.code, 0, advanced.log);
  assert.match(advanced.log, /-ielts-v1\.mp4/);
  assert.match(advanced.log, /9 scenes, 2 distinct/);
  const board = JSON.parse(readFileSync(join(dir, "data/storyboard.json")));
  assert.equal(getStoryboardDurationInFrames(board), board.fps * 90);
  assert.match(board.scenes[5].narration, /I advocate a longer lunch break\./);
  assert.match(board.scenes[6].narration, /everyday life/);
  assert.match(generate("standard").log, /1 skipped/);
  assert.match(generate("ielts").log, /1 skipped/);
});

test("quick lessons keep the countdown silent, exclude the quiz sentence and resume independently", (t) => {
  const { dir, run } = workspace(t, { shortAudio: true });
  const flags = ["advocate", ...options, "--lesson", "quick"];
  const result = run(false, ...flags);
  assert.equal(result.code, 0, result.log);
  assert.match(result.log, /5 scenes, 5 distinct/);
  assert.match(result.log, /-quick-v1.mp4/);
  const [id] = readdirSync(join(dir, "data/runs"));
  const snapshot = (name) =>
    JSON.parse(readFileSync(join(dir, "data/runs", id, `${name}.json`)));
  const board = snapshot("storyboard");
  const { scenes, fps } = board;
  assert.deepEqual(
    scenes.map((s) => s.id),
    ["intro", "examples", "memory", "quiz", "outro"],
  );
  assert.equal(getStoryboardDurationInFrames(board), 30 * fps);
  const [, examples, memory, quiz, answer] = scenes;
  assert.equal(memory.transition.type, "none");
  assert.equal(quiz.transition.type, "none");
  const speech = Math.ceil(quiz.audioDurationSeconds * fps);
  assert.equal(countdownAt(quiz, fps, speech - 1), null);
  assert.equal(countdownAt(quiz, fps, speech).number, 3);
  assert.equal(countdownAt(quiz, fps, speech + fps).number, 2);
  assert.equal(countdownAt(quiz, fps, speech + 3 * fps - 1).number, 1);
  assert.equal(countdownAt(quiz, fps, speech + 3 * fps), null);
  assert.equal(
    quiz.onScreenText.title,
    "Teachers _____ small classes in schools.",
  );
  assert.doesNotMatch(
    JSON.stringify(quiz.onScreenText) + quiz.narration,
    /advocate/i,
  );
  assert.doesNotMatch(examples.narration, /Teachers/);
  assert.match(
    answer.narration,
    /^advocate\. Teachers advocate small classes in schools\./i,
  );
  assert.match(snapshot("speech").at(-1).text, /K EY2 T/);
  assert.ok(
    board.captions.every(
      (c) => c.endMs <= Math.round(getSceneStartSeconds(board)[3] * 1000),
    ),
  );
  const resume = run(false, ...flags, "--resume");
  assert.match(resume.log, /1 skipped/, resume.log);
  const restore = run(false, "--render-only", id);
  assert.equal(restore.code, 0, restore.log);
  assert.match(restore.log, /-quick-v2.mp4/);
  const full = run(false, "advocate", ...options, "--quiz", "--resume");
  assert.equal(full.code, 0, full.log);
  assert.match(full.log, /8 scenes, 4 distinct/);
  assert.match(full.log, /-quiz-v1.mp4/);
});

test("quick timing has separate duration limits, and long speech is never truncated", () => {
  assert.equal(
    parseCliArgs(args("advocate", "--lesson", "quick")).duration,
    36,
  );
  assert.equal(parseCliArgs(args("advocate")).duration, 90);
  for (const flags of [
    ["--lesson", "quick", "--duration", "46"],
    ["--duration", "40"],
    ["--lesson", "quick", "--duration", "29"],
    ["--lesson", "unknown"],
  ])
    assert.throws(() => parseCommand(args("advocate", ...flags)));
  assert.throws(
    () =>
      fitVoiceTiming({
        lesson: "quick",
        fps: 30,
        scenes: [
          {
            durationInSeconds: 45.04,
            transition: { type: "none", durationInSeconds: 0 },
          },
        ],
      }),
    /45s limit/,
  );
});

test("opening variants are distinct, reuse one session and leave the other scenes alone", (t) => {
  const { dir, run } = workspace(t);
  const question = "Who speaks up for you? A friend can advocate for you.";
  const statement = "Your school needs a library. You can advocate for one.";
  const choices = ["--hook", question, "--hook", statement, "--hook", question];
  const result = run(false, "advocate", ...options, ...choices);
  assert.equal(result.code, 0, result.log);
  assert.match(result.log, /2 rendered/);
  assert.match(result.log, /7 scenes, 1 distinct synthesis requests/);
  assert.match(result.log, /Reusing loaded model/);
  const runs = readdirSync(join(dir, "data/runs"));
  const boards = runs.map((id) =>
    JSON.parse(readFileSync(join(dir, "data/runs", id, "storyboard.json"))),
  );
  assert.equal(boards.length, 2);
  assert.deepEqual(boards.map((b) => b.scenes[0].onScreenText.opening).sort(), [
    "Who speaks up for you?",
    "Your school needs a library.",
  ]);
  assert.deepEqual(
    boards[0].scenes.slice(1).map((s) => s.narration),
    boards[1].scenes.slice(1).map((s) => s.narration),
  );
  assert.throws(
    () => parseCommand(args("advocate", "--hook", "a different word")),
    /must include/,
  );
  assert.throws(
    () => parseCommand(args("--file", "words.txt", "--hook", question), true),
    /single explicit word/,
  );
  assert.throws(
    () => parseCommand(args("advocate", "--hook", "<advocate|test>")),
    /Invalid input/,
  );
  assert.throws(
    () => parseCommand(args("--hook", question)),
    /single explicit/,
  );
  assert.throws(
    () => validateInput({ topic: "anomaly", hook: question }),
    /must include/,
  );
  assert.throws(
    () => validateInput({ topic: "advocate", hook: "Advocate for it!" }),
    /8-30/,
  );
});

const lesson = {
  topic: "advocate",
  language: "en",
  source: "output/final/advocate-test-v1.mp4",
  frames: 1800,
  starts: [0, 152, 483, 720, 1076, 1452, 1629],
};

test("remake manifests reject misidentified sources and broken chapter markers", () => {
  for (const change of [
    { topic: "arduous" },
    { source: "output/final/../advocate-test-v1.mp4" },
    { starts: lesson.starts.slice(1) },
    { starts: [1, 152, 483, 720, 1076, 1452, 1629] },
    { starts: [0, 152, 483, 483, 1076, 1452, 1629] },
    { starts: [0, 152, 483, 720, 1076, 1452, 1801] },
  ])
    assert.equal(
      lessonSchema.safeParse({ ...lesson, ...change }).success,
      false,
    );
});

test("remake preserves each cut, audio, previous previews and shared snapshots", (t) => {
  const { dir, put } = workspace(t);
  put("lessons.json", JSON.stringify([lesson]));
  put("data/storyboard.json", "previous");
  put(lesson.source, "");
  const preview = "output/previews/advocate-test-v1-illustrated";
  put(`${preview}.mp4`, "existing");
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAAAAAC4HznGAAAAC0lEQVR4nGNggAAAAAgAAbdYc5UAAAAASUVORK5CYII=",
    "base64",
  );
  for (const slot of ["hero", "memory", "example-1", "example-2", "example-3"])
    put(`public/illustrations/advocate/${slot}.png`, png);
  // Loop a short video stream to avoid encoding a full minute of test footage.
  const ffmpeg = (...args) =>
    execFileSync("ffmpeg", ["-v", "error", "-y", ...args], { cwd: dir });
  ffmpeg(
    "-f",
    "lavfi",
    "-i",
    "color=s=1080x1920:r=30:d=1",
    "-c:v",
    "libx264",
    "-preset",
    "ultrafast",
    "clip.mp4",
  );
  ffmpeg(
    "-stream_loop",
    "59",
    "-i",
    "clip.mp4",
    "-f",
    "lavfi",
    "-i",
    "sine=duration=60",
    "-c:v",
    "copy",
    "-c:a",
    "aac",
    lesson.source,
  );
  put(
    "node_modules/.bin/remotion",
    `#!/usr/bin/env node
if (!process.argv.includes("--muted")) process.exit(1);
require("node:fs").copyFileSync("${lesson.source}", process.argv[4]);`,
  );
  const run = (...args) =>
    execFileSync(
      process.execPath,
      [
        "--experimental-strip-types",
        "--experimental-default-type=module",
        resolve("src/pipeline/reillustrate.ts"),
        "lessons.json",
        ...args,
      ],
      { cwd: dir, env: { PATH: process.env.PATH, HOME: dir } },
    );
  const original = readFileSync(join(dir, lesson.source));
  run("--dry-run");
  assert.equal(existsSync(join(dir, "data/runs")), false);
  assert.equal(existsSync(join(dir, "public/runs")), false);
  run();
  assert.equal(existsSync(join(dir, "data/.generate.lock")), false);
  assert.deepEqual(readFileSync(join(dir, lesson.source)), original);
  assert.equal(
    readFileSync(join(dir, "data/storyboard.json"), "utf8"),
    "previous",
  );
  assert.equal(readFileSync(join(dir, `${preview}.mp4`), "utf8"), "existing");
  const hash = (file) =>
    ffmpeg("-i", file, "-map", "0:a:0", "-c", "copy", "-f", "hash", "-");
  assert.deepEqual(hash(`${preview}-2.mp4`), hash(lesson.source));
  const [id] = readdirSync(join(dir, "data/runs"));
  const { storyboard } = JSON.parse(
    readFileSync(join(dir, "data/runs", id, "props.json")),
  );
  assert.equal(getStoryboardDurationInFrames(storyboard), lesson.frames);
  assert.deepEqual(
    getSceneStartSeconds(storyboard).map((s) => Math.round(s * 30)),
    lesson.starts,
  );
  assert.equal(storyboard.scenes[3].visual.images.length, 3);
});

test("dry-run validates local copy with no media, writes or lock interaction", (t) => {
  const { dir, run, put } = workspace(t);
  put("data/.generate.lock", String(process.pid));
  const dry = run(true, "--file", "words.txt", ...options, "--dry-run");
  assert.equal(dry.code, 1);
  assert.match(dry.log, /1 ready, 1 unavailable/, dry.log);
  assert.match(dry.log, /advocate-woman-09-1p2x/);
  assert.match(dry.log, /K EY2 T/);
  assert.match(
    dry.log,
    /Missing artwork: hero, example-1, example-2, example-3, memory; affected scenes will use classic/,
  );
  const pro = run(
    false,
    "advocate",
    ...options,
    "--template",
    "classic-pro",
    "--dry-run",
  );
  assert.equal(pro.code, 0, pro.log);
  assert.match(pro.log, /advocate-woman-09-1p2x-classic-pro/);
  assert.match(
    pro.log,
    /Missing artwork: example-1, example-2, example-3, memory;/,
  );
  assert.equal(existsSync(join(dir, "public")), false);
  assert.equal(existsSync(join(dir, "data/runs")), false);
  const live = run(true, "--file", "words.txt", ...options);
  assert.equal(live.code, 1);
  assert.match(live.log, /already running/);
  assert.equal(
    readFileSync(join(dir, "data/.generate.lock"), "utf8"),
    String(process.pid),
  );
});

test("missing voice and model inputs fail before script generation", (t) => {
  const { dir, run, put } = workspace(t);
  const voice = run(false, "missing", "--voice", "unknown", "--dry-run");
  assert.equal(voice.code, 1);
  assert.match(voice.log, /Unknown IndexTTS voice/);
  put("local/checkpoints/gpt.pth", "");
  const model = run(false, "missing", ...options, "--dry-run");
  assert.equal(model.code, 1);
  assert.match(model.log, /Missing or empty IndexTTS inputs: .*gpt.pth/);
  assert.equal(existsSync(join(dir, "data/runs")), false);
  assert.equal(run(false, "missing", ...options).code, 1);
  const [id] = readdirSync(join(dir, "data/runs"));
  const status = JSON.parse(
    readFileSync(join(dir, "data/runs", id, "status.json"), "utf8"),
  );
  assert.equal(status.result, "failed");
  assert.equal(status.stage, "validate-input");
  assert.doesNotMatch(JSON.stringify(status), /gpt\.pth/);
});

test("model check loads and releases without script, synthesis or output", (t) => {
  const { dir, run, put } = workspace(t);
  put("data/words/catalog.json", "not-json");
  const check = ["--check-model", "--voice", "Bill"];
  assert.throws(() => parseCommand(args(...check, "--dry-run")));
  assert.throws(() => parseCommand(args("word", ...check)));
  assert.throws(() => parseCommand(args(...check), true));
  const result = run(false, ...check);
  assert.equal(result.code, 0, result.log);
  assert.match(result.log, /Model ready/);
  assert.equal(existsSync(join(dir, "public")), false);
  assert.equal(existsSync(join(dir, "data/runs")), false);
  assert.equal(existsSync(join(dir, "data/.generate.lock")), false);
  assert.deepEqual(readdirSync(join(dir, "data/cache/index-tts")), []);
});

test("cloud draft resumes offline, respects local edits and only retries transient responses", async (t) => {
  const { dir, put } = workspace(t);
  const cwd = process.cwd();
  const env = process.env;
  try {
    process.chdir(dir);
    process.env = { OPENAI_API_KEY: "test-only" };
    const input = parseCliArgs(args("advocate", ...options));
    const local = await generateScript(input, { offline: true });
    const draft = {
      ...local,
      hook: local.hook.replace("particular plan", "specific plan"),
    };
    const catalog = readFileSync("data/words/catalog.json", "utf8");
    put("data/words/catalog.json", "[]");
    let calls = 0;
    t.mock.method(globalThis, "fetch", async () => {
      calls++;
      if (calls === 1) return new Response(null, { status: 503 });
      if (calls > 2) return new Response(null, { status: 401 });
      return Response.json({
        choices: [{ message: { content: JSON.stringify(draft) } }],
      });
    });
    const remote = await generateScript(input);
    assert.equal(calls, 2);
    assert.notEqual(remote.hook, local.hook);
    delete process.env.OPENAI_API_KEY;
    assert.deepEqual(
      await generateScript(input, { resume: true, offline: true }),
      remote,
    );
    await assert.rejects(
      generateScript(
        { ...input, audience: "new audience" },
        { resume: true, offline: true },
      ),
      /No local/,
    );
    process.env.OPENAI_API_KEY = "test-only";
    await assert.rejects(generateScript(input), /401/);
    assert.equal(calls, 3);
    put("data/words/catalog.json", catalog);
    assert.deepEqual(await generateScript(input, { resume: true }), local);
  } finally {
    process.chdir(cwd);
    process.env = env;
  }
});

test("batch previews share one model, save separate QA reports and release the worker", (t) => {
  const { dir, run, put } = workspace(t);
  const catalog = readFileSync(join(dir, "data/words/catalog.json"), "utf8");
  const [first] = JSON.parse(catalog);
  const [second] = JSON.parse(catalog.replaceAll("advocate", "support"));
  put("data/words/catalog.json", JSON.stringify([first, second]));
  put("words.txt", "advocate\nsupport");
  const flags = ["--file", "words.txt", ...options, "--preview-voice"];
  const batch = run(true, ...flags);
  assert.equal(batch.code, 0, batch.log);
  assert.equal(batch.log.match(/Loading model/g)?.length, 1);
  assert.equal(batch.log.match(/Reusing loaded model/g)?.length, 1);
  const ids = readdirSync(join(dir, "data/runs"));
  assert.equal(ids.length, 2);
  for (const id of ids) {
    const qa = JSON.parse(
      readFileSync(join(dir, "data/runs", id, "audio-qa.json"), "utf8"),
    );
    assert.equal(qa.length, 1);
    assert.equal(qa[0].voiceoverFile, `runs/${id}/intro.mp3`);
    assert.equal(qa[0].silent, false);
  }
  const hits = run(true, ...flags);
  assert.equal(hits.code, 0, hits.log);
  assert.doesNotMatch(hits.log, /Loading model/);
  assert.ok(
    !readdirSync(join(dir, "data/cache/index-tts")).some((name) =>
      name.startsWith("work-"),
    ),
  );
  assert.equal(existsSync(join(dir, "data/.generate.lock")), false);
});

test("isolated run, resume, damaged output and render-only preserve earlier assets", (t) => {
  const { dir, run, put } = workspace(t);
  const single = (...flags) => run(false, "advocate", ...options, ...flags);
  const first = single();
  assert.equal(first.code, 0, first.log);
  const [id] = readdirSync(join(dir, "data/runs"));
  const status = JSON.parse(
    readFileSync(join(dir, "data/runs", id, "status.json"), "utf8"),
  );
  assert.equal(status.result, "completed");
  assert.deepEqual(status.voice, {
    provider: "index-tts",
    label: "woman-09",
    durationFactor: 1.2,
  });
  for (const stage of [
    "validate-input",
    "script",
    "storyboard",
    "voice",
    "audio-qa",
    "render",
  ])
    assert.ok(status.timingsMs[stage] >= 0);
  const movie = "output/final/advocate-woman-09-1p2x-v1.mp4";
  assert.ok(existsSync(join(dir, movie)));
  assert.ok(existsSync(join(dir, "public/runs", id, "intro.mp3")));
  assert.equal(existsSync(join(dir, "data/.generate.lock")), false);
  assert.match(single("--resume").log, /1 skipped/);
  put(movie, "damaged");
  assert.match(single("--resume").log, /v2.mp4/);
  put("data/storyboard.json", "{}");
  put("data/words/catalog.json", "[]");
  const replay = run(false, "--render-only", id);
  assert.equal(replay.code, 0, replay.log);
  assert.match(replay.log, /v3.mp4/);
  assert.doesNotMatch(replay.log, /Voice Agent/);
  assert.match(readFileSync(join(dir, ".env"), "utf8"), /bad.wav/);
});

// Opt-in acceptance test. Inspect the final mix, not just the storyboard:
// an early answer or a missing recording can otherwise pass timing checks.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  decodeMono,
  measureSpeech,
  sampleRate,
} from "../src/agents/audioQa.ts";
import {
  getSceneStartSeconds,
  getStoryboardDurationInFrames,
} from "../src/utils/duration.ts";
import {
  acquireGenerateLock,
  releaseGenerateLock,
} from "../src/utils/generateLock.ts";
import { benchmarkWorkspace } from "./benchmark-workspace.mjs";

const [, , seed, topic, voice, speed, hook] = process.argv;
if (!seed || !topic || !voice || !speed)
  throw new Error(
    "Expected <benchmark directory> <word> <voice> <speed> [hook]",
  );

acquireGenerateLock();
try {
  const { dir, env } = benchmarkWorkspace(topic, voice, speed);
  const cache = "data/cache/index-tts";
  cpSync(join(seed, cache), join(dir, cache), { recursive: true });
  // Keep the isolated project independent of the other local model trees.
  const aligner = "data/tools/speech-align";
  cpSync(aligner, join(dir, aligner), { recursive: true });
  const args = [
    "--experimental-strip-types",
    "--experimental-default-type=module",
    "src/pipeline/generateVideo.ts",
    topic,
    "--voice",
    voice,
    "--speed",
    speed,
    "--language",
    "en",
    "--lesson",
    "quick",
    "--template",
    "illustrated",
    "--align-speech",
    ...(hook ? ["--hook", hook] : []),
  ];
  for (const flags of [["--dry-run"], []])
    execFileSync(process.execPath, [...args, ...flags], {
      cwd: dir,
      env,
      stdio: "inherit",
    });
  const read = (path) => JSON.parse(readFileSync(join(dir, path), "utf8"));
  const board = read("data/storyboard.json");
  const { scenes, fps } = board;
  const [, id] = scenes[0].voiceoverFile.split("/");
  const movie = join(dir, read(`data/runs/${id}/status.json`).output);
  const starts = getSceneStartSeconds(board);
  const frames = getStoryboardDurationInFrames(board);
  assert.equal(scenes.length, 5);
  assert.ok(frames >= 30 * fps && frames <= 45 * fps);
  assert.ok(scenes.every((s) => s.visual.images?.length));
  assert.deepEqual(scenes[3].visual.images, scenes[4].visual.images);
  assert.ok(scenes[4].visual.items[0].words?.length);
  const audio = decodeMono(movie);
  const rms = (from, to) =>
    measureSpeech(
      audio.subarray(
        Math.round(from * sampleRate) * 2,
        Math.round(to * sampleRate) * 2,
      ),
      "",
    ).rmsDbfs;
  const reveal = starts[4];
  // Exclude 50 ms on either side to avoid AAC boundary effects.
  const prompt = rms(starts[3], reveal - 3);
  const countdown = rms(reveal - 2.95, reveal - 0.05);
  const answer = rms(reveal, reveal + 1.5);
  console.log({
    movie,
    frames,
    starts,
    rmsDbfs: { prompt, countdown, answer },
  });
  assert.ok(
    countdown < Math.min(prompt, answer) - 20,
    "Check speech in the answer window",
  );
  const times = [
    0,
    starts[1] + 1,
    starts[2] + 1,
    starts[3] + 0.5,
    reveal - 2.5,
    reveal - 1.5,
    reveal - 0.5,
    reveal + 0.3,
    reveal + 2,
    frames / fps - 1,
  ];
  const select = times.map((t) => `eq(n,${Math.round(t * fps)})`).join("+");
  execFileSync("ffmpeg", [
    "-v",
    "error",
    "-xerror",
    "-i",
    movie,
    "-f",
    "null",
    "-",
  ]);
  execFileSync("ffmpeg", [
    "-n",
    "-v",
    "error",
    "-i",
    movie,
    "-vf",
    `select='${select}',scale=270:480:flags=lanczos,tile=5x2:padding=4:color=0x344958`,
    "-frames:v",
    "1",
    join(dir, "practice.png"),
  ]);
} finally {
  releaseGenerateLock();
}

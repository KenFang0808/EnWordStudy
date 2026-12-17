// Opt-in, serial acceptance test: local speech models + Remotion. No API calls.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { lessonTiming } from "../src/models/video.ts";
import {
  getStoryboardDurationInFrames,
  getSceneStartSeconds,
} from "../src/utils/duration.ts";
import {
  acquireGenerateLock,
  releaseGenerateLock,
} from "../src/utils/generateLock.ts";
import { benchmarkWorkspace } from "./benchmark-workspace.mjs";

const cases = {
  standard: {
    topic: "courtesy",
    language: "zh",
    voice: "woman-11",
    tools: "bilingual",
  },
  ielts: {
    topic: "anomaly",
    language: "en",
    voice: "woman-09",
    tools: "speech-align",
  },
};
const [, , lesson, seed] = process.argv;
if (!Object.hasOwn(cases, lesson))
  throw new Error(
    "Expected standard|ielts [optional seed benchmark directory]",
  );
const { topic, language, voice, tools } = cases[lesson];
acquireGenerateLock();
try {
  const { dir, env, template } = benchmarkWorkspace(topic, voice, 1.2);
  assert.equal(
    template,
    "illustrated",
    `Install the local artwork for ${topic} first`,
  );
  const aligner = join("data/tools", tools);
  cpSync(aligner, join(dir, aligner), { recursive: true });
  if (seed) {
    const cache = "data/cache/index-tts";
    cpSync(join(seed, cache), join(dir, cache), { recursive: true });
  }
  const args = [
    "--experimental-strip-types",
    "--experimental-default-type=module",
    "src/pipeline/generateVideo.ts",
    topic,
    "--voice",
    voice,
    "--speed",
    "1.2",
    "--language",
    language,
    "--lesson",
    lesson,
    "--template",
    template,
    "--align-speech",
  ];
  for (const flags of [["--dry-run"], []]) {
    execFileSync(process.execPath, [...args, ...flags], {
      cwd: dir,
      env,
      stdio: "inherit",
    });
  }
  const read = (path) => JSON.parse(readFileSync(join(dir, path), "utf8"));
  const board = read("data/storyboard.json");
  const { scenes, fps } = board;
  const [, id] = scenes[0].voiceoverFile.split("/");
  const movie = join(dir, read(`data/runs/${id}/status.json`).output);
  const alignment = read(`data/runs/${id}/alignment.json`);
  const frames = getStoryboardDurationInFrames(board);
  const { minDurationSeconds, maxDurationSeconds } = lessonTiming(lesson);
  assert.equal(board.language, language);
  assert.equal(board.lesson, lesson);
  assert.equal(scenes.length, lesson === "standard" ? 7 : 9);
  assert.ok(
    frames >= fps * minDurationSeconds && frames <= fps * maxDurationSeconds,
  );
  for (const s of scenes) {
    assert.ok(s.visual.images?.length, `Missing illustration: ${s.id}`);
    assert.ok(alignment[s.id]?.words.length, `Missing alignment: ${s.id}`);
    assert.ok(
      s.audioDurationSeconds > 0 &&
        s.audioDurationSeconds <= s.durationInSeconds,
    );
  }
  const starts = getSceneStartSeconds(board);
  const select = starts
    .map(
      (t, i) =>
        `eq(n,${Math.round((t + Math.min(2, scenes[i].audioDurationSeconds / 2)) * fps)})`,
    )
    .join("+");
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
    `select='${select}',scale=324:576:flags=lanczos,tile=3x3:padding=4:color=0x344958`,
    "-frames:v",
    "1",
    join(dir, "scenes.png"),
  ]);
  console.log({ movie, frames, fps, captions: board.captions.length, starts });
} finally {
  releaseGenerateLock();
}

import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  accessSync,
  constants,
  existsSync,
  linkSync,
  mkdirSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { z } from "zod";
import { decodeMono, measureSpeech, sampleRate } from "../agents/audioQa.ts";
import { generateCaptions } from "../agents/captionAgent.ts";
import {
  illustrate,
  missingIllustrations,
} from "../agents/illustrationAgent.ts";
import { checkMovie } from "../agents/qaAgent.ts";
import { generateScript } from "../agents/scriptAgent.ts";
import { alignSpeech, checkAlignment } from "../agents/speechAlignment.ts";
import { generateStoryboard } from "../agents/storyboardAgent.ts";
import { applyVisuals } from "../agents/visualAgent.ts";
import { storyboardSchema, type Storyboard } from "../models/storyboard.ts";
import { VIDEO_DEFAULTS } from "../models/video.ts";
import { PATHS } from "../utils/assets.ts";
import {
  getStoryboardDurationInFrames,
  getTransitionDurationInFrames,
} from "../utils/duration.ts";
import {
  acquireGenerateLock,
  releaseGenerateLock,
} from "../utils/generateLock.ts";
import { illustrationStarts } from "../utils/illustrationTiming.ts";
import { writeJson } from "../utils/writeJson.ts";
import { prepareRenderer, remotion } from "./render.ts";
import { validateInput } from "./validateInput.ts";

const { fps, minDurationSeconds, maxDurationSeconds } = VIDEO_DEFAULTS;
export const lessonSchema = z
  .strictObject({
    topic: z.string().regex(/^[a-z]+(?:-[a-z]+)*$/),
    language: z.enum(["en", "zh"]),
    source: z.string().regex(/^output\/final\/(?:posted\/)?[a-z0-9_-]+\.mp4$/i),
    frames: z
      .int()
      .min(fps * minDurationSeconds)
      .max(fps * maxDurationSeconds),
    starts: z.array(z.int().nonnegative()).length(7),
  })
  .refine(
    ({ topic, source }) => basename(source).startsWith(`${topic}-`),
    "Source word mismatch",
  )
  .refine(
    ({ starts, frames }) =>
      starts[0] === 0 &&
      starts.every((start, i) => (starts[i + 1] ?? frames) - start >= fps),
    "Expected seven scene starts from frame zero, at least one second apart and within the movie",
  );
type Lesson = z.infer<typeof lessonSchema>;

// The start of the incoming scene is also the start of the outgoing transition.
export function retime(board: Storyboard, lesson: Lesson, pcm: Buffer) {
  const { starts, frames } = lesson;
  if (board.fps !== fps || board.scenes.length !== starts.length)
    throw new Error("Storyboard does not match the original lesson layout.");
  const bytesPerFrame = (sampleRate / fps) * 2;
  const scenes = board.scenes.map((original, i) => {
    const end = starts[i + 1] ?? frames;
    const length = end - starts[i];
    const overlap = getTransitionDurationInFrames(
      original,
      fps,
      i === starts.length - 1,
    );
    const scene = {
      ...original,
      visual: { ...original.visual },
      voiceoverFile: null,
      durationInSeconds: (length + overlap) / fps,
      audioDurationSeconds: length / fps,
    };
    if (scene.id === "usage" || scene.id === "examples") {
      const segment = pcm.subarray(
        starts[i] * bytesPerFrame,
        end * bytesPerFrame,
      );
      const { pauses } = measureSpeech(segment, scene.narration);
      scene.visual.itemStarts = illustrationStarts(scene, pauses);
    }
    return scene;
  });
  const timed = generateCaptions({
    ...board,
    scenes,
    musicFile: null,
    voiceoverFile: null,
  });
  if (getStoryboardDurationInFrames(timed) !== frames)
    throw new Error("Retimed storyboard changed the frame count.");
  return storyboardSchema.parse(timed);
}

function verifyMovie(file: string, frames: number, board: Storyboard) {
  checkMovie(file, board);
  const { streams } = JSON.parse(
    execFileSync(
      "ffprobe",
      [
        "-v",
        "error",
        "-show_entries",
        "stream=codec_type,codec_name,avg_frame_rate,r_frame_rate,nb_frames,start_time,duration",
        "-of",
        "json",
        file,
      ],
      { encoding: "utf8" },
    ),
  ) as { streams: Record<string, string>[] };
  const video = streams.find((s) => s.codec_type === "video");
  const audio = streams.filter((s) => s.codec_type === "audio");
  if (
    video?.avg_frame_rate !== `${fps}/1` ||
    video.r_frame_rate !== `${fps}/1` ||
    Number(video.nb_frames) !== frames ||
    Number(video.start_time) !== 0 ||
    audio.length !== 1 ||
    audio[0].codec_name !== "aac" ||
    Number(audio[0].start_time) !== 0 ||
    !(Math.abs(Number(audio[0].duration) - frames / fps) <= 0.25)
  )
    throw new Error(
      `Expected ${frames} frames at ${fps} fps and one aligned AAC track: ${file}`,
    );
}

const audioHash = (file: string) =>
  execFileSync(
    "ffmpeg",
    [
      "-nostdin",
      "-v",
      "error",
      "-i",
      file,
      "-map",
      "0:a:0",
      "-c",
      "copy",
      "-f",
      "hash",
      "-hash",
      "sha256",
      "-",
    ],
    { encoding: "utf8" },
  ).trim();

async function prepare(lesson: Lesson, aligned: boolean) {
  const { topic, language, source, frames } = lesson;
  const request = validateInput({ topic, language, template: "illustrated" });
  const script = await generateScript(request, { offline: true });
  const missing = missingIllustrations(script);
  if (missing.length)
    throw new Error(`${topic}: missing local artwork: ${missing.join(", ")}`);
  const raw = applyVisuals(generateStoryboard(request, script));
  const board = retime(raw, lesson, decodeMono(source));
  verifyMovie(source, frames, board);
  if (aligned) {
    if (language !== "zh")
      throw new Error("Existing MP4 alignment currently requires zh.");
    checkAlignment(
      board.scenes.map((s) => ({ id: s.id, text: s.narration })),
      language,
    );
  }
  const examples = board.scenes.find((s) => s.id === "examples");
  console.log(
    `${topic}: ${frames} frames; estimated example starts (s): ${examples?.visual.itemStarts}`,
  );
  return { lesson, script, board, aligned, hash: audioHash(source) };
}

async function render({
  lesson,
  script,
  board,
  aligned,
  hash,
}: Awaited<ReturnType<typeof prepare>>) {
  const id = `${lesson.topic}-art-${randomUUID()}`;
  const runDir = join("data/runs", id);
  const mediaDir = join("public/runs", id);
  const timed = aligned ? alignSpeech(board, [], runDir, lesson.source) : board;
  const art = await illustrate(timed, script, mediaDir, { offline: true });
  if (art.scenes.some((s) => !s.visual.images?.length))
    throw new Error(`Could not prepare all illustrations for ${lesson.topic}`);
  writeJson(join(runDir, "source.json"), { ...lesson, audioHash: hash });
  const run = prepareRenderer(art, runDir, mediaDir);
  const picture = join(runDir, "picture.mp4");
  mkdirSync(PATHS.previewDir, { recursive: true });
  const temp = join(PATHS.previewDir, `.${id}.mp4`);
  const stem = join(
    PATHS.previewDir,
    `${basename(lesson.source, ".mp4")}-illustrated${aligned ? "-aligned" : ""}`,
  );
  try {
    run(
      "render",
      picture,
      "--muted",
      "--concurrency=4",
      "--crf=16",
      "--log=warn",
    );
    execFileSync("ffmpeg", [
      "-nostdin",
      "-n",
      "-v",
      "error",
      "-i",
      picture,
      "-i",
      lesson.source,
      "-map",
      "0:v:0",
      "-map",
      "1:a:0",
      "-c",
      "copy",
      "-movflags",
      "+faststart",
      temp,
    ]);
    verifyMovie(temp, lesson.frames, art);
    if (audioHash(temp) !== hash) throw new Error("AAC stream changed.");
    let output = `${stem}.mp4`;
    for (let v = 2; existsSync(output); v++) output = `${stem}-${v}.mp4`;
    linkSync(temp, output);
    console.log(`${output} (${hash})`);
  } finally {
    rmSync(picture, { force: true });
    rmSync(temp, { force: true });
  }
}

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      "dry-run": { type: "boolean" },
      "align-speech": { type: "boolean" },
    },
  });
  if (positionals.length !== 1)
    throw new Error(
      "Usage: npm run illustrate:existing -- <manifest.json> [--dry-run] [--align-speech]",
    );
  const lessons = z
    .array(lessonSchema)
    .min(1)
    .parse(JSON.parse(readFileSync(positionals[0], "utf8")));
  accessSync(remotion, constants.X_OK);
  const dry = values["dry-run"];
  if (!dry) acquireGenerateLock();
  try {
    const jobs = [];
    for (const lesson of lessons)
      jobs.push(await prepare(lesson, Boolean(values["align-speech"])));
    if (!dry) for (const job of jobs) await render(job);
  } finally {
    if (!dry) releaseGenerateLock();
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

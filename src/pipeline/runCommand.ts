import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { alignIllustrations, checkNarrations } from "../agents/audioQa.ts";
import { generateCaptions } from "../agents/captionAgent.ts";
import {
  illustrate,
  illustrationSlotsFor,
  missingIllustrations,
} from "../agents/illustrationAgent.ts";
import { checkIndexModel, IndexTtsSession } from "../agents/indexTtsEngine.ts";
import { generateMusic } from "../agents/musicAgent.ts";
import { checkMovie, validateStoryboard } from "../agents/qaAgent.ts";
import { generateScript } from "../agents/scriptAgent.ts";
import { alignSpeech, checkAlignment } from "../agents/speechAlignment.ts";
import { generateStoryboard } from "../agents/storyboardAgent.ts";
import { applyVisuals } from "../agents/visualAgent.ts";
import { generateVoice, prepareSpeech } from "../agents/voiceAgent.ts";
import { checkVoice, planVoice } from "../agents/voiceConfig.ts";
import type { VideoRequest } from "../models/input.ts";
import { scriptSchema } from "../models/script.ts";
import { storyboardSchema } from "../models/storyboard.ts";
import { PATHS, slugify } from "../utils/assets.ts";
import { requireCommand } from "../utils/audio.ts";
import { getEnv, loadDotEnv } from "../utils/env.ts";
import {
  acquireGenerateLock,
  releaseGenerateLock,
} from "../utils/generateLock.ts";
import { buildOutputStem } from "../utils/outputName.ts";
import { countWords } from "../utils/words.ts";
import { writeJson } from "../utils/writeJson.ts";
import { createPipelineState, type PipelineStage } from "./pipelineState.ts";
import { remotion, renderProps, renderVideo } from "./render.ts";
import { parseCommand, validateInput, type Command } from "./validateInput.ts";

const message = (error: unknown) =>
  error instanceof Error ? error.message : String(error);
const readJson = (file: string): unknown =>
  JSON.parse(readFileSync(file, "utf8"));
const digest = (value: Buffer | string) =>
  createHash("sha256").update(value).digest("hex");

function dependencies(preview: boolean) {
  requireCommand("ffprobe");
  requireCommand("ffmpeg");
  if (!preview) requireCommand(remotion);
}

async function prepare(
  request: VideoRequest,
  command: Command,
  stage: (name: PipelineStage) => void,
) {
  const start = Date.now();
  const plan = planVoice(request);
  checkVoice(plan);
  if (
    command.alignSpeech &&
    (!["en", "zh"].includes(request.language) || plan.provider !== "index-tts")
  )
    throw new Error(
      "--align-speech requires --language en or zh and a local IndexTTS voice.",
    );
  const checked = Date.now();
  stage("script");
  const script = await generateScript(request, {
    offline: command.dryRun,
    resume: command.resume || command.refresh !== undefined,
  });
  const scripted = Date.now();
  stage("storyboard");
  const storyboard = applyVisuals(generateStoryboard(request, script));
  const speech = prepareSpeech(storyboard, plan, command.refresh);
  if (command.alignSpeech)
    checkAlignment(
      command.preview ? speech.slice(0, 1) : speech,
      request.language,
    );
  const baseStem = buildOutputStem({
    topic: request.topic,
    voiceLabel: plan.label,
    ttsProvider: plan.provider,
    durationFactor:
      plan.provider === "index-tts"
        ? String(plan.config.durationFactor)
        : plan.provider === "fish-audio"
          ? getEnv("FISH_SPEED")
          : undefined,
  });
  const stem =
    baseStem +
    (request.template === "classic-pro" ? "-classic-pro" : "") +
    (request.lesson && request.lesson !== "full" ? `-${request.lesson}` : "") +
    (request.quiz && request.lesson !== "quick" ? "-quiz" : "");
  const preparation = {
    "validate-input": checked - start,
    script: scripted - checked,
    storyboard: Date.now() - scripted,
  };
  return { request, plan, script, storyboard, speech, stem, preparation };
}

type Lesson = Awaited<ReturnType<typeof prepare>>;

function checkpoint(lesson: Lesson, aligned: boolean) {
  const { plan, request } = lesson;
  const inputs: string[] = [];
  if (plan.provider === "index-tts") {
    inputs.push(
      plan.config.voice,
      ...["config.yaml", "gpt.pth", "s2mel.pth", "codec.pth"].map((name) =>
        join(plan.config.modelDir, name),
      ),
    );
  }
  const slots = illustrationSlotsFor(request.template);
  for (const slot of slots) {
    const file = join(
      "public/illustrations",
      request.topic.toLowerCase(),
      `${slot}.png`,
    );
    if (existsSync(file)) inputs.push(file);
  }
  const stamps = inputs.map((file) => {
    const info = statSync(file);
    return [file, info.mtimeMs, info.ctimeMs, info.size];
  });
  const art = slots.length
    ? [getEnv("IMAGE_MODEL"), Boolean(getEnv("IMAGE_API_KEY"))]
    : null;
  const signature = [
    request,
    plan,
    lesson.script,
    lesson.speech,
    lesson.stem,
    stamps,
    art,
    ...(aligned ? ["speech-alignment-v1"] : []),
  ];
  return join("data/completed", `${digest(JSON.stringify(signature))}.json`);
}

function completedMovie(file: string) {
  if (!existsSync(file)) return;
  try {
    const { output, sha256, id } = readJson(file) as {
      output: string;
      sha256: string;
      id: string;
    };
    if (
      !/^output\/final\/[\w-]+\.mp4$/.test(output) ||
      !/^[a-z0-9-]+$/.test(id)
    )
      return;
    if (digest(readFileSync(output)) !== sha256) return;
    checkMovie(
      output,
      storyboardSchema.parse(readJson(`data/runs/${id}/storyboard.json`)),
    );
    return output;
  } catch {
    console.warn(`Ignoring incomplete checkpoint: ${file}`);
  }
}

function restore(id: string, aligned: boolean) {
  const dir = join("data/runs", id);
  const request = validateInput(readJson(join(dir, "input.json")));
  const script = scriptSchema.parse(readJson(join(dir, "script.json")));
  const storyboard = storyboardSchema.parse(
    readJson(join(dir, "storyboard.json")),
  );
  const { stem, mediaId } = readJson(join(dir, "status.json")) as {
    stem: string;
    mediaId: string;
  };
  if (
    !/^[a-z0-9-]+$/.test(stem) ||
    !/^[a-z0-9-]+$/.test(mediaId) ||
    storyboard.topic !== request.topic ||
    script.topic !== request.topic ||
    storyboard.language !== request.language ||
    script.language !== request.language
  ) {
    throw new Error(`Inconsistent snapshot: ${id}`);
  }
  renderProps(storyboard, `public/runs/${mediaId}`);
  validateStoryboard(storyboard);
  let speech: ReturnType<typeof prepareSpeech> = [];
  if (aligned) {
    const original = join("data/runs", mediaId);
    const status = readJson(join(original, "status.json")) as {
      voice?: { provider?: string };
    };
    if (
      !["en", "zh"].includes(request.language) ||
      status.voice?.provider !== "index-tts"
    )
      throw new Error("--align-speech requires an en or zh IndexTTS snapshot.");
    speech = z
      .array(z.object({ id: z.string(), text: z.string() }))
      .parse(readJson(join(original, "speech.json")));
    if (storyboard.scenes.some(({ id }, i) => speech[i]?.id !== id))
      throw new Error("Saved speech does not match the storyboard.");
    checkAlignment(speech, request.language);
  }
  return { request, script, storyboard, stem, mediaId, speech };
}

async function execute(
  lesson: Lesson | ReturnType<typeof restore>,
  command: Command,
  session?: IndexTtsSession,
) {
  const { request, script, stem } = lesson;
  const key =
    "plan" in lesson && !command.preview
      ? checkpoint(lesson, command.alignSpeech)
      : undefined;
  const force = getEnv("IMAGE_FORCE_REGEN");
  const refreshArt =
    request.template !== "classic" &&
    (force === "1" ||
      illustrationSlotsFor(request.template).some((slot) => slot === force));
  if (key && command.resume && !refreshArt) {
    const output = completedMovie(key);
    if (output) {
      console.log(`Already complete: ${output}`);
      return "skipped";
    }
  }

  const id = `${slugify(request.topic)}-${randomUUID()}`;
  const runDir = join("data/runs", id);
  const mediaId = "mediaId" in lesson ? lesson.mediaId : id;
  const mediaDir = join("public/runs", mediaId);
  const state = createPipelineState(request);
  state.script = script;
  state.storyboard = lesson.storyboard;
  const timings: Partial<Record<PipelineStage, number>> =
    "preparation" in lesson ? lesson.preparation : {};
  const voice =
    "plan" in lesson
      ? {
          provider: lesson.plan.provider,
          label: lesson.plan.label,
          durationFactor:
            lesson.plan.provider === "index-tts"
              ? lesson.plan.config.durationFactor
              : undefined,
        }
      : undefined;
  let start = Date.now();
  const status = (result: string, error?: string) => {
    writeJson(join(runDir, "status.json"), {
      id,
      mediaId,
      stem,
      result,
      voice,
      stage: state.stage,
      timingsMs: timings,
      output: state.outputPath,
      error,
      updated: new Date().toISOString(),
    });
  };
  const stage = (next: PipelineStage) => {
    if (state.stage !== "validate-input")
      timings[state.stage] = Date.now() - start;
    state.stage = next;
    start = Date.now();
    status("running");
    console.log(`[${id}] ${next}`);
  };

  try {
    writeJson(join(runDir, "input.json"), request);
    writeJson(join(runDir, "script.json"), script);
    if ("plan" in lesson) {
      writeJson(join(runDir, "speech.json"), lesson.speech);
      stage("voice");
      state.storyboard = await generateVoice(
        lesson.storyboard,
        lesson.plan,
        lesson.speech,
        mediaDir,
        command.refresh,
        command.preview,
        session,
      );
      if (!command.preview && getEnv("INDEX_TTS_BATCH_REUSE") !== "1")
        await session?.beforeRender();
    }
    stage("audio-qa");
    const reports = checkNarrations(state.storyboard, runDir);
    if ("plan" in lesson) {
      if (command.preview) {
        if (command.alignSpeech)
          alignSpeech(state.storyboard, lesson.speech, runDir);
        timings["audio-qa"] = Date.now() - start;
        state.outputPath = join(mediaDir, "intro.mp3");
        status("preview");
        console.log(`Listen: ${state.outputPath}`);
        return "preview";
      }
      if (request.template !== "classic") {
        stage("visual");
        state.storyboard = await illustrate(
          state.storyboard,
          script,
          mediaDir,
          {
            template: request.template,
          },
        );
        alignIllustrations(state.storyboard, reports);
        const count = state.storyboard.scenes.filter(
          (s) => s.visual.images?.length,
        ).length;
        console.log(
          `Illustrated ${count}/${state.storyboard.scenes.length} scenes; others use classic.`,
        );
      }
      stage("music");
      state.storyboard = generateMusic(state.storyboard, mediaDir);
    }
    if (command.alignSpeech || "plan" in lesson) {
      stage("captions");
      state.storyboard = command.alignSpeech
        ? alignSpeech(state.storyboard, lesson.speech, runDir)
        : generateCaptions(state.storyboard);
    }
    stage("compose");
    writeJson(join(runDir, "storyboard.json"), state.storyboard);
    const output = renderVideo(state, runDir, mediaDir, stem, stage);
    timings.render = Date.now() - start;
    // Compatibility snapshots for Studio only. Running jobs never read these.
    writeJson(PATHS.input, request);
    writeJson(PATHS.script, script);
    writeJson(PATHS.storyboard, state.storyboard);
    status("completed");
    if (key)
      writeJson(key, { id, output, sha256: digest(readFileSync(output)) });
    console.log(`Done: ${output}`);
    return "completed";
  } catch (error) {
    timings[state.stage] = Date.now() - start;
    // Third-party errors may contain request data. Persist only stage/status.
    status("failed", error instanceof Error ? error.name : "Error");
    throw error;
  }
}

async function runQueue(command: Command, session?: IndexTtsSession) {
  if (command.modelVoice) {
    const plan = planVoice({ voice: command.modelVoice });
    if (plan.provider !== "index-tts")
      throw new Error("Expected local IndexTTS.");
    checkVoice(plan);
    await checkIndexModel(plan.config);
    console.log(
      `IndexTTS loaded on ${plan.config.device} and released. No speech generated.`,
    );
    return;
  }
  dependencies(command.preview);
  if (command.renderOnly) {
    const snapshot = restore(command.renderOnly, command.alignSpeech);
    if (command.dryRun) console.log(`Checked snapshot: ${command.renderOnly}`);
    else await execute(snapshot, command);
    return;
  }
  let failed = 0;
  let skipped = 0;
  for (const request of command.requests) {
    let preparing: PipelineStage | undefined = "validate-input";
    const start = Date.now();
    try {
      const lesson = await prepare(request, command, (stage) => {
        preparing = stage;
      });
      preparing = undefined;
      if (command.dryRun) {
        if (request.template !== "classic" && !command.preview) {
          const missing = missingIllustrations(lesson.script, request.template);
          if (missing.length) {
            const fallback = getEnv("IMAGE_API_KEY")
              ? "would request paid images"
              : "affected scenes will use classic";
            console.warn(
              `[${request.topic}] Missing artwork: ${missing.join(", ")}; ${fallback}.`,
            );
          }
        }
        const hints = lesson.speech[0].text.match(/<[^>]+>/g) ?? [];
        console.log(
          `[ready] ${lesson.stem} | ${request.language} | ${countWords(lesson.storyboard.scenes.map((s) => s.narration).join(" "))} words | ${hints.join(", ") || "no intro hint"}`,
        );
      } else if ((await execute(lesson, command, session)) === "skipped")
        skipped++;
    } catch (error) {
      console.error(`[${request.topic}] ${message(error)}`);
      failed++;
      if (preparing && !command.dryRun) {
        const id = `${slugify(request.topic)}-${randomUUID()}`;
        const runDir = join("data/runs", id);
        writeJson(join(runDir, "input.json"), request);
        writeJson(join(runDir, "status.json"), {
          id,
          result: "failed",
          stage: preparing,
          elapsedMs: Date.now() - start,
          error: error instanceof Error ? error.name : "Error",
          updated: new Date().toISOString(),
        });
        console.error(`[${id}] failed during ${preparing}`);
      }
    }
  }
  const ready = command.requests.length - failed - skipped;
  console.log(
    command.dryRun
      ? `Preflight: ${ready} ready, ${failed} unavailable. No media generated.`
      : `${ready} ${command.preview ? "previews" : "rendered"}, ${skipped} skipped, ${failed} failed.`,
  );
  if (failed) process.exitCode = 1;
}

export async function runCommand(batch: boolean) {
  try {
    loadDotEnv();
    const command = parseCommand(process.argv, batch);
    if (command.dryRun) return await runQueue(command);
    acquireGenerateLock();
    try {
      const session =
        command.requests.length > 1 && getEnv("INDEX_TTS_BATCH_REUSE") !== "0"
          ? new IndexTtsSession()
          : undefined;
      try {
        await runQueue(command, session);
      } finally {
        await session?.close();
      }
    } finally {
      releaseGenerateLock();
    }
  } catch (error) {
    console.error(message(error));
    process.exitCode = 1;
  }
}

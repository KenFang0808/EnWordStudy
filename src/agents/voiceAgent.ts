import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Storyboard } from "../models/storyboard.ts";
import { lessonTiming } from "../models/video.ts";
import {
  getLocalAudioDurationSeconds,
  requireCommand,
} from "../utils/audio.ts";
import {
  COUNTDOWN_SECONDS,
  getStoryboardDurationInFrames,
  secondsToFrames,
} from "../utils/duration.ts";
import { getEnv } from "../utils/env.ts";
import { hasCjkCharacters, isChineseLanguage } from "../utils/text.ts";
import { annotateSpokenPronunciations } from "./englishPronunciation.ts";
import {
  synthesizeIndexScenes,
  type IndexTtsSession,
} from "./indexTtsEngine.ts";
import type { VoicePlan } from "./voiceConfig.ts";

const TAIL_SECONDS = 0.3;
const MIN_SCENE_SECONDS = 3;
const DEFAULT_SAY_VOICE = "Samantha";
const DEFAULT_SAY_RATE = "170";
const FISH_DEFAULT_MODEL = "s2-pro";
const FISH_DEFAULT_SPEED = 1;
const FISH_DEFAULT_TEMPERATURE = 0.7;
const FISH_DEFAULT_TOP_P = 0.7;
const FISH_DEFAULT_LATENCY = "normal";
const ELEVENLABS_DEFAULT_MODEL = "eleven_multilingual_v2";
const ELEVENLABS_DEFAULT_STABILITY = 0.45;
const ELEVENLABS_DEFAULT_SIMILARITY_BOOST = 0.8;
const ELEVENLABS_DEFAULT_STYLE = 0.2;

const parseNumberEnv = (name: string, fallback: number): number => {
  const raw = getEnv(name);
  if (!raw) {
    return fallback;
  }

  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : fallback;
};

const mapIndexTtsLanguage = (language: string): string => {
  const normalized = language.trim().toLowerCase();
  if (
    normalized === "zh" ||
    normalized === "zh-cn" ||
    normalized === "zh-hans" ||
    normalized === "cn"
  ) {
    return "ZH";
  }
  if (normalized === "en" || normalized === "en-us" || normalized === "en-gb") {
    return "EN";
  }
  if (normalized === "ja" || normalized === "ja-jp" || normalized === "jp") {
    return "JA";
  }
  if (normalized === "es" || normalized === "es-es" || normalized === "es-mx") {
    return "ES";
  }
  if (normalized === "ar" || normalized === "ar-sa") {
    return "AR";
  }

  throw new Error(`IndexTTS does not support language "${language}".`);
};

const assertNarrationMatchesLanguage = (
  narration: string,
  language: string,
  sceneId: string,
): void => {
  if (isChineseLanguage(language) && !hasCjkCharacters(narration)) {
    throw new Error(
      `Voice Agent: bilingual scene "${sceneId}" has no Chinese explanation.`,
    );
  }
  if (/^en(?:-|$)/i.test(language.trim()) && hasCjkCharacters(narration)) {
    throw new Error(
      `Voice Agent: English scene "${sceneId}" contains Chinese copy.`,
    );
  }
};

const synthesizeWithOpenAI = async (
  narration: string,
  outputPath: string,
): Promise<void> => {
  const apiKey = getEnv("OPENAI_API_KEY");
  if (!apiKey) {
    throw new Error("OPENAI_API_KEY is missing.");
  }

  const response = await fetch("https://api.openai.com/v1/audio/speech", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: "tts-1",
      voice: "nova",
      input: narration,
      format: "mp3",
    }),
  });

  if (!response.ok) {
    throw new Error(`OpenAI TTS failed (${response.status}).`);
  }

  writeFileSync(outputPath, new Uint8Array(await response.arrayBuffer()));
};

const synthesizeWithFishAudio = async (
  narration: string,
  outputPath: string,
): Promise<void> => {
  const apiKey = getEnv("FISH_API_KEY");
  if (!apiKey) {
    throw new Error("FISH_API_KEY is missing.");
  }

  const response = await fetch("https://api.fish.audio/v1/tts", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      model: getEnv("FISH_MODEL") ?? FISH_DEFAULT_MODEL,
    },
    body: JSON.stringify({
      text: narration,
      reference_id: getEnv("FISH_REFERENCE_ID") || undefined,
      temperature: parseNumberEnv("FISH_TEMPERATURE", FISH_DEFAULT_TEMPERATURE),
      top_p: parseNumberEnv("FISH_TOP_P", FISH_DEFAULT_TOP_P),
      prosody: {
        speed: parseNumberEnv("FISH_SPEED", FISH_DEFAULT_SPEED),
      },
      latency: getEnv("FISH_LATENCY") ?? FISH_DEFAULT_LATENCY,
      normalize: true,
      format: "mp3",
    }),
  });

  if (!response.ok) {
    throw new Error(`Fish Audio TTS failed (${response.status}).`);
  }

  writeFileSync(outputPath, new Uint8Array(await response.arrayBuffer()));
};

const synthesizeWithElevenLabs = async (
  narration: string,
  outputPath: string,
): Promise<void> => {
  const apiKey = getEnv("ELEVENLABS_API_KEY");
  const voiceId = getEnv("ELEVENLABS_VOICE_ID");
  const modelId = getEnv("ELEVENLABS_MODEL_ID") ?? ELEVENLABS_DEFAULT_MODEL;
  if (!apiKey || !voiceId) {
    throw new Error("ELEVENLABS_API_KEY or ELEVENLABS_VOICE_ID is missing.");
  }

  const response = await fetch(
    `https://api.elevenlabs.io/v1/text-to-speech/${voiceId}?output_format=mp3_44100_128`,
    {
      method: "POST",
      headers: {
        "xi-api-key": apiKey,
        "Content-Type": "application/json",
        Accept: "audio/mpeg",
      },
      body: JSON.stringify({
        text: narration,
        model_id: modelId,
        voice_settings: {
          stability: parseNumberEnv(
            "ELEVENLABS_STABILITY",
            ELEVENLABS_DEFAULT_STABILITY,
          ),
          similarity_boost: parseNumberEnv(
            "ELEVENLABS_SIMILARITY_BOOST",
            ELEVENLABS_DEFAULT_SIMILARITY_BOOST,
          ),
          style: parseNumberEnv("ELEVENLABS_STYLE", ELEVENLABS_DEFAULT_STYLE),
        },
      }),
    },
  );

  if (!response.ok) {
    throw new Error(`ElevenLabs TTS failed (${response.status}).`);
  }

  writeFileSync(outputPath, new Uint8Array(await response.arrayBuffer()));
};

const synthesizeWithMacSay = (narration: string, outputPath: string): void => {
  requireCommand("say");
  requireCommand("ffmpeg");
  const textPath = join(tmpdir(), `ai-video-narration-${Date.now()}.txt`);
  const aiffPath = join(tmpdir(), `ai-video-narration-${Date.now()}.aiff`);
  writeFileSync(textPath, narration, "utf8");
  execFileSync(
    "say",
    [
      "-v",
      DEFAULT_SAY_VOICE,
      "-r",
      DEFAULT_SAY_RATE,
      "-f",
      textPath,
      "-o",
      aiffPath,
    ],
    {
      stdio: "pipe",
    },
  );
  execFileSync(
    "ffmpeg",
    [
      "-y",
      "-i",
      aiffPath,
      "-ar",
      "44100",
      "-ac",
      "1",
      "-b:a",
      "128k",
      outputPath,
    ],
    { stdio: "pipe" },
  );
};

export function prepareSpeech(
  storyboard: Storyboard,
  plan: VoicePlan,
  refresh?: string,
) {
  if (
    refresh !== undefined &&
    (plan.provider !== "index-tts" ||
      (refresh !== "all" &&
        !storyboard.scenes.some((scene) => scene.id === refresh)))
  ) {
    throw new Error(
      "Expected --refresh-scene all or an existing scene ID with IndexTTS.",
    );
  }
  if (plan.provider === "index-tts") mapIndexTtsLanguage(storyboard.language);
  for (const scene of storyboard.scenes) {
    if (scene.narration.trim().length === 0) {
      throw new Error(`Voice Agent: scene "${scene.id}" is missing narration.`);
    }
    assertNarrationMatchesLanguage(
      scene.narration,
      storyboard.language,
      scene.id,
    );
  }
  const hint = storyboard.scenes.find((s) => s.id === "intro")?.onScreenText;
  return storyboard.scenes.map(({ id, narration }) => ({
    id,
    text:
      plan.provider === "index-tts"
        ? annotateSpokenPronunciations(narration, storyboard.topic, hint)
        : narration,
  }));
}

export const generateVoice = async (
  storyboard: Storyboard,
  plan: VoicePlan,
  speech: ReturnType<typeof prepareSpeech>,
  mediaDir: string,
  refresh?: string,
  preview = false,
  session?: IndexTtsSession,
): Promise<Storyboard> => {
  const selected = preview ? storyboard.scenes.slice(0, 1) : storyboard.scenes;
  mkdirSync(mediaDir, { recursive: true });
  const jobs = speech.slice(0, selected.length).map((item) => ({
    ...item,
    outputPath: join(process.cwd(), mediaDir, `${item.id}.mp3`),
  }));
  console.log(`Voice: ${plan.provider} / ${plan.label}, ${jobs.length} scenes`);
  if (plan.provider === "index-tts") {
    const hints = new Set(
      jobs.flatMap(({ text }) => text.match(/<[^|>]+\|[^>]+>/g) ?? []),
    );
    console.log(
      `Voice Agent: pronunciation hints: ${[...hints].join(", ") || "none"}`,
    );
    await synthesizeIndexScenes(
      plan.config,
      mapIndexTtsLanguage(storyboard.language),
      jobs,
      refresh,
      session,
    );
  } else {
    const synthesize = {
      elevenlabs: synthesizeWithElevenLabs,
      "fish-audio": synthesizeWithFishAudio,
      openai: synthesizeWithOpenAI,
      "macos-say": synthesizeWithMacSay,
    }[plan.provider];
    for (const job of jobs) await synthesize(job.text, job.outputPath);
  }
  const scenes = [];
  for (const [index, scene] of selected.entries()) {
    const relativeFile = join(mediaDir, `${scene.id}.mp3`).replace(
      /^public\//,
      "",
    );
    const audioDurationSeconds = getLocalAudioDurationSeconds(
      jobs[index].outputPath,
    );
    scenes.push({
      ...scene,
      voiceoverFile: relativeFile,
      audioDurationSeconds,
      durationInSeconds:
        scene.practice?.phase === "question"
          ? Math.ceil(audioDurationSeconds * storyboard.fps) / storyboard.fps +
            COUNTDOWN_SECONDS
          : Math.max(
              MIN_SCENE_SECONDS,
              audioDurationSeconds +
                Math.max(
                  TAIL_SECONDS,
                  scene.transition.durationInSeconds + 1 / storyboard.fps,
                ),
            ),
    });
    console.log(
      `Voice Agent: finished ${scene.id} (${audioDurationSeconds.toFixed(2)}s)`,
    );
  }

  if (preview) return { ...storyboard, scenes };

  return fitVoiceTiming({ ...storyboard, voiceoverFile: null, scenes });
};

// Remotion rounds each scene and transition separately. Distribute whole
// frames without stretching the fixed response window after a quiz prompt.
export function fitVoiceTiming(storyboard: Storyboard): Storyboard {
  const { fps, scenes } = storyboard;
  const frames = getStoryboardDurationInFrames(storyboard);
  const naturalDuration = frames / fps;
  const { minDurationSeconds, maxDurationSeconds } = lessonTiming(
    storyboard.lesson,
  );
  if (naturalDuration > maxDurationSeconds) {
    throw new Error(
      `Voice Agent: narration is ${naturalDuration.toFixed(1)}s, exceeding the ${maxDurationSeconds}s limit. Shorten the script or increase the speaking rate.`,
    );
  }

  const missing = minDurationSeconds * fps - frames;
  if (missing <= 0) return storyboard;
  const adjustable = scenes.filter(
    (s) => s.practice?.phase !== "question",
  ).length;
  const each = Math.floor(missing / adjustable);
  let remainder = missing % adjustable;
  return {
    ...storyboard,
    scenes: scenes.map((scene) =>
      scene.practice?.phase === "question"
        ? scene
        : {
            ...scene,
            durationInSeconds:
              (secondsToFrames(scene.durationInSeconds, fps) +
                each +
                Number(remainder-- > 0)) /
              fps,
          },
    ),
  };
}

import { existsSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import type { VideoRequest } from "../models/input.ts";
import { getEnv } from "../utils/env.ts";
import { requireCommand } from "../utils/audio.ts";
import { resolveVoiceLabel, voiceLabelFromPath } from "../utils/outputName.ts";
import type { IndexTtsConfig } from "./indexTtsEngine.ts";

export type VoicePlan =
  | {
      provider: "index-tts";
      label: string;
      config: IndexTtsConfig;
    }
  | {
      provider: "elevenlabs" | "fish-audio" | "openai" | "macos-say";
      label: string;
    };

export function resolvePrompt(root: string, name: string): string {
  if (/\.wav$/i.test(name)) return resolve(name);
  if (!/^[a-z0-9_-]+$/i.test(name)) {
    throw new Error(
      "Expected --voice Bill, woman-09, another preset or a WAV path.",
    );
  }
  const preset = /^bill$/i.test(name) ? "Bill" : name;
  const example = name.toLowerCase().replace(/_/g, "-");
  const candidates = [
    join(root, "outputs/presets", preset, "prompt.wav"),
    join(root, "examples", `${example.replace(/-/g, "_")}.wav`),
    join(root, "examples", `${example}.wav`),
  ];
  const prompt = candidates.find((file) => existsSync(file));
  if (!prompt) throw new Error(`Unknown IndexTTS voice: ${name}`);
  return prompt;
}

// Choose once per lesson. An explicit local voice must never fall through to
// a configured cloud account or macOS "say" partway through a lesson.
export function planVoice(
  request: Pick<VideoRequest, "voice" | "speed">,
): VoicePlan {
  const root = resolve(
    getEnv("INDEX_TTS_ROOT") ?? "/Users/bytedance/index-tts",
  );
  if (request.voice === undefined && request.speed === undefined) {
    const provider =
      getEnv("ELEVENLABS_API_KEY") && getEnv("ELEVENLABS_VOICE_ID")
        ? "elevenlabs"
        : getEnv("FISH_API_KEY")
          ? "fish-audio"
          : getEnv("OPENAI_API_KEY")
            ? "openai"
            : !getEnv("INDEX_TTS_VOICE") && !existsSync(root)
              ? "macos-say"
              : undefined;
    if (provider) return { provider, label: resolveVoiceLabel(provider) };
  }

  const voice = request.voice
    ? resolvePrompt(root, request.voice)
    : resolve(root, getEnv("INDEX_TTS_VOICE") ?? "examples/voice_01.wav");
  const durationFactor =
    request.speed ?? Number(getEnv("INDEX_TTS_DURATION_FACTOR") ?? 1);
  if (!(durationFactor >= 0.5 && durationFactor <= 2)) {
    throw new Error("Invalid IndexTTS duration factor (0.5–2.0).");
  }
  const bundled = join(root, ".venv/bin/python");
  const python =
    getEnv("INDEX_TTS_PYTHON") ?? (existsSync(bundled) ? bundled : "python3");
  return {
    provider: "index-tts",
    label: voiceLabelFromPath(voice),
    config: {
      root,
      voice,
      durationFactor,
      python: python.includes("/") ? resolve(root, python) : python,
      device: getEnv("INDEX_TTS_DEVICE") ?? "mps",
      modelDir: resolve(root, getEnv("INDEX_TTS_MODEL_DIR") ?? "checkpoints"),
    },
  };
}

export function checkVoice(plan: VoicePlan) {
  if (plan.provider === "macos-say") requireCommand("say");
  if (plan.provider !== "index-tts") return;
  const { root, voice, python, modelDir } = plan.config;
  requireCommand(python);
  const files = [
    voice,
    join(root, "indextts/infer_v2_5.py"),
    "src/data/cmudict.dict",
    "scripts/index_tts_worker.py",
    ...[
      "config.yaml",
      "gpt.pth",
      "s2mel.pth",
      "codec.pth",
      "wav2vec2bert_stats.pt",
      "feat1.pt",
      "feat2.pt",
    ].map((name) => join(modelDir, name)),
  ];
  const missing = files.filter((file) => {
    if (!existsSync(file)) return true;
    const info = statSync(file);
    return !info.isFile() || !info.size;
  });
  if (missing.length)
    throw new Error(`Missing or empty IndexTTS inputs: ${missing.join(", ")}`);
}

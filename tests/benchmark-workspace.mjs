import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  symlinkSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { checkVoice, planVoice } from "../src/agents/voiceConfig.ts";
import { loadDotEnv } from "../src/utils/env.ts";
import { validateInput } from "../src/pipeline/validateInput.ts";

export function benchmarkWorkspace(topic, voice, speed, others = []) {
  loadDotEnv();
  const request = validateInput({
    topic,
    voice,
    speed: Number(speed),
    language: "en",
  });
  const plan = planVoice(request);
  for (const word of others) validateInput({ ...request, topic: word });
  checkVoice(plan);
  const config = plan.config;
  const env = {
    ...process.env,
    INDEX_TTS_ROOT: config.root,
    INDEX_TTS_MODEL_DIR: config.modelDir,
    INDEX_TTS_PYTHON: config.python,
    INDEX_TTS_DEVICE: config.device,
    OPENAI_API_KEY: "",
    IMAGE_API_KEY: "",
  };
  mkdirSync("data/benchmarks", { recursive: true });
  const dir = mkdtempSync(`data/benchmarks/${topic}-`);
  console.log(`Benchmark: ${dir}`);
  for (const name of [
    "src",
    "scripts",
    "package.json",
    "tsconfig.json",
    "remotion.config.ts",
    "data/words/catalog.json",
  ])
    cpSync(name, join(dir, name), { recursive: true });
  symlinkSync(resolve("node_modules"), join(dir, "node_modules"), "dir");
  const artwork = [topic, ...others].map((word) =>
    join("public/illustrations", word.toLowerCase()),
  );
  const template = artwork.every((path) => existsSync(path))
    ? "illustrated"
    : "classic";
  if (template === "illustrated") {
    for (const art of artwork) cpSync(art, join(dir, art), { recursive: true });
  }
  return { dir, env, template };
}

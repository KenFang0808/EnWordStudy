import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { videoRequestSchema, type VideoRequest } from "../models/input.ts";
import { PATHS } from "../utils/assets.ts";
import { findHookIssues } from "../utils/copyQuality.ts";

export function selectWords(text: string, range?: string): string[] {
  const words = text
    .split(/\r?\n/)
    .map((line) => line.trim().toLowerCase())
    .filter((word) => word && !word.startsWith("#"));
  if (!words.length) throw new Error("Empty word list.");
  if (range === undefined) return [...new Set(words)];
  const match = /^(\d+)-(\d+)$/.exec(range);
  const first = Number(match?.[1]);
  const last = Number(match?.[2]);
  if (!match || first < 1 || last < first || last > words.length) {
    throw new Error(
      `Invalid --range ${range}; expected 1-based start-end within 1-${words.length}.`,
    );
  }
  return [...new Set(words.slice(first - 1, last))];
}

export function parseCommand(argv: string[], batch = false) {
  const { values, positionals } = parseArgs({
    args: argv.slice(2).filter((arg) => arg !== "--"),
    allowPositionals: true,
    options: {
      topic: { type: "string" },
      language: { type: "string" },
      duration: { type: "string" },
      style: { type: "string" },
      audience: { type: "string" },
      voice: { type: "string" },
      speed: { type: "string" },
      template: { type: "string" },
      lesson: { type: "string" },
      quiz: { type: "boolean" },
      hook: { type: "string", multiple: true },
      file: { type: "string" },
      range: { type: "string" },
      "dry-run": { type: "boolean" },
      "check-model": { type: "boolean" },
      resume: { type: "boolean" },
      "preview-voice": { type: "boolean" },
      "align-speech": { type: "boolean" },
      "refresh-scene": { type: "string" },
      "render-only": { type: "string" },
    },
  });
  const renderOnly = values["render-only"];
  const refresh = values["refresh-scene"];
  const preview = Boolean(values["preview-voice"]);
  const checkModel = Boolean(values["check-model"]);
  if (
    checkModel &&
    (batch ||
      positionals.length ||
      !values.voice?.trim() ||
      Object.keys(values).some((k) => !["check-model", "voice"].includes(k)))
  ) {
    throw new Error(
      "Use generate -- --check-model --voice <IndexTTS voice> alone.",
    );
  }
  if (renderOnly !== undefined) {
    if (
      batch ||
      positionals.length ||
      !/^[a-z0-9-]+$/.test(renderOnly) ||
      Object.keys(values).some(
        (k) => !["render-only", "dry-run", "align-speech"].includes(k),
      )
    ) {
      throw new Error(
        "Use --render-only <run-id> alone, optionally with --dry-run or --align-speech.",
      );
    }
  }
  if (values.resume && (preview || refresh !== undefined)) {
    throw new Error(
      "--resume cannot be combined with --refresh-scene or --preview-voice.",
    );
  }
  if (preview && refresh !== undefined && !["intro", "all"].includes(refresh)) {
    throw new Error("--preview-voice only synthesizes intro.");
  }
  if (
    positionals.length + Number(values.topic !== undefined) >
    (batch ? 0 : 1)
  ) {
    throw new Error(
      batch ? "Use --file for batch mode." : "Provide one topic only.",
    );
  }
  if (!batch && (values.file !== undefined || values.range !== undefined)) {
    throw new Error("Use generate:batch with --file or --range.");
  }
  const { hook, ...options } = values;
  if (hook && (batch || !(positionals[0] ?? values.topic))) {
    throw new Error("--hook requires a single explicit word.");
  }
  const topics =
    renderOnly || checkModel
      ? []
      : batch
        ? selectWords(
            readFileSync(values.file ?? "data/words.txt", "utf8"),
            values.range,
          )
        : [positionals[0] ?? values.topic];
  const requests = topics.flatMap((topic) => {
    const defaults = batch
      ? { style: "vocabulary-cinematic", audience: "English learners" }
      : topic === undefined
        ? JSON.parse(readFileSync(PATHS.input, "utf8"))
        : {};
    const base = validateInput({
      ...defaults,
      ...options,
      topic: topic ?? defaults.topic,
      duration:
        values.duration !== undefined
          ? Number(values.duration)
          : values.lesson && values.lesson !== defaults.lesson
            ? undefined
            : defaults.duration,
      speed: values.speed === undefined ? defaults.speed : Number(values.speed),
    });
    if (!hook) return [base];
    return [...new Set(hook.map((text) => text.trim()))].map((text) =>
      validateInput({ ...base, hook: text }),
    );
  });
  return {
    requests,
    modelVoice: checkModel ? values.voice?.trim() : undefined,
    dryRun: Boolean(values["dry-run"]),
    alignSpeech: Boolean(values["align-speech"]),
    resume: Boolean(values.resume),
    refresh,
    preview,
    renderOnly,
  };
}

export type Command = ReturnType<typeof parseCommand>;
export const parseCliArgs = (argv: string[]): VideoRequest =>
  parseCommand(argv).requests[0];

export const validateInput = (raw: unknown): VideoRequest => {
  const parsed = videoRequestSchema.safeParse(raw);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => {
        const path = issue.path.length > 0 ? issue.path.join(".") : "input";
        return `${path}: ${issue.message}`;
      })
      .join("; ");
    throw new Error(`Invalid input: ${details}`);
  }

  const { hook, topic } = parsed.data;
  if (hook) {
    if (!new RegExp(`\\b${topic}\\b`, "i").test(hook))
      throw new Error(`--hook must include "${topic}".`);
    const issues = findHookIssues(hook);
    if (issues.length) throw new Error(`Invalid hook: ${issues.join(" ")}`);
  }
  return parsed.data;
};

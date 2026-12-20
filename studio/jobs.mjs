import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { createInterface } from "node:readline";
import { z } from "zod";
import { PIPELINE_STAGES } from "../src/pipeline/pipelineState.ts";
import { templateSchema } from "../src/models/input.ts";
import { lessonSchema } from "../src/models/storyboard.ts";
import { illustrationSlotsFor } from "../src/agents/illustrationAgent.ts";
import { blockedWords } from "./publish.mjs";
import {
  catalog, localConfig, localPath, moviePattern, StudioError, voices, wordPattern,
} from "./assets.mjs";

const schema = z.object({
  words: z.array(z.string().trim().toLowerCase().max(60).regex(wordPattern)).min(1).max(100),
  language: z.enum(["en", "zh"]),
  voice: z.string().min(1).max(80),
  speed: z.number().min(0.5).max(2),
  lesson: lessonSchema,
  template: templateSchema,
  quiz: z.boolean().default(false),
  resume: z.boolean().default(false),
  alignSpeech: z.boolean().default(false),
}).strict();

function validate(root, settings) {
  const config = localConfig(root);
  if (!voices(config.tts).has(settings.voice))
    throw new StudioError(400, "必须选择可用的本地 IndexTTS 音色");
  const available = new Set(catalog(root)[settings.language]);
  if (settings.words.some((word) => !available.has(word)))
    throw new StudioError(400, "部分单词没有对应语言的本地词条，请先补齐词库");
  const slots = illustrationSlotsFor(settings.template);
  for (const word of settings.words) {
    for (const slot of slots)
      localPath(root, "public", "illustrations", word, `${slot}.png`);
  }
  for (const dir of [
    "data/.generate.lock", "data/cache/scripts", "data/cache/illustrations",
    "data/cache/index-tts", "data/completed", "data/runs", "public/runs", "output/final",
  ]) localPath(root, ...dir.split("/"));
  return config;
}

async function checkPublication(root, words) {
  let reserved;
  try {
    reserved = await blockedWords(root);
  } catch {
    throw new StudioError(503, "无法核对发布记录，已暂停本批制作。请检查发布数据后重试。");
  }
  const conflicts = words.filter((word) => reserved.has(word));
  if (conflicts.length)
    throw new StudioError(409, `以下词已有发布记录、草稿或历史文件：${conflicts.join("、")}。请先在「发布与数据」核对。`);
}

function batchArgs(settings, file) {
  return [
    "--experimental-strip-types", "--experimental-default-type=module",
    "src/pipeline/generateBatch.ts", "--file", file,
    "--lesson", settings.lesson, "--template", settings.template,
    "--voice", settings.voice, "--speed", String(settings.speed), "--language", settings.language,
    ...(settings.quiz ? ["--quiz"] : []),
    ...(settings.alignSpeech ? ["--align-speech"] : []),
    ...(settings.resume ? ["--resume"] : []),
  ];
}

// Only translate known events. CLI diagnostics, paths and child logs must
// never reach the browser or a persistent job record.
function observe(job, text, now) {
  const stage = /^\[([a-z-]+)-[0-9a-f-]{36}\] (failed during )?([a-z-]+)$/.exec(text);
  if (stage && PIPELINE_STAGES.includes(stage[3])) {
    const item = job.items.find((i) => i.word === stage[1]);
    if (item && (!item.result || stage[2])) {
      item.stage = stage[3];
      if (stage[2]) item.result = "failed";
      item.started ??= now;
    }
    return;
  }
  const error = /^\[([a-z-]+)\] /.exec(text);
  if (error) {
    const item = job.items.find((i) => i.word === error[1]);
    if (item && !item.result) item.result = "failed";
    return;
  }
  const done = /^(Done|Already complete): output\/final\/(.+)$/.exec(text);
  if (!done || !moviePattern.test(done[2])) return;
  const item = job.items.filter((i) => !i.result && done[2].startsWith(`${i.word}-`))
    .sort((a, b) => b.word.length - a.word.length)[0];
  if (!item) return;
  item.file = done[2];
  item.result = done[1] === "Done" ? "completed" : "skipped";
  if (item.result === "completed" && item.started !== undefined)
    item.elapsed = now - item.started;
}

function runBatch(root, job) {
  const { env } = validate(root, job.settings);
  const file = localPath(root, "data", "studio", "batches", `${job.id}.txt`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, job.settings.words.join("\n"), { flag: "wx", mode: 0o600 });
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, batchArgs(job.settings, file), {
      cwd: root, env: { ...env, STUDIO_OFFLINE: "1" }, shell: false,
      stdio: ["ignore", "pipe", "pipe"],
    });
    for (const stream of [child.stdout, child.stderr]) {
      createInterface({ input: stream }).on("line", (line) => observe(job, line, Date.now()));
    }
    child.once("error", reject);
    child.once("close", (code) => resolve(code === 0));
  }).finally(() => unlinkSync(file));
}

export function createQueue(root) {
  const jobs = [];
  let busy = false;

  async function drain() {
    if (busy) return;
    busy = true;
    try {
      while (true) {
        const job = jobs.find((candidate) => candidate.state === "queued");
        if (!job) break;
        job.state = "running";
        job.started = Date.now();
        let ok = false;
        try {
          // A draft or a confirmed publication may have appeared while waiting.
          await checkPublication(root, job.settings.words);
          ok = await runBatch(root, job);
        } catch (error) {
          if (error instanceof StudioError) job.message = error.message;
        }
        for (const item of job.items) item.result ??= "failed";
        job.state = ok && !job.items.some((i) => i.result === "failed") ? "completed" : "failed";
        job.ended = Date.now();
      }
    } finally {
      busy = false;
    }
  }

  function snapshot(job) {
    const done = job.items.filter((item) => item.result).length;
    const active = job.items.find((item) => !item.result && item.stage);
    const samples = jobs.filter((j) =>
      j.settings.lesson === job.settings.lesson && j.settings.language === job.settings.language &&
      j.settings.template === job.settings.template && j.settings.alignSpeech === job.settings.alignSpeech
    ).flatMap((j) => j.items.map((i) => i.elapsed).filter(Boolean)).slice(-10);
    let etaMs = null;
    if (job.state === "running" && samples.length) {
      const average = samples.reduce((sum, n) => sum + n, 0) / samples.length;
      const elapsed = active ? Date.now() - active.started : 0;
      etaMs = Math.round(average * (job.items.length - done) - Math.min(average, elapsed));
      if (etaMs <= 0 && done !== job.items.length) etaMs = null;
    }
    return { ...job, done, etaMs };
  }

  return {
    list: () => jobs.map(snapshot).reverse(),
    async add(input) {
      const parsed = schema.safeParse(input);
      if (!parsed.success) throw new StudioError(400, "任务参数无效，每批需 1～100 个本地单词");
      const settings = parsed.data;
      settings.words = [...new Set(settings.words)];
      validate(root, settings);
      await checkPublication(root, settings.words);
      // Check and reserve in one synchronous turn, even for concurrent POSTs.
      const pending = new Set(jobs.filter((j) => ["queued", "running"].includes(j.state))
        .flatMap((j) => j.settings.words));
      const duplicates = settings.words.filter((word) => pending.has(word));
      if (duplicates.length)
        throw new StudioError(409, `以下词已在制作队列中：${duplicates.join("、")}`);
      if (jobs.filter((j) => j.state === "queued").length >= 10)
        throw new StudioError(409, "待运行批次已满");
      if (jobs.length >= 50) {
        const index = jobs.findIndex((j) => j.ended);
        if (index >= 0) jobs.splice(index, 1);
      }
      const job = {
        id: randomUUID(), state: "queued", created: Date.now(),
        items: settings.words.map((word) => ({ word })), settings,
      };
      jobs.push(job);
      void drain();
      return snapshot(job);
    },
    cancel(id) {
      const job = jobs.find((j) => j.id === id);
      if (job?.state !== "queued") throw new StudioError(409, "只能撤销尚未运行的批次");
      job.state = "cancelled";
      job.ended = Date.now();
      return snapshot(job);
    },
  };
}

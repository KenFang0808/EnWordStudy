// Exercise the real queue, with either a cold word list or warm hook variants.
import { execFileSync, spawn } from "node:child_process";
import { cpSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import {
  acquireGenerateLock,
  releaseGenerateLock,
} from "../src/utils/generateLock.ts";
import { benchmarkWorkspace } from "./benchmark-workspace.mjs";
import { selectWords } from "../src/pipeline/validateInput.ts";

const [, , seed, file, preset, factor] = process.argv;
const automatic = seed === "--cold-auto";
const cold = seed === "--cold" || automatic;
if (!seed || !file || process.argv.length !== (cold ? 6 : 4))
  throw new Error(
    "Usage: npm run benchmark:batch -- <benchmark:lesson directory> <hooks.txt> | --cold|--cold-auto <words.txt> <voice> <speed>",
  );
const read = (path) => JSON.parse(readFileSync(path, "utf8"));
const lines = readFileSync(file, "utf8");
const jobs = cold
  ? selectWords(lines)
  : [
      ...new Set(
        lines
          .split(/\r?\n/)
          .map((h) => h.trim())
          .filter(Boolean),
      ),
    ];
if (jobs.length < 2) throw new Error("Need at least two distinct jobs.");

function sample(pid) {
  const rows = execFileSync("ps", ["-axo", "pid=,ppid=,rss="], {
    encoding: "utf8",
  })
    .trim()
    .split("\n")
    .map((line) => line.trim().split(/\s+/).map(Number));
  const tree = new Set([pid]);
  for (let size = 0; size !== tree.size; ) {
    size = tree.size;
    for (const [id, parent] of rows) if (tree.has(parent)) tree.add(id);
  }
  const kib = rows.reduce(
    (sum, [id, , rss]) => sum + (tree.has(id) ? rss : 0),
    0,
  );
  // Summed RSS double-counts shared pages. Record OS pressure separately.
  const pressure =
    process.platform === "darwin"
      ? Number(
          execFileSync("sysctl", ["-n", "kern.memorystatus_vm_pressure_level"]),
        )
      : undefined;
  return { treeMiB: Math.round(kib / 1024), pressure };
}

async function benchmark() {
  const { topic, voice, speed } = cold
    ? { topic: jobs[0], voice: preset, speed: factor }
    : read(
        join(
          seed,
          "data/runs",
          read(join(seed, "report.json"))[0].id,
          "input.json",
        ),
      );
  const { dir, env, template } = benchmarkWorkspace(
    topic,
    voice,
    speed,
    cold ? jobs.slice(1) : [],
  );
  if (cold) {
    writeFileSync(join(dir, "words.txt"), jobs.join("\n"));
  } else {
    const cache = "data/cache/index-tts";
    cpSync(join(seed, cache), join(dir, cache), { recursive: true });
  }
  env.INDEX_TTS_BATCH_REUSE = automatic ? "auto" : "1";
  const args = [
    "--experimental-strip-types",
    "--experimental-default-type=module",
    ...(cold
      ? ["src/pipeline/generateBatch.ts", "--file", "words.txt"]
      : ["src/pipeline/generateVideo.ts", topic]),
    "--voice",
    voice,
    "--speed",
    String(speed),
    "--language",
    "en",
    "--template",
    template,
    ...(cold
      ? []
      : ["--refresh-scene", "intro", ...jobs.flatMap((h) => ["--hook", h])]),
  ];
  execFileSync(process.execPath, [...args, "--dry-run"], { cwd: dir, env });
  const initialPressure = sample(process.pid).pressure;
  const start = performance.now();
  const child = spawn(process.execPath, args, {
    cwd: dir,
    env,
    stdio: ["ignore", "pipe", "inherit"],
  });
  const closed = new Promise((done, fail) => {
    child.once("error", fail);
    child.once("close", done);
  });
  const rows = [];
  const failures = [];
  let lastSample = start;
  let maxGapMs = 0;
  function markSample() {
    const now = performance.now();
    maxGapMs = Math.max(maxGapMs, Math.round(now - lastSample));
    lastSample = now;
  }
  let stage,
    current,
    loads = 0,
    reuses = 0,
    error;
  const timer = setInterval(() => {
    markSample();
    if (!current || error) return;
    try {
      const { treeMiB, pressure } = sample(child.pid);
      current.samples++;
      current.peakMiB = Math.max(current.peakMiB, treeMiB);
      if (stage === "render")
        current.renderPeakMiB = Math.max(current.renderPeakMiB, treeMiB);
      if (pressure !== undefined)
        current.maxPressure = Math.max(current.maxPressure ?? 0, pressure);
    } catch (err) {
      error = err;
    }
  }, 2000);
  const save = (complete = false) => {
    const elapsedMs = Math.round(performance.now() - start);
    writeFileSync(
      join(dir, "batch.json"),
      JSON.stringify(
        {
          mode: cold ? "cold-words" : "warm-hooks",
          reusePolicy: env.INDEX_TTS_BATCH_REUSE,
          template,
          voice,
          speed,
          initialPressure,
          elapsedMs,
          maxGapMs,
          loads,
          reuses,
          // Interrupted queues and long sampling gaps (e.g. sleep) are not
          // valid measurements of continuous production throughput.
          moviesPerHour:
            complete && maxGapMs <= 30000
              ? (rows.length * 3600000) / elapsedMs
              : null,
          failures,
          rows,
        },
        null,
        2,
      ),
    );
  };
  function saveInterrupted() {
    if (!current) return;
    failures.push({ ...current, stage });
    current = undefined;
    save();
  }
  try {
    for await (const line of createInterface({ input: child.stdout })) {
      const match = line.match(/^\[([a-z0-9-]+)\] ([\w-]+)$/);
      if (match) {
        if (current && match[1] !== current.id) saveInterrupted();
        stage = match[2];
        if (stage === "voice")
          current = { id: match[1], samples: 0, peakMiB: 0, renderPeakMiB: 0 };
      }
      if (line.includes("[IndexTTS] Loading model")) loads++;
      if (line.includes("[IndexTTS] Reusing loaded model")) reuses++;
      if (line.includes("[IndexTTS] Loading model") && current)
        current.loaded = true;
      const peak = line.match(/Worker peak RSS: (\d+) MiB/);
      if (peak && current) current.workerPeakMiB = Number(peak[1]);
      if (line.startsWith("IndexTTS:") && current)
        current.requests = Number(line.match(/(\d+) distinct/)?.[1]);
      if (line.startsWith("[IndexTTS]") || (stage === "voice" && match))
        console.log(line);
      if (line.startsWith("Done:") && current) {
        const status = read(join(dir, "data/runs", current.id, "status.json"));
        const input = read(join(dir, "data/runs", current.id, "input.json"));
        rows.push({
          ...current,
          topic: input.topic,
          output: status.output,
          timingsMs: status.timingsMs,
        });
        console.log(line, current);
        current = undefined;
        save();
      }
    }
    const code = await closed;
    markSample();
    saveInterrupted();
    save();
    if (error) throw error;
    if (
      code !== 0 ||
      failures.length ||
      rows.length !== jobs.length ||
      (!automatic && loads !== 1) ||
      loads + reuses !== jobs.length ||
      !rows[0]?.loaded ||
      rows.some(
        (r, i) =>
          r.requests !== (cold ? 7 : 1) ||
          !r.renderPeakMiB ||
          (cold && r.topic !== jobs[i]),
      )
    )
      throw new Error(`Incomplete batch: ${dir}`);
    save(true);
    if (maxGapMs > 30000)
      console.warn(`Sampling gap of ${maxGapMs} ms; throughput withheld.`);
  } finally {
    clearInterval(timer);
  }
}

acquireGenerateLock();
try {
  await benchmark();
} finally {
  releaseGenerateLock();
}

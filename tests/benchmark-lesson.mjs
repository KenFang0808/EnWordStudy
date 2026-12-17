// Opt-in integration benchmark. Never delete or warm the operator's real cache.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { benchmarkWorkspace } from "./benchmark-workspace.mjs";
import {
  acquireGenerateLock,
  releaseGenerateLock,
} from "../src/utils/generateLock.ts";

const [, , topic, voice, speed] = process.argv;
if (!topic || !voice || !speed)
  throw new Error("Usage: npm run benchmark:lesson -- <word> <voice> <speed>");
const read = (path) => JSON.parse(readFileSync(path, "utf8"));

async function benchmark() {
  const { dir, env, template } = benchmarkWorkspace(topic, voice, speed);
  const report = [];
  let baseline;
  for (const [mode, expected] of [
    ["cold", 7],
    ["cached", 0],
    ["refresh-intro", 1],
  ]) {
    const start = performance.now();
    const child = spawn(
      process.execPath,
      [
        "--experimental-strip-types",
        "--experimental-default-type=module",
        "src/pipeline/generateVideo.ts",
        topic,
        "--language",
        "en",
        "--voice",
        voice,
        "--speed",
        speed,
        "--template",
        template,
        ...(mode === "refresh-intro" ? ["--refresh-scene", "intro"] : []),
      ],
      { cwd: dir, env, stdio: ["ignore", "pipe", "inherit"] },
    );
    let id, requests, peakMiB;
    const closed = new Promise((done, fail) => {
      child.once("error", fail);
      child.once("close", done);
    });
    for await (const line of createInterface({ input: child.stdout })) {
      if (
        line.startsWith("[") ||
        line.startsWith("IndexTTS:") ||
        line.startsWith("Done:")
      )
        console.log(mode, line);
      id ??= line.match(/^\[([a-z0-9-]+)\] voice$/)?.[1];
      const count = line.match(/^IndexTTS: \d+ scenes, (\d+) distinct/);
      if (count) requests = Number(count[1]);
      const peak = line.match(/Worker peak RSS: (\d+) MiB/);
      if (peak) peakMiB = Number(peak[1]);
    }
    if ((await closed) !== 0 || !id)
      throw new Error(`Failed during ${mode}: ${dir}`);
    const elapsedMs = Math.round(performance.now() - start);
    const run = join(dir, "data/runs", id);
    const status = read(join(run, "status.json"));
    if (status.result !== "completed" || requests !== expected)
      throw new Error(`Unexpected ${mode} synthesis count or result`);
    const audio = read(join(run, "storyboard.json")).scenes.map(
      ({ voiceoverFile }) =>
        createHash("sha256")
          .update(readFileSync(join(dir, "public", voiceoverFile)))
          .digest("hex"),
    );
    baseline ??= audio;
    if (
      audio.some(
        (hash, i) =>
          !(mode === "refresh-intro" && i === 0) && hash !== baseline[i],
      )
    )
      throw new Error("Unexpected change in a reused audio track");
    const row = {
      mode,
      id,
      template,
      requests,
      elapsedMs,
      peakMiB,
      timingsMs: status.timingsMs,
      output: status.output,
    };
    console.log(row);
    report.push(row);
    writeFileSync(join(dir, "report.json"), JSON.stringify(report, null, 2));
  }
}
acquireGenerateLock();
try {
  await benchmark();
} finally {
  releaseGenerateLock();
}

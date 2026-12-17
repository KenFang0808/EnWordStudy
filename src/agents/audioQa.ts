import { execFileSync } from "node:child_process";
import { join } from "node:path";
import type { Storyboard } from "../models/storyboard.ts";
import { illustrationStarts } from "../utils/illustrationTiming.ts";
import { countSpokenUnits } from "../utils/text.ts";
import { writeJson } from "../utils/writeJson.ts";

export const sampleRate = 44100;
const windowSize = sampleRate / 50; // 20 ms
const dbfs = (level: number) => 20 * Math.log10(Math.max(1, level) / 32768);
const rounded = (n: number) => Math.round(n * 100) / 100;

// Speech activity is measured from the narration track, before background
// music and transitions. None of these measurements scores pronunciation.
export function measureSpeech(pcm: Buffer, narration: string) {
  const samples = pcm.length / 2;
  if (!Number.isInteger(samples) || !samples)
    throw new Error("Empty or incomplete PCM audio.");
  let peak = 0;
  let energy = 0;
  let quiet = 0;
  const pauses: { middle: number; duration: number }[] = [];
  let longestSilence = 0;
  let saturated = 0;
  let longestSaturation = 0;
  for (let i = 0; i < samples; i += windowSize) {
    let sum = 0;
    const size = Math.min(windowSize, samples - i);
    for (let j = i; j < i + size; j++) {
      const value = Math.abs(pcm.readInt16LE(j * 2));
      peak = Math.max(peak, value);
      sum += value * value;
      saturated = value >= 32767 ? saturated + 1 : 0;
      longestSaturation = Math.max(longestSaturation, saturated);
    }
    energy += sum;
    const isQuiet = dbfs(Math.sqrt(sum / size)) < -45;
    if (!isQuiet && quiet >= 0.2 * sampleRate && quiet < i) {
      pauses.push({
        middle: rounded((i - quiet / 2) / sampleRate),
        duration: rounded(quiet / sampleRate),
      });
    }
    quiet = isQuiet ? quiet + size : 0;
    longestSilence = Math.max(longestSilence, quiet);
  }

  const seconds = samples / sampleRate;
  const units = countSpokenUnits(narration);
  const pace = (units * 60) / seconds;
  const peakDb = dbfs(peak);
  const rmsDb = dbfs(Math.sqrt(energy / samples));
  const warnings: string[] = [];
  if (rmsDb < -35) warnings.push("low-volume");
  if (longestSilence >= 1.5 * sampleRate) warnings.push("long-silence");
  if (longestSaturation >= 3) warnings.push("possible-clipping");
  if (units >= 6 && (pace < 55 || pace > 300)) warnings.push("unusual-pace");
  return {
    seconds: rounded(seconds),
    peakDbfs: rounded(peakDb),
    rmsDbfs: rounded(rmsDb),
    longestSilenceSeconds: rounded(longestSilence / sampleRate),
    pauses,
    unitsPerMinute: rounded(pace),
    warnings,
    silent: peakDb <= -60,
  };
}

export function decodeMono(file: string) {
  return execFileSync(
    "ffmpeg",
    [
      "-nostdin",
      "-v",
      "error",
      "-xerror",
      "-i",
      file,
      "-map",
      "0:a:0",
      "-ac",
      "1",
      "-ar",
      String(sampleRate),
      "-f",
      "s16le",
      "pipe:1",
    ],
    { maxBuffer: 16 * 1024 * 1024 },
  );
}

export function checkNarrations(board: Storyboard, runDir: string) {
  const results = board.scenes.map(({ id, narration, voiceoverFile }) => {
    if (!voiceoverFile) throw new Error(`Missing narration for ${id}`);
    const pcm = decodeMono(join("public", voiceoverFile));
    const report = measureSpeech(pcm, narration);
    if (report.warnings.length) {
      console.warn(
        `[Audio QA] ${id}: ${report.warnings.join(", ")}. Review public/${voiceoverFile}`,
      );
    }
    return { id, voiceoverFile, ...report };
  });
  writeJson(join(runDir, "audio-qa.json"), results);
  const silent = results.filter((item) => item.silent);
  if (silent.length) {
    throw new Error(
      `Silent narration: ${silent.map((item) => item.id).join(", ")}. Regenerate the affected audio.`,
    );
  }
  return results;
}

export function alignIllustrations(
  board: Storyboard,
  reports: ReturnType<typeof checkNarrations>,
) {
  for (const scene of board.scenes) {
    if (
      !scene.visual.images?.length ||
      !["examples", "usage"].includes(scene.id)
    )
      continue;
    const report = reports.find((item) => item.id === scene.id);
    scene.visual.itemStarts = illustrationStarts(scene, report?.pauses);
  }
}

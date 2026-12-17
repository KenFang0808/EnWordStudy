import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { z } from "zod";
import {
  spokenWordSchema,
  type SpokenWord,
  type Storyboard,
} from "../models/storyboard.ts";
import { alignCards, checkWords } from "../utils/spokenWords.ts";
import { getSceneStartSeconds } from "../utils/duration.ts";
import { isChineseLanguage } from "../utils/text.ts";
import { writeJson } from "../utils/writeJson.ts";
import { generateCaptions } from "./captionAgent.ts";

type Line = { id: string; text: string };
const reports = z.record(
  z.string(),
  z.object({
    words: z.array(spokenWordSchema),
    targets: z.array(z.object({ word: z.string(), result: z.string() })),
  }),
);

function runAligner(
  lines: (Line & { file?: string; offset?: number; seconds?: number })[],
  language: string,
) {
  const script = isChineseLanguage(language)
    ? "scripts/bilingual_alignment.py"
    : "scripts/review_voice.py";
  return JSON.parse(
    execFileSync("python3", ["-B", script, "--pipe"], {
      input: JSON.stringify(lines),
      encoding: "utf8",
      maxBuffer: 8 * 1024 * 1024,
    }),
  ) as unknown;
}

export function checkAlignment(lines: Line[], language: string) {
  runAligner(
    lines.map(({ id, text }) => ({ id, text })),
    language,
  );
}

// New runs use clean narration. A legacy bilingual MP4 needs the verified
// scene boundaries from its manifest; never use its mix to judge pronunciation.
export function alignSpeech(
  board: Storyboard,
  lines: Line[],
  runDir: string,
  source?: string,
) {
  const starts = getSceneStartSeconds(board);
  const input = board.scenes.map(
    ({ id, voiceoverFile, narration, audioDurationSeconds }, i) => {
      if (source) {
        if (!isChineseLanguage(board.language) || !audioDurationSeconds)
          throw new Error(
            "Mixed-audio alignment requires a timed bilingual source.",
          );
        return {
          id,
          text: narration,
          file: source,
          offset: starts[i],
          seconds: audioDurationSeconds,
        };
      }
      const line = lines.find((line) => line.id === id);
      if (!line || !voiceoverFile) throw new Error(`Missing speech for ${id}`);
      return { id, text: line.text, file: join("public", voiceoverFile) };
    },
  );
  const raw = runAligner(input, board.language);
  const report = reports.parse(raw);
  const alignment: Record<string, SpokenWord[]> = {};
  for (const scene of board.scenes) {
    const { words, targets } = report[scene.id];
    checkWords(scene, words);
    alignment[scene.id] = words;
    alignCards(scene, words);
    for (const { word, result } of targets)
      if (result === "review-alternative" || result === "inconclusive")
        console.warn(`[Speech] ${scene.id}: listen to ${word} (${result}).`);
  }
  writeJson(join(runDir, "alignment.json"), raw);
  return generateCaptions(board, alignment);
}

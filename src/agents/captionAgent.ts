import type {
  CaptionCue,
  SpokenWord,
  Storyboard,
} from "../models/storyboard.ts";
import {
  getSceneStartSeconds,
  getStoryboardDurationInSeconds,
} from "../utils/duration.ts";
import {
  hasCjkCharacters,
  splitClauses,
  splitSentences,
} from "../utils/text.ts";
import { wordPattern } from "../utils/spokenWords.ts";
import { countWords } from "../utils/words.ts";

const MAX_WORDS_PER_CUE = 16;

const normalizeText = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, " ")
    .trim();

const splitByUnitBudget = (sentence: string): string[] => {
  const words = sentence.split(/\s+/).filter(Boolean);
  // Chinese runs contain no spaces, so fall back to slicing characters.
  if (words.length === 1) {
    const characters = [...sentence];
    const perChunk = Math.max(
      1,
      Math.ceil(
        characters.length / Math.ceil(countWords(sentence) / MAX_WORDS_PER_CUE),
      ),
    );
    const chunks: string[] = [];
    for (let index = 0; index < characters.length; index += perChunk) {
      chunks.push(characters.slice(index, index + perChunk).join(""));
    }

    return chunks;
  }

  const chunks: string[] = [];
  let current: string[] = [];
  for (const word of words) {
    current.push(word);
    if (countWords(current.join(" ")) >= MAX_WORDS_PER_CUE) {
      chunks.push(current.join(" "));
      current = [];
    }
  }
  if (current.length > 0) {
    chunks.push(current.join(" "));
  }

  return chunks;
};

const chunkNarration = (text: string): string[] => {
  const sentences = splitSentences(text);
  const chunks: string[] = [];

  for (const sentence of sentences) {
    if (countWords(sentence) <= MAX_WORDS_PER_CUE) {
      chunks.push(sentence);
      continue;
    }

    const clauses = splitClauses(sentence);
    if (
      clauses.length > 1 &&
      clauses.every((clause) => countWords(clause) <= MAX_WORDS_PER_CUE)
    ) {
      chunks.push(...clauses);
      continue;
    }

    chunks.push(...splitByUnitBudget(sentence));
  }

  return chunks.length > 0 ? chunks : [text];
};

// Keep the raw character anchors in alignment.json, but group them into
// readable Chinese words before choosing line breaks and highlight spans.
function displayUnits(text: string, anchors: SpokenWord[]) {
  const units: (SpokenWord & { index: number })[] = [];
  const boundaries = hasCjkCharacters(text)
    ? new Set(
        Array.from(
          new Intl.Segmenter("zh", { granularity: "word" }).segment(text),
          (s) => s.index,
        ),
      )
    : undefined;
  for (const [i, token] of [...text.matchAll(wordPattern)].entries()) {
    const word = anchors[i];
    const previous = units[units.length - 1];
    const index = token.index!;
    if (
      previous &&
      boundaries &&
      !boundaries.has(index) &&
      hasCjkCharacters(word.word) &&
      hasCjkCharacters(previous.word) &&
      previous.index + previous.word.length === index &&
      word.startMs - previous.endMs < 300
    ) {
      previous.endMs = word.endMs;
      previous.word += word.word;
    } else {
      units.push({ ...word, index });
    }
  }
  return units;
}

function timedCaptions(
  text: string,
  anchors: SpokenWord[],
  offset: number,
  limit: number,
) {
  const words = displayUnits(text, anchors);
  const bilingual = hasCjkCharacters(text);
  const cues: CaptionCue[] = [];
  let first = 0;
  let charStart = 0;
  for (let i = 0; i < words.length; i++) {
    const next = words[i + 1]?.index ?? text.length;
    const gap = (words[i + 1]?.startMs ?? Infinity) - words[i].endMs;
    const length = i - first + 1;
    const punctuation = text.slice(words[i].index, next);
    // Avoid orphaned final words and split long clauses before conjunctions
    // rather than cutting a phrase such as "drawing back" in half.
    const nextEndsSentence = /[.!?。！？，；：、]/.test(
      text.slice(next, words[i + 2]?.index ?? text.length),
    );
    const phraseBreak =
      (length >= 4 && /[,;:，；：、]/.test(punctuation)) ||
      (length >= 6 && /^(and|or|but|while|because)$/.test(words[i + 1]?.word));
    if (
      i + 1 < words.length &&
      !/[.!?。！？]/.test(punctuation) &&
      gap < 350 &&
      (words.length - i === 2 ||
        nextEndsSentence ||
        (length < (bilingual ? 11 : 9) && !phraseBreak))
    )
      continue;
    // Keep the opening quote with the word it introduces, not the previous cue.
    const charEnd = next - (punctuation.match(/\s(["“‘(]+)$/)?.[1].length ?? 0);
    const chunk = words
      .slice(first, i + 1)
      .map((w) => ({
        word: w.word,
        startMs: w.startMs + offset,
        endMs: Math.min(w.endMs + offset, limit),
      }))
      .filter((w) => w.endMs > w.startMs);
    if (chunk.length) {
      const end = chunk[chunk.length - 1].endMs;
      cues.push({
        text: text.slice(charStart, charEnd).trim(),
        startMs: chunk[0].startMs,
        endMs: Math.min(
          limit,
          end + 160,
          offset + (words[i + 1]?.startMs ?? Infinity),
        ),
        words: chunk,
      });
    }
    first = i + 1;
    charStart = charEnd;
  }
  return cues;
}

export const generateCaptions = (
  storyboard: Storyboard,
  alignment: Record<string, SpokenWord[]> = {},
): Storyboard => {
  const starts = getSceneStartSeconds(storyboard);
  const duration = getStoryboardDurationInSeconds(storyboard);
  const captions: CaptionCue[] = [];

  storyboard.scenes.forEach((scene, index) => {
    if (
      scene.practice ||
      scene.id === "examples" ||
      scene.type === "outro" ||
      normalizeText(scene.onScreenText.title) === normalizeText(scene.narration)
    ) {
      return;
    }

    const sceneStartMs = Math.round(starts[index] * 1000);
    const sceneEndMs = Math.round((starts[index + 1] ?? duration) * 1000);
    if (alignment[scene.id]) {
      captions.push(
        ...timedCaptions(
          scene.narration,
          alignment[scene.id],
          sceneStartMs,
          sceneEndMs,
        ),
      );
      return;
    }
    const chunks = chunkNarration(scene.narration);
    const usableMs = Math.min(
      sceneEndMs - sceneStartMs,
      Math.max(
        800,
        Math.round(
          (scene.audioDurationSeconds ?? scene.durationInSeconds * 0.9) * 1000,
        ),
      ),
    );
    const totalWords = chunks.reduce(
      (sum, chunk) => sum + countWords(chunk),
      0,
    );
    let elapsedMs = 0;

    chunks.forEach((text, chunkIndex) => {
      const startMs = sceneStartMs + elapsedMs;
      const isLast = chunkIndex === chunks.length - 1;
      const durationMs = isLast
        ? usableMs - elapsedMs
        : Math.round((countWords(text) / Math.max(1, totalWords)) * usableMs);
      elapsedMs += durationMs;
      const endMs = sceneStartMs + elapsedMs;
      captions.push({ text, startMs, endMs });
    });
  });

  return {
    ...storyboard,
    captions,
  };
};

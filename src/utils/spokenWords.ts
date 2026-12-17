import type { Scene, SpokenWord } from "../models/storyboard";

// Both aligners return one unit per English word or Chinese character.
export const wordPattern =
  /[a-z]+(?:['’][a-z]+)*|[\u3400-\u9fff\uf900-\ufaff]/gi;
export const wordKeys = (text: string) =>
  text.toLowerCase().replace(/’/g, "'").match(wordPattern) ?? [];

export function checkWords(scene: Scene, words: SpokenWord[]) {
  const keys = wordKeys(scene.narration);
  const end = Math.round(
    (scene.audioDurationSeconds ?? scene.durationInSeconds) * 1000,
  );
  if (
    !words.length ||
    words.length !== keys.length ||
    words.some(
      (w, i) =>
        w.word !== keys[i] ||
        w.startMs < (words[i - 1]?.endMs ?? 0) ||
        w.endMs <= w.startMs ||
        w.endMs > end + 30,
    )
  ) {
    throw new Error(`Invalid word alignment for ${scene.id}`);
  }
}

// Quoted examples can have spoken context ("On campus, ...") that isn't
// printed on the card. Never shift a word onto the wrong sentence.
export function alignCards(scene: Scene, words: SpokenWord[]) {
  const { items } = scene.visual;
  const answer = scene.practice?.phase === "answer";
  if (!items?.length || (!answer && !["examples", "usage"].includes(scene.id)))
    return;
  let cursor = 0;
  const matches: SpokenWord[][] = [];
  const starts = [0];
  for (const item of items) {
    const keys = wordKeys(item.title);
    const index = words.findIndex(
      (_, i) =>
        i >= cursor && keys.every((key, j) => words[i + j]?.word === key),
    );
    // Some usage cards are paraphrases. Keep the existing pause-based timing.
    if (!keys.length || index < 0) return;
    if (cursor) {
      starts.push(
        scene.id === "examples"
          ? (words[cursor - 1].endMs + words[cursor].startMs) / 2000
          : words[index].startMs / 1000,
      );
    }
    cursor = index + keys.length;
    matches.push(words.slice(index, cursor));
  }
  scene.visual.itemStarts = starts;
  if (scene.id === "examples" || answer)
    scene.visual.items = items.map((item, i) => ({
      ...item,
      words: matches[i],
    }));
}

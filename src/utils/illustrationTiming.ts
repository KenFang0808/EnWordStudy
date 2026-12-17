import type { Scene } from "../models/storyboard";
import { countSpokenUnits } from "./text.ts";

type Pause = { middle: number; duration: number };

// Estimate phrase boundaries, then snap to nearby pauses. TTS does not
// expose word timestamps, so never let a missing pause skip an item.
export function illustrationStarts(scene: Scene, pauses: Pause[] = []) {
  const items = scene.visual.items?.slice(0, 3) ?? [];
  const duration = Math.min(
    scene.audioDurationSeconds || scene.durationInSeconds,
    scene.durationInSeconds,
  );
  const weights = items.map(({ title }) =>
    Math.max(1, countSpokenUnits(title)),
  );
  const total = weights.reduce((sum, value) => sum + value, 0);
  const text = scene.narration.toLowerCase();
  const units = countSpokenUnits(text);
  const starts = [0];
  for (let i = 1; i < items.length; i++) {
    let estimate =
      (duration * weights.slice(0, i).reduce((a, b) => a + b, 0)) / total;
    if (scene.id === "usage" && units) {
      const title = items[i].title.toLowerCase();
      const offset = text.indexOf(title);
      if (offset >= 0)
        estimate = (duration * countSpokenUnits(text.slice(0, offset))) / units;
    }
    const low = starts[i - 1] + duration * 0.1;
    const high = duration * (1 - (items.length - i) * 0.1);
    estimate = Math.min(high, Math.max(low, estimate));
    const nearby = pauses.filter(
      ({ middle }) =>
        middle >= low &&
        middle <= high &&
        Math.abs(middle - estimate) <= Math.min(duration * 0.1, 1.5),
    );
    const score = (pause: Pause) =>
      Math.abs(pause.middle - estimate) - Math.min(pause.duration, 0.8);
    const best = nearby.sort((a, b) => score(a) - score(b))[0];
    starts.push(best?.middle ?? estimate);
  }
  return starts;
}

export const activeIllustration = (starts: number[], seconds: number) =>
  Math.max(0, starts.filter((start) => start <= seconds).length - 1);

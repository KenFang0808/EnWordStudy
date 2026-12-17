import assert from "node:assert/strict";
import test from "node:test";
import {
  activeIllustration,
  illustrationStarts,
} from "../src/utils/illustrationTiming.ts";
import { isWordFamilyForm } from "../src/utils/wordFamily.ts";

const scene = {
  id: "examples",
  narration: "One two. Three four. Five six.",
  durationInSeconds: 16,
  audioDurationSeconds: 15,
  visual: {
    items: ["One two", "Three four", "Five six"].map((title) => ({ title })),
  },
};

test("snap examples to nearby narration pauses and hold the final illustration", () => {
  const starts = illustrationStarts(scene, [
    { middle: 1, duration: 0.5 },
    { middle: 5.3, duration: 0.6 },
    { middle: 10.35, duration: 0.5 },
  ]);
  assert.deepEqual(starts, [0, 5.3, 10.35]);
  assert.deepEqual(
    [0, 5.29, 5.3, 10.35, 15.99].map((t) => activeIllustration(starts, t)),
    [0, 0, 1, 2, 2],
  );
  assert.deepEqual(illustrationStarts(scene), [0, 5, 10]);
});

test("usage cards follow phrase locations and remain in order", () => {
  const starts = illustrationStarts({
    ...scene,
    id: "usage",
    narration: "One two three four next five six and more words",
  });
  assert.deepEqual(starts, [0, 3, 7.5]);
  assert.equal(isWordFamilyForm("ambivalent", "ambivalence"), true);
  assert.equal(isWordFamilyForm("ambiguity", "ambivalence"), false);
});

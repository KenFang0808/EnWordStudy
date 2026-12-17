import assert from "node:assert/strict";
import test from "node:test";
import { measureSpeech } from "../src/agents/audioQa.ts";

const tone = (seconds) => {
  const pcm = Buffer.alloc(44100 * 2 * seconds);
  for (let i = 0; i < pcm.length / 2; i++) {
    pcm.writeInt16LE(
      Math.round(16384 * Math.sin((2 * Math.PI * i) / 100)),
      i * 2,
    );
  }
  return pcm;
};

test("valid audio reports peak, RMS and pace without a pronunciation verdict", () => {
  const result = measureSpeech(tone(3), "One two three four five six.");
  assert.equal(result.seconds, 3);
  assert.equal(result.unitsPerMinute, 120);
  assert.equal(result.peakDbfs, -6.02);
  assert.equal(result.rmsDbfs, -9.03);
  assert.equal(result.silent, false);
  assert.deepEqual(result.warnings, []);
});

test("reject empty audio and distinguish sustained silence from a pause", () => {
  for (const size of [0, 1])
    assert.throws(() => measureSpeech(Buffer.alloc(size), "test"));
  const silence = Buffer.alloc(44100 * 2 * 2);
  assert.equal(measureSpeech(silence, "test").silent, true);
  const result = measureSpeech(
    Buffer.concat([tone(1), silence, tone(1)]),
    "test",
  );
  assert.equal(result.silent, false);
  assert.equal(result.longestSilenceSeconds, 2);
  assert.deepEqual(result.warnings, ["long-silence"]);
});

test("flag sustained full-scale peaks and extreme pace, not one isolated sample", () => {
  const pcm = tone(1);
  pcm.writeInt16LE(-32768, 0);
  assert.deepEqual(measureSpeech(pcm, "short").warnings, []);
  pcm.writeInt16LE(-32768, 2);
  pcm.writeInt16LE(-32768, 4);
  assert.deepEqual(
    measureSpeech(pcm, "This is too fast for one second").warnings,
    ["possible-clipping", "unusual-pace"],
  );
});

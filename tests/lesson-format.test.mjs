import assert from "node:assert/strict";
import test from "node:test";
import { generateCaptions } from "../src/agents/captionAgent.ts";
import { generateStoryboard } from "../src/agents/storyboardAgent.ts";
import { fitVoiceTiming, prepareSpeech } from "../src/agents/voiceAgent.ts";
import { applyVisuals } from "../src/agents/visualAgent.ts";
import { parseCommand, validateInput } from "../src/pipeline/validateInput.ts";
import { getStoryboardDurationInFrames } from "../src/utils/duration.ts";
import { countWords } from "../src/utils/words.ts";

function build(options) {
  const request = validateInput({ topic: "anomaly", ...options });
  const zh = request.language === "zh";
  const examples = [
    "We found an anomaly in the readings.",
    "The time difference was an anomaly.",
    "One anomaly led to a discovery.",
  ];
  const script = {
    topic: "anomaly",
    language: request.language,
    targetDurationSeconds: 93,
    vocabulary: {
      word: "anomaly",
      pronunciation: "/əˈnɑːməli/",
      partOfSpeech: "noun",
      definition: "an exception",
      examples,
    },
    hook:
      request.hook ??
      (zh
        ? "今天看一个例外，anomaly。"
        : "An anomaly is a break in a pattern."),
    closing: zh
      ? "想象一排蓝色里有一个红点。这就是 anomaly。"
      : "Imagine one red dot. Look for the exception.",
    sections: ["meaning", "usage", "examples", "contrast"].map((id) => ({
      id,
      heading: id,
      points: ["A", "B", "C"],
      narration:
        id === "examples"
          ? (zh ? "听例句：" : "") + examples.join(" ")
          : (zh
              ? "这里的 anomaly 指一个例外。"
              : "An anomaly breaks the pattern. ") +
            (zh
              ? "把它与其他观测结果逐一比较。"
              : "Compare each result to the rest of the group. "
            ).repeat(8),
    })),
  };
  return applyVisuals(generateStoryboard(request, script));
}

test("standard and IELTS lessons enforce separate input and recorded duration ranges", () => {
  for (const [lesson, min, target, max] of [
    ["standard", 60, 75, 90],
    ["ielts", 90, 105, 120],
  ]) {
    const parse = (...args) =>
      parseCommand(["node", "generate", "anomaly", "--lesson", lesson, ...args])
        .requests[0];
    assert.equal(parse().duration, target);
    for (const value of [min, max])
      assert.equal(parse("--duration", String(value)).duration, value);
    for (const value of [min - 1, max + 1])
      assert.throws(() => parse("--duration", String(value)));
    const board = build({ lesson, language: "en" });
    const timed = (seconds) =>
      fitVoiceTiming({
        ...board,
        scenes: [{ ...board.scenes[0], durationInSeconds: seconds }],
      });
    assert.equal(getStoryboardDurationInFrames(timed(min - 0.04)), min * 30);
    assert.equal(getStoryboardDurationInFrames(timed(max)), max * 30);
    assert.throws(() => timed(max + 1 / 30), /exceeding/);
  }
});

test("standard edits whole sentences, preserving examples and the original source", () => {
  const full = build({ lesson: "full", language: "en" });
  const standard = build({ lesson: "standard", language: "en" });
  const units = (b) => countWords(b.scenes.map((s) => s.narration).join(" "));
  assert.ok(units(standard) < units(full));
  assert.deepEqual(
    standard.scenes.map((s) => s.id),
    full.scenes.map((s) => s.id),
  );
  for (const [i, scene] of standard.scenes.entries()) {
    assert.ok(full.scenes[i].narration.startsWith(scene.narration));
    assert.match(scene.narration.trim(), /[.!?]$/);
  }
  assert.deepEqual(
    standard.scenes[3].visual.items,
    full.scenes[3].visual.items,
  );
});

test("classic-pro leads with the headword and preserves intro captions and other narration", () => {
  for (const language of ["en", "zh"]) {
    const base = build({ language, template: "classic" });
    const pro = build({ language, template: "classic-pro" });
    assert.equal(
      pro.scenes[0].narration,
      `anomaly. ${base.scenes[0].narration}`,
    );
    assert.equal(generateCaptions(pro).captions[0].text, "anomaly.");
    assert.match(
      prepareSpeech(pro, { provider: "index-tts" })[0].text,
      /^<anomaly\|/i,
    );
    assert.deepEqual(
      pro.scenes.slice(1).map((s) => s.narration),
      base.scenes.slice(1).map((s) => s.narration),
    );
  }
  const hook = "Anomaly means something that breaks the usual pattern.";
  const board = build({ language: "en", template: "classic-pro", hook });
  assert.equal(board.scenes[0].narration, hook);
});

test("English and bilingual practice compose with all visual styles and an optional final quiz", () => {
  for (const lesson of ["standard", "ielts"])
    for (const language of ["en", "zh"])
      for (const template of ["classic", "classic-pro", "illustrated"])
        for (const quiz of [false, true]) {
          const board = build({ lesson, language, template, quiz });
          const { scenes } = board;
          const speech = prepareSpeech(board, { provider: "index-tts" });
          assert.equal(
            speech.length,
            (lesson === "ielts" ? 9 : 7) + Number(quiz),
          );
          assert.ok(
            scenes.every(
              (s, i) =>
                s.onScreenText.progressLabel === `${i + 1} / ${scenes.length}`,
            ),
          );
          assert.equal(scenes.at(-2).id, quiz ? "quiz" : "memory");
          if (lesson === "ielts") {
            assert.deepEqual(
              scenes.slice(5, 7).map((s) => s.id),
              ["writing", "speaking"],
            );
            assert.match(speech[5].text, /<anomaly\|/i);
            assert.match(scenes[6].narration, /unusual year/);
          }
        }
});

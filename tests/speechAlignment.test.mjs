import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { generateCaptions } from "../src/agents/captionAgent.ts";
import { parseCommand } from "../src/pipeline/validateInput.ts";
import { alignCards, checkWords, wordKeys } from "../src/utils/spokenWords.ts";
import { captionCueSchema } from "../src/models/storyboard.ts";

const tokenize = (text) =>
  wordKeys(text).map((word, i) => ({
    word,
    startMs: i * 300,
    endMs: i * 300 + 220,
  }));
const scene = (id, narration) => ({
  id,
  narration,
  type: "content",
  durationInSeconds: 3.0,
  audioDurationSeconds: 2.7,
  transition: { type: "fade", durationInSeconds: 0.4 },
  visual: {},
  onScreenText: { title: id },
});

test("aligned captions follow recorded pauses, retain punctuation and stop before transitions", () => {
  const intro = scene("intro", "One. Two three.");
  const line = scene("definition", `Now we hear this, “It's a test.”`);
  const board = {
    fps: 30,
    scenes: [intro, line, scene("examples", "No duplicate.")],
  };
  const introWords = tokenize(intro.narration);
  introWords[1].startMs = 830;
  introWords[1].endMs = 1010;
  introWords[2].startMs = 1040;
  introWords[2].endMs = 2700;
  const { captions } = generateCaptions(board, {
    intro: introWords,
    definition: tokenize(line.narration),
  });
  assert.deepEqual(
    captions.map((c) => c.text),
    ["One.", "Two three.", "Now we hear this,", `“It's a test.”`],
  );
  assert.equal(captions[0].endMs, 380);
  assert.equal(captions[1].startMs, 830);
  assert.equal(captions[1].endMs, 2600);
  assert.equal(captions[2].words[0].startMs, 2600);
  for (const [i, cue] of captions.entries()) {
    assert.ok(cue.startMs >= (captions[i - 1]?.endMs ?? 0));
    assert.deepEqual(captionCueSchema.parse(cue), cue);
    assert.ok(
      cue.words.every((w) => w.startMs >= cue.startMs && w.endMs <= cue.endMs),
    );
  }
});

test("avoid leaving a single final word on a separate caption", () => {
  const line = scene(
    "usage",
    "The adjective ambivalent describes the person who carries that split. Essays help.",
  );
  line.durationInSeconds = 5;
  const { captions } = generateCaptions(
    { fps: 30, scenes: [line] },
    { usage: tokenize(line.narration) },
  );
  assert.deepEqual(
    captions.map((c) => c.text),
    [
      "The adjective ambivalent describes the person who carries that split.",
      "Essays help.",
    ],
  );
});

test("estimated bilingual captions also respect the following scene", () => {
  const board = {
    fps: 30,
    scenes: [
      scene("intro", "今天学习这个单词。"),
      scene("usage", "这里可以用 advocate。"),
    ],
  };
  const { captions } = generateCaptions(board);
  assert.equal(captions[0].endMs, 2600);
  assert.equal(captions[1].startMs, 2600);
  assert.equal(captions[0].words, undefined);
});

test("mixed-language captions group Chinese characters without orphaning the final phrase", () => {
  const text =
    "Courtesy 说的是让别人感到被尊重的礼貌与体贴，有时也表示免费提供。";
  const line = {
    ...scene("definition", text),
    durationInSeconds: 12,
    audioDurationSeconds: 10,
  };
  const anchors = tokenize(text);
  checkWords(line, anchors);
  const { captions } = generateCaptions(
    { fps: 30, scenes: [line] },
    { definition: anchors },
  );
  assert.equal(
    captions[0].text,
    "Courtesy 说的是让别人感到被尊重的礼貌与体贴，",
  );
  const words = captions.flatMap((c) => c.words);
  assert.equal(words[0].word, "courtesy");
  assert.equal(
    words.map((w) => w.word).join(""),
    anchors.map((w) => w.word).join(""),
  );
  assert.ok(words.some((w) => w.word === "体贴" && w.endMs - w.startMs > 300));
  assert.ok(captions.every((c) => !/^([，、。]|体贴，)/.test(c.text)));
});

test("bilingual alignment ignores TTS phone tags, keeps English words and rejects unknown tokens", () => {
  execFileSync("python3", [
    "-B",
    "-c",
    `
from scripts.bilingual_alignment import encode,words
assert words("记住 <Courtesy|K ER1 . T AH0 . S IY0>。") == ["记","住","courtesy"]
assert encode("我 go!",{"我":1,"▁g":2,"o":3}) == (["我","go"],[1,2,3],[0,1,1])
for text in ("未知", "今天 123"):
    try:
        encode(text,{})
    except ValueError:
        continue
    raise AssertionError("Expected unsupported transcript to be rejected")
`,
  ]);
});

test("mixed example cards highlight only the English example, not its introduction", () => {
  const example = scene("examples", "先看这句：Show courtesy.");
  example.visual.items = [{ title: "Show courtesy." }];
  const words = tokenize(example.narration);
  checkWords(example, words);
  alignCards(example, words);
  assert.deepEqual(example.visual.items[0].words, words.slice(4));
  assert.equal(example.visual.items[0].words[0].startMs, 1200);
});

test("repeated examples exclude context from highlights and change at the gap", () => {
  const examples = scene("examples", "One, go now. Two, go now.");
  examples.visual.items = [{ title: "Go now." }, { title: "Go now." }];
  const words = tokenize(examples.narration);
  checkWords(examples, words);
  alignCards(examples, words);
  assert.deepEqual(examples.visual.itemStarts, [0, 0.86]);
  assert.deepEqual(examples.visual.items[1].words, words.slice(4));
  const paraphrase = scene("usage", "Some other form.");
  paraphrase.visual = {
    items: [{ title: "Some" }, { title: "Another form" }],
    itemStarts: [0, 1.4],
  };
  alignCards(paraphrase, tokenize(paraphrase.narration));
  assert.deepEqual(paraphrase.visual.itemStarts, [0, 1.4]);
});

test("word alignment rejects dropped words, overlaps, and out-of-range speech", () => {
  const s = scene("usage", "It’s time.");
  const words = tokenize("it's time");
  checkWords(s, words);
  for (const change of [
    { word: "tone" },
    { startMs: 1 },
    { endMs: 3000 },
    { endMs: 300 },
  ]) {
    assert.throws(
      () => checkWords(s, [words[0], { ...words[1], ...change }]),
      /Invalid word/,
    );
  }
  assert.throws(() => checkWords(s, words.slice(1)), /Invalid word/);
});

test("time alignment is opt-in for new, preview and render-only jobs", () => {
  const parse = (...flags) => parseCommand(["node", "generate", ...flags]);
  assert.equal(parse("advocate").alignSpeech, false);
  assert.equal(
    parse("advocate", "--preview-voice", "--align-speech").alignSpeech,
    true,
  );
  assert.equal(
    parse("--render-only", "abc", "--align-speech").alignSpeech,
    true,
  );
  assert.throws(() =>
    parse("--check-model", "--voice", "Bill", "--align-speech"),
  );
});

test("voice review differentiates constrained alternatives, ambiguity and timings without the optional model", () => {
  execFileSync("python3", [
    "-B",
    "-c",
    `
from scripts import review_voice as qa
from unittest.mock import patch
assert qa.tokens("It’s <Advocate|AE1 D . V AH0 . K EY2 T>.") == [("it's", None), ("advocate", "AE1 D . V AH0 . K EY2 T")]
for bad in ("词", "version 2", "<invalid>"):
    try:
        qa.tokens(bad)
    except ValueError:
        continue
    raise AssertionError("Expected rejection")
def output(preferred, choices):
    return ([], [dict(expected="AE1 . D", candidates=choices, selected=preferred)])
for first, second, expected in [
    ("AE D", "AE D", "expected-preferred"),
    ("AE T", "AE T", "review-alternative"),
    ("AE T", "AE D", "inconclusive"),
]:
    with patch.object(qa, "align", side_effect=[output(w, ["AE D", "AE T"]) for w in (first,second)]):
        assert qa.assess(b"", "word")["targets"][0]["result"] == expected
with patch.object(qa, "align", return_value=output("AE D", ["AE D"])):
    assert qa.assess(b"", "word")["targets"][0]["result"] == "timing-only"
`,
  ]);
});

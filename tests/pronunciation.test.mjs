import assert from "node:assert/strict";
import test from "node:test";
import { annotateSpokenPronunciations as annotate } from "../src/agents/englishPronunciation.ts";
import {
  getWordFamilyPattern,
  getWordFamilySplitPattern,
  isWordFamilyForm,
} from "../src/utils/wordFamily.ts";

const verb = "AE1 D . V AH0 . K EY2 T";
const noun = "AE1 D . V AH0 . K AH0 T";
const verbCover = { partOfSpeech: "verb", pronunciation: "/ˈædvəkeɪt/" };
const nounCover = { partOfSpeech: "noun", pronunciation: "/ˈædvəkət/" };

test("the catalog usage switches to a noun inside a verb lesson", () => {
  const usage =
    'Two patterns matter: advocate something, and advocate doing something. People advocate reform, or they advocate raising the tax. The noun for the person is also advocate, with the last syllable sounding like "kit." The verb ends with the "kate" sound.';
  for (const cover of [undefined, verbCover, nounCover]) {
    const spoken = annotate(usage, "advocate", cover);
    assert.deepEqual(
      [...spoken.matchAll(/<advocate\|([^>]+)>/g)].map((match) => match[1]),
      [verb, verb, verb, verb, noun],
    );
    assert.equal(spoken.replace(/<advocate\|[^>]+>/g, "advocate"), usage);
  }
});

test("local subjects and articles override the cover for each occurrence", () => {
  for (const cover of [undefined, verbCover, nounCover]) {
    assert.equal(
      annotate(
        "Many doctors advocate earlier screening for the disease. She advocated a slower rollout instead of a sudden ban. The report advocates investing in public transport first.",
        "advocate",
        cover,
      ),
      `Many doctors <advocate|${verb}> earlier screening for the disease. She <advocated|AE1 D . V AH0 . K EY2 . T IH0 D> a slower rollout instead of a sudden ban. The report <advocates|${verb} S> investing in public transport first.`,
    );
    assert.equal(
      annotate(
        "I advocate reform as an advocate, and the advocates say she advocates change.",
        "advocate",
        cover,
      ),
      `I <advocate|${verb}> reform as an <advocate|${noun}>, and the <advocates|${noun} S> say she <advocates|${verb} S> change.`,
    );
  }
});

test("advocates for can name people or describe their action", () => {
  assert.equal(
    annotate(
      "Advocates for reform say she advocates for change.",
      "advocate",
      verbCover,
    ),
    `<Advocates|${noun} S> for reform say she <advocates|${verb} S> for change.`,
  );
});

test("quoted labels take precedence, then the cover resolves isolated forms", () => {
  assert.equal(
    annotate(
      '"Advocate" is stronger and more public than suggest.',
      "advocate",
      verbCover,
    ),
    `"<Advocate|${verb}>" is stronger and more public than suggest.`,
  );
  assert.equal(
    annotate(
      'As a verb, "advocate"; as a noun, “advocate”.',
      "advocate",
      nounCover,
    ),
    `As a verb, "<advocate|${verb}>"; as a noun, “<advocate|${noun}>”.`,
  );
  assert.equal(
    annotate("Advocate.", " ADVOCATE ", { partOfSpeech: "v." }),
    `<Advocate|${verb}>.`,
  );
  assert.equal(
    annotate("Advocates.", "advocate", { partOfSpeech: "noun" }),
    `<Advocates|${noun} S>.`,
  );
  assert.equal(
    annotate("Advocate", "advocate", { pronunciation: "/ˈædvəkeɪt/" }),
    `<Advocate|${verb}>`,
  );
  assert.equal(
    annotate("Advocate", "advocate", { pronunciation: "/ˈædvəkɪt/" }),
    `<Advocate|${noun}>`,
  );
});

test("plural and past forms use their own phones, preserving bilingual punctuation", () => {
  assert.equal(
    annotate("一个anomaly，复数是anomalies。Anomalies!", "anomaly"),
    "一个<anomaly|AH0 . N AA1 . M AH0 . L IY0>，复数是<anomalies|AH0 . N AA1 . M AH0 . L IY0 Z>。<Anomalies|AH0 . N AA1 . M AH0 . L IY0 Z>!",
  );
  assert.equal(
    annotate(
      "The delay exacerbated tensions. Exacerbates, exacerbating, exacerbation.",
      "exacerbate",
    ),
    "The delay <exacerbated|IH0 G . Z AE1 . S ER0 . B EY2 . T IH0 D> tensions. <Exacerbates|IH0 G . Z AE1 . S ER0 . B EY2 T S>, <exacerbating|IH0 G . Z AE1 . S ER0 . B EY2 . T IH0 NG>, <exacerbation|IH0 G . Z AE2 . S ER0 . B EY1 . SH AH0 N>.",
  );
  assert.equal(
    annotate("studies studied", "study"),
    "<studies|S T AH1 . D IY0 Z> <studied|S T AH1 . D IY0 D>",
  );
});

test("hand-tuned readings win only within the lesson's family", () => {
  const spoken = annotate(
    "Coherently, with coherence and profound impact.",
    "coherent",
    { pronunciation: "/wrong/" },
  );
  assert.equal(
    spoken,
    "<Coherently|K OW0 . HH IH1 . R AH0 N T . L IY0>, with <coherence|K OW0 . HH IH1 . R AH0 N S> and profound impact.",
  );
  assert.equal(annotate(spoken, "coherent"), spoken);
  assert.equal(
    annotate("compel compelling", "compelling"),
    "<compel|K AH0 M . P EH1 L> <compelling|K AH0 M . P EH1 . L IH0 NG>",
  );
});

test("ignore unrelated stems, identifiers, existing annotations and dictionary comments", () => {
  const unrelated =
    "count, coherent, profoundly, county_data, county2, <county|CUSTOM>";
  assert.equal(annotate(unrelated, "county"), unrelated);
  assert.equal(annotate("GDP.", "gdp"), "<GDP|G IY1 . D IY1 . P IY1>.");
  assert.equal(annotate("anomaly anomalies", "advocate"), "anomaly anomalies");
});

test("grammatical context selects stress even when the cover teaches the other role", () => {
  for (const hint of [nounCover, verbCover, undefined]) {
    assert.equal(
      annotate("A record I record.", "record", hint),
      "A <record|R EH1 . K ER0 D> I <record|R IH0 . K AO1 R D>.",
    );
    assert.equal(
      annotate("The permit will permit entry.", "permit", hint),
      "The <permit|P ER1 . M IH2 T> will <permit|P ER0 . M IH1 T> entry.",
    );
    assert.equal(
      annotate("We estimate the estimate.", "estimate", hint),
      "We <estimate|EH1 . S T AH0 . M EY2 T> the <estimate|EH1 . S T AH0 . M AH0 T>.",
    );
  }
});

test("curated stress and -ate pairs have distinct dictionary-backed readings", () => {
  for (const word of [
    "attribute",
    "conflict",
    "contest",
    "contrast",
    "convert",
    "decrease",
    "increase",
    "object",
    "permit",
    "project",
    "record",
    "reject",
    "subject",
    "suspect",
    "appropriate",
    "approximate",
    "articulate",
    "deliberate",
    "elaborate",
    "estimate",
    "moderate",
    "separate",
  ]) {
    const pos =
      word.endsWith("ate") && word !== "estimate" ? "adjective" : "noun";
    const spoken = annotate(
      `As a verb, "${word}". As ${pos === "noun" ? "a" : "an"} ${pos}, "${word}".`,
      word,
    );
    const variants = [...spoken.matchAll(/<\w+\|([^>]+)>/g)].map(
      (match) => match[1],
    );
    assert.equal(variants.length, 2, word);
    assert.notEqual(variants[0], variants[1], word);
    assert.equal(
      annotate(word, word, { partOfSpeech: pos }),
      `<${word}|${variants[1]}>`,
    );
    assert.equal(
      annotate(word, word, { partOfSpeech: "verb" }),
      `<${word}|${variants[0]}>`,
    );
    assert.equal(annotate(word, word), word);
  }
});

test("don't guess the reading of unsupported homographs or invent phones", () => {
  assert.equal(
    annotate("advocate", "advocate", { partOfSpeech: "noun / verb" }),
    "advocate",
  );
  assert.equal(
    annotate("I read it and read it again.", "read", verbCover),
    "I read it and read it again.",
  );
  assert.equal(
    annotate("Wind the clock in the wind.", "wind", nounCover),
    "Wind the clock in the wind.",
  );
  assert.equal(annotate("flurble", "flurble"), "flurble");
});

test("IELTS derivatives use their own phones and can shift stress", () => {
  assert.equal(
    annotate("Sustainable, sustainability.", "sustain"),
    "<Sustainable|S AH0 . S T EY1 . N AH0 . B AH0 L>, <sustainability|S AH0 . S T EY2 . N AH0 . B IH1 . L IH0 . T IY0>.",
  );
  assert.equal(
    annotate("Paradoxes, paradoxical.", "paradoxical"),
    "<Paradoxes|P EH1 . R AH0 . D AA2 K . S IH0 Z>, <paradoxical|P EH2 . R AH0 . D AA1 K . S IH0 . K AH0 L>.",
  );
  assert.equal(
    annotate("Catalytic catalysts", "catalyst", {
      pronunciation: "/ˈkætəlɪst/",
    }),
    "<Catalytic|K AE2 . T AH0 . L IH1 . T IH0 K> <catalysts|K AE1 . T AH0 . L IH0 S T S>",
  );
  assert.equal(
    annotate("Substantially", "substantial"),
    "<Substantially|S AH0 B . S T AE1 N . SH AH0 . L IY0>",
  );
});

test("a related word's cover cannot disambiguate another headword", () => {
  for (const [topic, form] of [
    ["advocacy", "advocate"],
    ["permission", "permit"],
    ["estimation", "estimate"],
    ["approximation", "approximate"],
    ["obsolescence", "obsolete"],
    ["autonomous", "autonomy"],
    ["catalytic", "catalyst"],
    ["presentation", "present"],
    ["difference", "differently"],
  ]) {
    assert.equal(isWordFamilyForm(form, topic), true);
    assert.equal(annotate(form, topic, nounCover), form);
  }
  assert.equal(
    annotate("We advocate reform.", "advocacy", nounCover),
    `We <advocate|${verb}> reform.`,
  );
  assert.equal(
    annotate("The analyses. She analyses.", "analyse"),
    "The <analyses|AH0 . N AE1 . L AH0 . S IY2 Z>. She analyses.",
  );
});

test("example checks, cloze splitting, highlighting and TTS share exact forms", () => {
  for (const [topic, form] of [
    ["autonomous", "autonomously"],
    ["assessment", "assessed"],
    ["beneficial", "beneficiaries"],
    ["comprehensive", "comprehensively"],
    ["volatility", "volatile"],
    ["efficient", "efficiencies"],
    ["courtesy", "courteous"],
    ["stringent", "stringency"],
    ["permitted", "permitting"],
    ["evident", "evidence"],
    ["persistence", "persistently"],
    ["influence", "influential"],
    ["anomalous", "anomalies"],
    ["compelling", "compelled"],
    ["fluctuation", "fluctuated"],
    ["reconciliation", "reconciled"],
    ["significance", "significantly"],
  ]) {
    const token = form.toUpperCase();
    const text = `例如${token}，${form}_id ${form}2`;
    assert.equal(isWordFamilyForm(token, topic), true, form);
    assert.equal(isWordFamilyForm(topic, form), true, topic);
    assert.ok(getWordFamilyPattern(topic).test(text), form);
    assert.deepEqual(text.split(getWordFamilySplitPattern(topic)), [
      "例如",
      token,
      `，${form}_id ${form}2`,
    ]);
    assert.ok(annotate(text, topic).startsWith(`例如<${token}|`), form);
  }
});

test("a shared prefix or similar spelling is not a derivative", () => {
  for (const [topic, unrelated] of [
    ["reaction", "reactor"],
    ["concession", "concessionaire"],
    ["attention", "attendant"],
    ["nation", "nature"],
    ["competition", "competence"],
    ["negligible", "negligent"],
    ["substantial", "substandard"],
    ["autonomous", "autonomic"],
    ["county", "count"],
    ["assessment", "asset"],
    ["coherent", "incoherent"],
  ]) {
    assert.equal(isWordFamilyForm(unrelated, topic), false, unrelated);
    assert.equal(getWordFamilyPattern(topic).test(unrelated), false);
    assert.deepEqual(unrelated.split(getWordFamilySplitPattern(topic)), [
      unrelated,
    ]);
    assert.equal(annotate(unrelated, topic), unrelated);
  }
});

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { getWordFamily } from "../utils/wordFamily.ts";

// Explicit lesson readings take precedence over dictionary variants.
const PRONUNCIATION_OVERRIDES: Record<string, string> = {
  coherent: "K OW0 . HH IH1 . R AH0 N T",
  coherently: "K OW0 . HH IH1 . R AH0 N T . L IY0",
  coherence: "K OW0 . HH IH1 . R AH0 N S",
  compelling: "K AH0 M . P EH1 . L IH0 NG",
  compel: "K AH0 M . P EH1 L",
  indispensable: "IH2 N . D IH0 . S P EH1 N . S AH0 . B AH0 L",
  indispensably: "IH2 N . D IH0 . S P EH1 N . S AH0 . B L IY0",
  profound: "P R AH0 . F AW1 N D",
  profoundly: "P R AH0 . F AW1 N D . L IY0",
  inevitable: "IH0 N . EH1 . V IH0 . T AH0 . B AH0 L",
  inevitably: "IH0 N . EH1 . V IH0 . T AH0 . B L IY0",
  intricate: "IH1 N . T R IH0 . K AH0 T",
  intricately: "IH1 N . T R IH0 . K AH0 T . L IY0",
  intricacy: "IH1 N . T R IH0 . K AH0 . S IY0",
  susceptible: "S AH0 . S EH1 P . T AH0 . B AH0 L",
  susceptibility: "S AH0 . S EH2 P . T AH0 . B IH1 . L AH0 . T IY0",
  unprecedented: "AH0 N . P R EH1 . S IH0 . D EH0 N . T IH0 D",
  unprecedentedly: "AH0 N . P R EH1 . S IH0 . D EH0 N . T IH0 D . L IY0",
};

const VOWEL_PHONE = /^(AA|AE|AH|AO|AW|AY|EH|ER|EY|IH|IY|OW|OY|UH|UW)[0-2]$/;

// Longest legal English onsets, written without separators. A consonant
// cluster between vowels stays with the following vowel only when the
// cluster is in this set.
const ONSETS = new Set([
  "P",
  "T",
  "K",
  "B",
  "D",
  "G",
  "F",
  "V",
  "S",
  "Z",
  "SH",
  "ZH",
  "TH",
  "DH",
  "HH",
  "M",
  "N",
  "L",
  "R",
  "W",
  "Y",
  "CH",
  "JH",
  "PL",
  "PR",
  "PY",
  "TR",
  "TW",
  "TY",
  "KL",
  "KR",
  "KW",
  "KY",
  "BL",
  "BR",
  "BY",
  "DR",
  "DW",
  "DY",
  "GL",
  "GR",
  "GW",
  "GY",
  "FL",
  "FR",
  "FY",
  "VY",
  "SL",
  "SM",
  "SN",
  "SW",
  "SHL",
  "SHR",
  "SHW",
  "THR",
  "THW",
  "SP",
  "ST",
  "SK",
  "SPL",
  "SPR",
  "SPY",
  "STR",
  "STY",
  "SKL",
  "SKR",
  "SKW",
  "SKY",
]);

const CMUDICT_PATH = join(process.cwd(), "src/data/cmudict.dict");

let dictionary: Map<string, string[]> | null = null;

const phoneBase = (phone: string): string => phone.replace(/[0-2]$/, "");

export const syllabifyArpabet = (phones: readonly string[]): string => {
  const vowelIndexes: number[] = [];
  phones.forEach((phone, index) => {
    if (VOWEL_PHONE.test(phone)) {
      vowelIndexes.push(index);
    }
  });
  if (vowelIndexes.length === 0) {
    return phones.join(" ");
  }

  const starts = vowelIndexes.map((vowelIndex, syllable) => {
    if (syllable === 0) {
      return 0;
    }
    const previousVowel = vowelIndexes[syllable - 1] ?? 0;
    const consonants = phones.slice(previousVowel + 1, vowelIndex);
    let onsetLength = 0;
    for (let size = consonants.length; size > 0; size -= 1) {
      const candidate = consonants
        .slice(consonants.length - size)
        .map(phoneBase)
        .join("");
      if (ONSETS.has(candidate)) {
        onsetLength = size;
        break;
      }
    }
    return vowelIndex - onsetLength;
  });

  return starts
    .map((start, syllable) => {
      const end = starts[syllable + 1] ?? phones.length;
      return phones.slice(start, end).join(" ");
    })
    .join(" . ");
};

const loadDictionary = (): Map<string, string[]> => {
  if (dictionary) {
    return dictionary;
  }

  const loaded = new Map<string, string[]>();
  if (!existsSync(CMUDICT_PATH)) {
    console.warn(
      `Voice Agent: CMU dictionary is missing at ${CMUDICT_PATH}. Only hand-tuned pronunciations will be used.`,
    );
    dictionary = loaded;
    return loaded;
  }

  for (const line of readFileSync(CMUDICT_PATH, "utf8").split("\n")) {
    // A numbered headword is another reading, not a part-of-speech tag.
    const entry = /^([a-z]+)(?:\(\d+\))?\s+([^#;]+)/i.exec(line);
    if (!entry) {
      continue;
    }
    const word = entry[1].toLowerCase();
    const phones = entry[2].trim();
    const readings = loaded.get(word);
    if (!readings) {
      loaded.set(word, [phones]);
    } else if (!readings.includes(phones)) {
      readings.push(phones);
    }
  }

  dictionary = loaded;
  return loaded;
};

type PronunciationHint = {
  partOfSpeech?: string;
  pronunciation?: string;
};

// Restrict stress shifts to verified pairs. CMU variant numbers do not
// encode grammar; many other homographs (e.g. read) depend on tense.
const stressPairs = new Set([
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
]);
const atePairs = new Set([
  "appropriate",
  "approximate",
  "articulate",
  "deliberate",
  "elaborate",
  "estimate",
  "moderate",
  "separate",
]);

function pairedReading(
  word: string,
  readings: string[],
  before: string,
  after: string,
  hint?: PronunciationHint,
) {
  const left = before.toLowerCase().replace(/[\s"'“‘]+$/, "");
  const right = after.toLowerCase().replace(/^[\s"'”’]+/, "");
  const label =
    left.match(/\b(noun|verb|adjective)(?: form)?(?: is)?[,:]?$/)?.[1] ??
    right.match(/^(?:as|is) (?:a|an) (noun|verb|adjective)\b/)?.[1];
  let verb: boolean | undefined;
  if (label) verb = label === "verb";
  else if (/\b(?:a|an|the|this|that|my|our|your|his|her|their)$/.test(left))
    verb = false;
  else if (
    /\b(?:i|you|we|they|can|could|should|would|will|must|may|might)(?: not)?$/.test(
      left,
    )
  )
    verb = true;
  else if (
    /\bto$/.test(left) &&
    /^(?:a|an|the|our|your|their|this|that)\b/.test(right)
  )
    verb = true;
  else {
    const pos = hint?.partOfSpeech?.trim().toLowerCase() ?? "";
    if (/^(?:verb|v\.?|动词)$/.test(pos)) verb = true;
    if (/^(?:noun|n\.?|名词|adjective|adj\.?|形容词)$/.test(pos)) verb = false;
  }
  if (verb === undefined) return;
  if (atePairs.has(word)) {
    const ending = verb ? / EY[02] T$/ : / (AH|IH)0 T$/;
    return readings.find((reading) => ending.test(reading));
  }
  // Prefer /rɪˈkɔrd/ to /rəˈkɔrd/ for the verb "record".
  if (word === "record" && verb)
    return readings.find((r) => r.startsWith("R IH0 K"));
  return readings.find((reading) => {
    const vowels = reading
      .split(" ")
      .filter((phone) => VOWEL_PHONE.test(phone));
    return vowels[verb ? 1 : 0]?.endsWith("1");
  });
}

// Only the known advocate contrast. Nearby grammar outranks the cover, which
// describes the introductory reading, not every mention in a lesson.
const advocateRole = (
  word: string,
  before: string,
  after: string,
  hint?: PronunciationHint,
): "noun" | "verb" | undefined => {
  const left = before.toLowerCase().replace(/[\s"'“‘]+$/, "");
  const right = after.toLowerCase().replace(/^[\s"'”’]+/, "");
  const label =
    left.match(
      /\b(noun|verb)(?: form| for the person)?(?: is| are)?(?: also)?[,:]?$/,
    ) ?? right.match(/^(?:as|is) a (noun|verb)\b/);
  if (label) {
    return label[1] === "verb" ? "verb" : "noun";
  }
  // "Advocates for reform ..." starts a noun phrase; "she advocates for
  // reform" does not. Don't treat "for" alone as a noun marker.
  if (
    word === "advocates" &&
    /(?:^|[.!?;。！？])$/.test(left) &&
    /^(?:for|who|often|can|will|should|must)\b/.test(right)
  ) {
    return "noun";
  }
  if (
    /\b(?:an?|the|this|these|those|my|our|your|his|her|their|many|some|several|two)$/.test(
      left,
    ) ||
    /\b(?:strong|vocal|leading|passionate|staunch|tireless|outspoken|fierce|patient|rights)$/.test(
      left,
    ) ||
    /^['’]s\b/.test(after)
  ) {
    return "noun";
  }
  if (
    /\b(?:i|you|we|they|he|she|it|people|doctors|report|advocates?)(?: often| \w+ly)?$/.test(
      left,
    ) ||
    /\b(?:to|can|could|should|would|will|must|may|might)(?: \w+ly)?$/.test(left)
  ) {
    return "verb";
  }
  // In a quoted definition ("Advocate" is stronger than ...), "is"
  // describes the word, not necessarily a person.
  if (/^(?:of|are|were|have|say|argue|advocates?)\b/.test(right)) {
    return "noun";
  }
  if (/^(?:an?|the|that|something|reform|change|[a-z]+ing)\b/.test(right)) {
    return "verb";
  }

  const ipa = hint?.pronunciation?.replace(/[.ˈˌ\s/[\]]/g, "") ?? "";
  if (/^ædvəkeɪts?$/.test(ipa)) return "verb";
  if (/^ædvək[əɪ]ts?$/.test(ipa)) return "noun";
  const pos = hint?.partOfSpeech?.trim().toLowerCase();
  if (pos && /^(?:verb|v\.?|动词)$/.test(pos)) return "verb";
  if (pos && /^(?:noun|n\.?|名词)$/.test(pos)) return "noun";
  return undefined;
};

const dictionaryPronunciation = (
  word: string,
  narration: string,
  offset: number,
  hint?: PronunciationHint,
): string | undefined => {
  const readings = loadDictionary().get(word);
  if (!readings) return undefined;
  let phones: string | undefined;
  if (word === "advocate" || word === "advocates") {
    const role = advocateRole(
      word,
      narration.slice(Math.max(0, offset - 64), offset),
      narration.slice(offset + word.length, offset + word.length + 40),
      hint,
    );
    if (!role) return undefined;
    const syllable = role === "verb" ? "K EY2 T" : "K AH0 T";
    const ending = word.endsWith("s") ? `${syllable} S` : syllable;
    phones = readings.find((reading) => reading.endsWith(ending));
  } else if (stressPairs.has(word) || atePairs.has(word)) {
    phones = pairedReading(
      word,
      readings,
      narration.slice(Math.max(0, offset - 64), offset),
      narration.slice(offset + word.length, offset + word.length + 40),
      hint,
    );
  } else if (
    /^catalysts?$/.test(word) &&
    hint?.pronunciation?.includes("lɪst")
  ) {
    phones = readings.find((reading) => reading.includes("L IH0 S T"));
  } else if (word === "exacerbated") {
    phones = readings.find((reading) => reading.endsWith("T IH0 D"));
  } else if (word === "analyses") {
    // CMU lists only the plural noun, not the British verb "she analyses".
    if (
      /\b(?:the|these|those|several|many|two)\s+$/i.test(
        narration.slice(0, offset),
      )
    )
      phones = readings[0];
  } else if (readings.length === 1) {
    phones = readings[0];
  }
  // Leave unsupported alternatives to TTS instead of forcing reading #1.
  return phones ? syllabifyArpabet(phones.split(/\s+/)) : undefined;
};

// IndexTTS guesses English from spelling. Irregular stress and letter sounds
// are marked with CMU phonemes here. The annotation is sent only to TTS.
export const annotateSpokenPronunciations = (
  narration: string,
  topic: string,
  hint?: PronunciationHint,
): string => {
  const normalizedTopic = topic.trim().toLowerCase();
  const family = getWordFamily(normalizedTopic);
  // A single pass keeps original offsets and protects existing TTS tags.
  return narration.replace(/<[^<>]*>|\b[a-z]+\b/gi, (token, offset: number) => {
    const word = token.toLowerCase();
    if (!family.has(word)) return token;
    // Look up each spelling separately. The cover's POS/IPA can help with
    // "advocate(s)" but a noun lesson on "advocacy" cannot resolve either.
    const sameHeadword =
      word === normalizedTopic ||
      word === `${normalizedTopic}s` ||
      `${word}s` === normalizedTopic;
    const pronunciation = Object.prototype.hasOwnProperty.call(
      PRONUNCIATION_OVERRIDES,
      word,
    )
      ? PRONUNCIATION_OVERRIDES[word]
      : dictionaryPronunciation(
          word,
          narration,
          offset,
          sameHeadword ? hint : undefined,
        );
    return pronunciation ? `<${token}|${pronunciation}>` : token;
  });
};

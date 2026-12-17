import { createElement } from "react";

// Accept a whole, already delimited English IPA syllable, never a prefix of
// one. A second nucleus or a possible syllabic consonant (e.g. /ˈmentl/)
// makes the right boundary uncertain. Do not infer it from the spelling.
const singleSyllable =
  /^[pbtdkɡgfvθðszʃʒhmnlɹrwj]{0,3}(?:eɪ|aɪ|ɔɪ|aʊ|əʊ|oʊ|[ɪieɛæaʊuəɜɝɚɔɒɑʌo]ː?)[mnlŋɹr]?[pbtdkɡgfvθðszʃʒ]{0,3}$/u;

// Odd parts are highlighted. Preserve every character of legacy IPA,
// including the separators, secondary stress, and alternative readings.
function stressParts(ipa: string): string[] {
  const parts = ipa.split(/(ˈ)/u);
  if (parts.length !== 3) return parts;
  const bare = ipa.trim().replace(/^(?:\/([^/]+)\/|\[([^\]]+)\])$/u, "$1$2");
  if (/[\s/[\],;|]/u.test(bare)) return parts;
  const syllable = bare.slice(bare.indexOf("ˈ") + 1).split(/[.·ˌ]/u, 1)[0];
  if (!singleSyllable.test(syllable)) return parts;
  return [parts[0], `ˈ${syllable}`, parts[2].slice(syllable.length)];
}

// Static dictionary notation, independent of timing or acoustic alignment.
// Keep a single flex item and use paint only: no added width or line height.
export const DictionaryStress: React.FC<{ ipa: string }> = ({ ipa }) => {
  if (!ipa.includes("ˈ")) return ipa;
  return createElement(
    "span",
    null,
    stressParts(ipa).map((part, index) =>
      index % 2 === 0
        ? part
        : createElement(
            "span",
            {
              key: index,
              "data-stress": "dictionary-primary",
              style: {
                color: "#0B1929",
                backgroundColor: "#FFD08A",
                borderRadius: "0.09em",
              },
            },
            part,
          ),
    ),
  );
};

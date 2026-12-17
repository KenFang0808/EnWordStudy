import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DictionaryStress } from "../src/remotion/components/DictionaryStress.ts";

function check(ipa, expected) {
  const html = renderToStaticMarkup(createElement(DictionaryStress, { ipa }));
  assert.equal(html.replace(/<[^>]*>/g, ""), ipa);
  const highlights = [
    ...html.matchAll(/data-stress="dictionary-primary"[^>]*>([^<]*)</g),
  ];
  assert.deepEqual(
    highlights.map((m) => m[1]),
    expected,
    ipa,
  );
  if (!expected.length) assert.equal(html, ipa);
  else {
    assert.match(html, /^<span>.*<\/span>$/);
    assert.match(html, /background-color:/);
    assert.doesNotMatch(
      html,
      /margin|padding|font-size|font-weight|line-height/,
    );
  }
}

test("highlight only a dictionary-bounded primary syllable, preserving the IPA", () => {
  check("/əˈnɑː.mə.li/", ["ˈnɑː"]);
  check("[ˌɪn.dɪ.ˈspen.sə.bəl]", ["ˈspen"]);
  check("/ˈsæb.əˌtɑːʒ/", ["ˈsæb"]);
  check("ˈkɒnˌtræst", ["ˈkɒn"]);
  check(" /prəˈfaʊnd/ ", ["ˈfaʊnd"]);
  check("/rɪˈkɔːrd/", ["ˈkɔːrd"]);
});

test("keep only the primary mark when the boundary or variant is ambiguous", () => {
  for (const ipa of [
    "/əˈnɑːməli/",
    "/ˈædvəkeɪt/",
    "/ɪɡˈzæsərbeɪt/",
    "/ˌdetrɪˈmentl/",
    "/səbˈstænʃl/",
    "/ˈbʌtn̩/",
    "/ˈ/",
    "noun: /ˈrɛk.ərd/",
    "/ˈniːʃ/ or /nɪtʃ/",
  ])
    check(ipa, ["ˈ"]);
  check("/ˈrɛk.ərd/ /rɪˈkɔːrd/", ["ˈ", "ˈ"]);
});

test("legacy metadata without a primary mark gets no inferred stress", () => {
  for (const ipa of ["", "record", "/niːʃ/", "/ˌkæt/", "R EH1 K ER0 D"])
    check(ipa, []);
});

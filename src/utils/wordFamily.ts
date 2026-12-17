const escapeRegExp = (value: string): string =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const noun = (word: string): string[] => {
  if (/[^aeiou]y$/.test(word)) return [word, `${word.slice(0, -1)}ies`];
  return [word, /(?:s|x|z|sh|ch)$/.test(word) ? `${word}es` : `${word}s`];
};

const verb = (word: string, stem = word): string[] => {
  const base = word.slice(0, -1);
  if (/[^aeiou]y$/.test(word))
    return [...noun(word), `${base}ied`, `${word}ing`];
  if (word.endsWith("e")) {
    const ingStem = word.endsWith("ie")
      ? `${word.slice(0, -2)}y`
      : /(?:ee|ye|oe)$/.test(word)
        ? word
        : base;
    return [...noun(word), `${word}d`, `${ingStem}ing`];
  }
  return [...noun(word), `${stem}ed`, `${stem}ing`];
};

// Shared by TTS, captions, example checks and cloze questions. Only known
// derivatives are reversible: e.g. "reaction" must not match "reactor".
// Inflect verbs and count nouns, not every adjective or adverb in a family.
const families = [
  [...noun("absence"), ...verb("absent"), "absently"],
  ["accessible", "accessibility", ...verb("access")],
  ["accurate", "accurately", "accuracy"],
  [...verb("act"), ...noun("action"), ...noun("actor")],
  [
    ...verb("adapt"),
    ...noun("adaptation"),
    "adaptive",
    "adaptable",
    "adaptability",
  ],
  [...verb("advocate"), "advocacy"],
  [...verb("agitate"), "agitation", ...noun("agitator")],
  ["ambiguous", "ambiguously", ...noun("ambiguity")],
  ["ambivalence", "ambivalent", "ambivalently"],
  [
    ...verb("analyze"),
    ...verb("analyse"),
    "analysis",
    ...noun("analyst"),
    "analytic",
    "analytical",
    "analytically",
  ],
  [...noun("anomaly"), "anomalous", "anomalously"],
  [...verb("approximate"), "approximately", ...noun("approximation")],
  ["arduous", "arduously", "arduousness"],
  [...verb("assess"), ...noun("assessment"), ...noun("assessor")],
  ["autonomy", "autonomous", "autonomously"],
  [
    ...verb("benefit"),
    "benefitted",
    "benefitting",
    "beneficial",
    "beneficially",
    ...noun("beneficiary"),
  ],
  [...noun("catalyst"), "catalytic", ...verb("catalyze"), ...verb("catalyse")],
  [...verb("cohere"), "coherent", "coherently", "coherence"],
  [
    ...verb("compare"),
    ...noun("comparison"),
    "comparative",
    "comparatively",
    "comparable",
    "comparably",
  ],
  [...verb("compel", "compell"), "compellingly"],
  [
    ...verb("compete"),
    ...noun("competition"),
    ...noun("competitor"),
    "competitive",
    "competitively",
    "competitiveness",
  ],
  ["complacent", "complacently", "complacency"],
  [
    ...verb("comprehend"),
    "comprehension",
    "comprehensible",
    "comprehensive",
    "comprehensively",
  ],
  [...verb("concede"), ...noun("concession")],
  [...verb("conceive"), ...noun("conception"), "conceivable", "conceivably"],
  [...verb("conclude"), ...noun("conclusion"), "conclusive", "conclusively"],
  ["confidence", "confident", "confidently"],
  [...noun("consensus"), "consensual", "consensually"],
  [...noun("consequence"), "consequent", "consequently", "consequential"],
  ["consistent", "consistently", "consistency"],
  [...verb("consolidate"), ...noun("consolidation"), ...noun("consolidator")],
  ["conspicuous", "conspicuously", "conspicuousness"],
  [...verb("contemplate"), "contemplation", "contemplative"],
  [...noun("controversy"), "controversial", "controversially"],
  [...noun("courtesy"), "courteous", "courteously"],
  [
    ...verb("criticize"),
    ...verb("criticise"),
    ...noun("criticism"),
    ...noun("critic"),
    "critical",
    "critically",
  ],
  [...verb("culminate"), "culmination"],
  [...verb("dedicate"), ...noun("dedication")],
  [
    ...verb("demonstrate"),
    ...noun("demonstration"),
    ...noun("demonstrator"),
    "demonstrably",
  ],
  [
    ...verb("depend"),
    "dependence",
    ...noun("dependency"),
    ...noun("dependent"),
  ],
  [...verb("deplete"), "depletion"],
  ["detrimental", "detrimentally", "detriment"],
  [...verb("differ"), ...noun("difference"), "different", "differently"],
  ["diverse", "diversity", ...verb("diversify"), "diversification"],
  [
    ...noun("economy"),
    "economic",
    "economical",
    "economically",
    "economics",
    ...noun("economist"),
  ],
  [...noun("efficiency"), "efficient", "efficiently"],
  ["empirical", "empirically", "empiricism", ...noun("empiricist")],
  [...verb("enhance"), ...noun("enhancement")],
  [
    ...noun("environment"),
    "environmental",
    "environmentally",
    ...noun("environmentalist"),
  ],
  [...verb("estimate"), ...noun("estimation")],
  [...verb("evade"), "evasion", "evasive", "evasively"],
  [...verb("evidence"), "evident", "evidently"],
  [...verb("exacerbate"), ...noun("exacerbation")],
  [...verb("excel", "excell"), "excellent", "excellently", "excellence"],
  [...verb("exist"), "existence", "existent", "existential"],
  [...verb("fluctuate"), ...noun("fluctuation")],
  [...verb("hallucinate"), ...noun("hallucination")],
  ["independent", "independently", "independence"],
  ["indispensable", "indispensably", "indispensability"],
  ["inevitable", "inevitably", "inevitability"],
  [...verb("influence"), "influential"],
  ["inherent", "inherently"],
  [
    ...verb("innovate"),
    ...noun("innovation"),
    ...noun("innovator"),
    "innovative",
  ],
  [...verb("interrogate"), ...noun("interrogation"), ...noun("interrogator")],
  ["intricate", "intricately", ...noun("intricacy")],
  [...verb("lavish"), "lavishly", "lavishness"],
  [...verb("mitigate"), "mitigation"],
  ["negligible", "negligibly"],
  [...verb("obsess"), ...noun("obsession"), "obsessive", "obsessively"],
  [...verb("obsolete"), "obsolescence", "obsolescent"],
  [...noun("paradox"), "paradoxical", "paradoxically"],
  [
    ...verb("permit", "permitt"),
    ...noun("permission"),
    "permissible",
    "permissive",
  ],
  [...verb("persist"), "persistent", "persistently", "persistence"],
  ["plausible", "plausibly", "plausibility"],
  ["pragmatic", "pragmatically", "pragmatism", ...noun("pragmatist")],
  ["precise", "precisely", "precision"],
  [
    ...verb("prefer", "preferr"),
    ...noun("preference"),
    "preferable",
    "preferably",
  ],
  [
    ...noun("presence"),
    ...verb("present"),
    "presently",
    ...noun("presentation"),
  ],
  ["prevalent", "prevalence"],
  [...verb("procrastinate"), "procrastination", ...noun("procrastinator")],
  ["profound", "profoundly", "profundity"],
  [...verb("react"), ...noun("reaction"), "reactive", "reactivity"],
  [...verb("reconcile"), ...noun("reconciliation"), "reconcilable"],
  [...verb("reduce"), ...noun("reduction")],
  ["relevant", "relevance", "relevancy"],
  ["resilient", "resiliently", "resilience", "resiliency"],
  [...verb("restrict"), ...noun("restriction"), "restrictive"],
  [...verb("scrutinize"), ...verb("scrutinise"), "scrutiny"],
  ["significant", "significantly", "significance"],
  ["spontaneous", "spontaneously", "spontaneity"],
  ["stringent", "stringently", "stringency"],
  ["substantial", "substantially"],
  [...verb("substitute"), ...noun("substitution")],
  ["susceptible", "susceptibility"],
  [...verb("sustain"), "sustainable", "sustainability", "sustainably"],
  ["ubiquitous", "ubiquitously", "ubiquity"],
  verb("undermine"),
  ["unprecedented", "unprecedentedly"],
  [
    ...verb("vary"),
    ...noun("variation"),
    ...noun("variable"),
    "variability",
    "various",
    ...noun("variety"),
  ],
  ["volatile", "volatility"],
];

const byForm = new Map<string, ReadonlySet<string>>();
for (const words of families) {
  const forms = new Set(words);
  for (const form of forms) byForm.set(form, forms);
}

export const getWordFamily = (word: string): ReadonlySet<string> => {
  const key = word.trim().toLowerCase();
  const known = byForm.get(key);
  if (known) return known;
  if (!/^[a-z]{3,}$/.test(key)) return new Set([key]);
  const forms = verb(key);
  if (/[^aeiou][aeiou][bdgklmnprst]$/.test(key)) {
    const doubled = key + key.slice(-1);
    forms.push(`${doubled}ed`, `${doubled}ing`);
  }
  return new Set(forms);
};

const wordFamilySource = (word: string): string =>
  `(?:${Array.from(getWordFamily(word), escapeRegExp).join("|")})`;

export const getWordFamilyPattern = (word: string): RegExp =>
  new RegExp(`\\b${wordFamilySource(word)}\\b`, "i");

export const getWordFamilySplitPattern = (word: string): RegExp =>
  new RegExp(`\\b(${wordFamilySource(word)})\\b`, "gi");

export const isWordFamilyForm = (value: string, word: string): boolean =>
  getWordFamily(word).has(value.toLowerCase());

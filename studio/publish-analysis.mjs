import { z } from "zod";

export const platformId = z.string().trim().regex(/^[A-Za-z0-9_-]{1,100}$/);
export const instant = z.iso.datetime({ offset: true }).refine((s) => Number.isFinite(Date.parse(s)));
const count = z.int().nonnegative();
const ratio = z.number().min(0).max(1);

// Each row is one complete cumulative snapshot, never a delta or a patch.
export const snapshot = z.strictObject({
  platformId,
  asOf: instant,
  views: count,
  retained3s: count.optional(),
  completed: count.optional(),
  retentionRate: ratio.optional(),
  completionRate: ratio.optional(),
  likes: count.optional(),
  saves: count.optional(),
}).refine((row) => {
  for (const key of ["retained3s", "completed", "likes", "saves"]) {
    if (row[key] > row.views) return false;
  }
  if ((row.retained3s != null && row.retentionRate != null) ||
      (row.completed != null && row.completionRate != null)) return false;
  if (!row.views && (row.retentionRate != null || row.completionRate != null)) return false;
  if (row.retained3s == null && row.retentionRate == null) return true;
  if (row.completed == null && row.completionRate == null) return true;
  const retained = row.retained3s ?? row.retentionRate * row.views;
  const completed = row.completed ?? row.completionRate * row.views;
  return completed <= retained + 1e-8;
});

const fields = {
  retentionRate: "retained3s",
  completionRate: "completed",
  likeRate: "likes",
  saveRate: "saves",
};

function summarize(records) {
  const rows = records.map((record) => record.metrics);
  const sum = (key) => rows.some((row) => row[key] != null)
    ? rows.reduce((total, row) => total + (row[key] ?? 0), 0) : null;
  const result = {
    samples: rows.length, views: sum("views"), likes: sum("likes"), saves: sum("saves"),
    coverage: {},
  };
  for (const [rate, key] of Object.entries(fields)) {
    const measured = rows.filter((r) => r.views > 0 && (r[key] != null || r[rate] != null));
    const views = measured.reduce((total, r) => total + r.views, 0);
    const numerator = measured.reduce((total, r) => total + (r[key] ?? r[rate] * r.views), 0);
    result[rate] = views ? numerator / views : null;
    result.coverage[rate] = { samples: measured.length, views };
  }
  return result;
}

function groups(records, key) {
  return Array.from(Map.groupBy(records, key), ([label, items]) => ({
    label, ...summarize(items),
  }));
}

function durationBand({ duration }) {
  if (duration == null) return null;
  if (duration <= 45) return "≤45 秒";
  if (duration <= 60) return "45–60 秒";
  if (duration <= 90) return "60–90 秒";
  return ">90 秒";
}

export function partOfSpeech(value) {
  if (!value) return null;
  const part = value.toLowerCase().split(/[/,，、;；]/)[0].trim();
  return new Map([
    ["名词", "noun"], ["动词", "verb"], ["形容词", "adjective"], ["副词", "adverb"],
  ]).get(part) ?? part;
}

// Compare like with like: rank by a single metric, not a blend of missing fields.
function recommend(records, catalog, excluded) {
  const history = groups(records.filter((r) => r.pos), (r) => r.pos);
  const candidates = [...catalog].filter(([word]) => !excluded.has(word));
  for (const metric of ["completionRate", "retentionRate", "saveRate", "likeRate"]) {
    const items = [];
    for (const [word, entry] of candidates) {
      const pos = partOfSpeech(entry.partOfSpeech);
      const group = history.find((g) => g.label === pos);
      if (group?.[metric] == null) continue;
      items.push({ word, pos, historicalRate: group[metric], ...group.coverage[metric] });
    }
    if (items.length) {
      items.sort((a, b) => b.historicalRate - a.historicalRate ||
        b.samples - a.samples || a.word.localeCompare(b.word));
      return { metric, items: items.slice(0, 10) };
    }
  }
  return { metric: null, items: [] };
}

export function analyze(records, catalog, excluded) {
  const measured = records.filter((record) => record.status === "published" && record.metrics);
  return {
    overall: summarize(measured),
    voice: groups(measured, (record) => record.voice),
    template: groups(measured, (record) => record.template),
    duration: groups(measured, durationBand),
    recommendations: recommend(measured, catalog, excluded),
  };
}

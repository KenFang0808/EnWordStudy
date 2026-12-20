import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { unlink } from "node:fs/promises";
import { dirname, join, relative, sep } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { crc32, inflateSync } from "node:zlib";
import type { VideoRequest } from "../models/input.ts";
import type { Script } from "../models/script.ts";
import type { Storyboard } from "../models/storyboard.ts";
import { getEnv } from "../utils/env.ts";

const groups = {
  hero: ["hero"],
  examples: ["example-1", "example-2", "example-3"],
  memory: ["memory"],
} as const;
type Group = keyof typeof groups;
type Slot = (typeof groups)[Group][number];
// Additional local artwork is optional. It never expands the paid request set.
const optionalSlots = ["definition", "usage", "contrast"] as const;
const generatedSlots = Object.values(groups).flat();
export const illustrationSlots = [...generatedSlots, ...optionalSlots];
type Template = VideoRequest["template"];
const proSlots = [...groups.examples, ...groups.memory];

export function illustrationSlotsFor(template: Template) {
  if (template === "classic") return [];
  return template === "classic-pro" ? proSlots : illustrationSlots;
}
const sceneGroups = new Map<string, Group>([
  ["intro", "hero"],
  ["definition", "hero"],
  ["usage", "hero"],
  ["examples", "examples"],
  ["contrast", "hero"],
  ["writing", "hero"],
  ["speaking", "hero"],
  ["memory", "memory"],
  ["outro", "hero"],
]);

export const buildIllustrationPrompts = (
  script: Script,
): Record<Slot, string> => {
  const { word, definition, examples, memoryHook } = script.vocabulary;
  const prompt = (scene: string) =>
    [
      "High-quality 3D cartoon illustration, landscape 3:2, single scene.",
      "Recurring lead: curly dark hair, teal jacket, small amber backpack.",
      "Rounded clay textures, expressive poses, warm rim light, midnight blue backdrop.",
      "Keep the action centered with breathing room. No text, letters, numbers, signs, logos or watermarks.",
      `Convey the meaning of ${word}: ${definition}`,
      scene,
    ].join("\n");
  return {
    hero: prompt(
      `Create a vivid visual metaphor for this hook: ${script.hook}`,
    ),
    "example-1": prompt(`Act out this situation: ${examples[0]}`),
    "example-2": prompt(`Act out this situation: ${examples[1]}`),
    "example-3": prompt(`Act out this situation: ${examples[2]}`),
    memory: prompt(
      `Turn this memory cue into one memorable image: ${memoryHook}`,
    ),
  };
};

// Check framing, chunk integrity and the compressed pixel stream before publishing.
const validPng = (png: Buffer): boolean => {
  if (
    png.length < 57 ||
    png.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a" ||
    png.readUInt32BE(8) !== 13 ||
    png.toString("latin1", 12, 16) !== "IHDR"
  )
    return false;
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  if (!height || width * 2 !== height * 3) return false;

  const data: Buffer[] = [];
  for (let start = 8; start + 12 <= png.length; ) {
    const end = start + 8 + png.readUInt32BE(start);
    if (end + 4 > png.length) return false;
    if (crc32(png.subarray(start + 4, end)) !== png.readUInt32BE(end))
      return false;
    const type = png.toString("latin1", start + 4, start + 8);
    if (type === "IDAT") data.push(png.subarray(start + 8, end));
    if (type === "IEND" && end === start + 8 && end + 4 === png.length) {
      try {
        const pixels = inflateSync(Buffer.concat(data), {
          maxOutputLength: 128 * 1024 ** 2,
        });
        return pixels.length >= height * (1 + Math.ceil(width / 8));
      } catch {
        return false;
      }
    }
    start = end + 4;
  }
  return false;
};

const readPng = (path: string): Buffer | undefined => {
  try {
    const png = readFileSync(path);
    if (validPng(png)) return png;
  } catch {
    // Missing or unreadable assets are cache misses.
  }
};

const generate = async (
  body: string,
  key: string,
): Promise<Buffer | undefined> => {
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt) await wait(500);
    try {
      const response = await fetch(
        "https://api.openai.com/v1/images/generations",
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${key}`,
            "Content-Type": "application/json",
          },
          body,
          signal: AbortSignal.timeout(120_000),
        },
      );
      if (!response.ok) {
        if ([408, 429].includes(response.status) || response.status >= 500)
          continue;
        return;
      }
      const result = (await response.json()) as {
        data?: { b64_json?: string }[];
      };
      const png = Buffer.from(result.data?.[0]?.b64_json ?? "", "base64");
      return validPng(png) ? png : undefined;
    } catch {
      // Retry transport failures once. Never log credentials or response bodies.
    }
  }
};

const imageRequest = (prompt: string) => {
  const body = JSON.stringify({
    model: getEnv("IMAGE_MODEL") ?? "gpt-image-1.5",
    size: "1536x1024",
    quality: "high",
    output_format: "png",
    prompt,
  });
  const hash = createHash("sha256").update(body).digest("hex");
  const path = join("data/cache/illustrations", `${hash}.png`);
  return { body, path };
};

const manualImage = (word: string, slot: (typeof illustrationSlots)[number]) =>
  readPng(join("public/illustrations", word, `${slot}.png`));

export function missingIllustrations(
  script: Script,
  template: Template = "illustrated",
) {
  const prompts = buildIllustrationPrompts(script);
  const word = script.vocabulary.word.toLowerCase();
  const allowed = new Set(illustrationSlotsFor(template));
  return generatedSlots.filter(
    (slot) =>
      allowed.has(slot) &&
      !manualImage(word, slot) &&
      !readPng(imageRequest(prompts[slot]).path),
  );
}

const resolveImage = async (
  word: string,
  slot: Slot,
  prompt: string,
  offline: boolean,
) => {
  const manual = manualImage(word, slot);
  if (manual) return manual;
  const { body, path } = imageRequest(prompt);
  const cached = readPng(path);
  if (offline) return cached;
  const key = getEnv("IMAGE_API_KEY");
  const force = getEnv("IMAGE_FORCE_REGEN");
  if (!key || (cached && force !== "1" && force !== slot)) return cached;

  const png = await generate(body, key);
  if (!png) {
    console.warn(
      `Illustration: ${slot} generation failed; using cache or classic.`,
    );
    return cached;
  }
  const temp = `${path}.${randomUUID()}.tmp`;
  try {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(temp, png);
    renameSync(temp, path);
  } catch {
    await unlink(temp).catch(() => undefined);
    console.warn(`Illustration: could not cache ${slot}.`);
  }
  return png;
};

export async function illustrate(
  storyboard: Storyboard,
  script: Script,
  mediaDir: string,
  {
    offline = false,
    template = "illustrated",
  }: {
    offline?: boolean;
    template?: Template;
  } = {},
): Promise<Storyboard> {
  if (template === "classic") return storyboard;
  // Restrict both asset resolution and assignment. A memory image must
  // never leak into the classic outro through the illustrated fallback.
  const usesArt = (id: string) =>
    template === "illustrated" || id === "examples" || id === "memory";
  const word = script.vocabulary.word.toLowerCase();
  const dir = relative("public", mediaDir).split(sep).join("/");
  if (
    !/^[a-z-]+$/.test(word) ||
    !dir ||
    dir === ".." ||
    dir.startsWith("../")
  ) {
    throw new Error(
      "Expected a vocabulary word and a media directory inside public/.",
    );
  }
  const prompts = buildIllustrationPrompts(script);
  const paths = new Map<string, string[]>();
  for (const slot of optionalSlots) {
    if (!usesArt(slot)) continue;
    if (!storyboard.scenes.some((scene) => scene.id === slot)) continue;
    const png = manualImage(word, slot);
    if (!png) continue;
    try {
      mkdirSync(mediaDir, { recursive: true });
      writeFileSync(join(mediaDir, `${slot}.png`), png);
      paths.set(slot, [`${dir}/${slot}.png`]);
    } catch {
      console.warn(
        `Illustration: could not publish ${slot}; using the main artwork if available.`,
      );
    }
  }
  const needed = new Set(
    storyboard.scenes
      .filter(({ id }) => usesArt(id) && !paths.has(id))
      .map(({ id }) => sceneGroups.get(id)),
  );
  for (const group of needed) {
    if (!group) continue;
    const files = new Map<string, Buffer>();
    for (const slot of groups[group]) {
      const png = await resolveImage(word, slot, prompts[slot], offline);
      if (!png) break;
      files.set(`${slot}.png`, png);
    }
    // Never shift example art onto another sentence when a slot is missing.
    if (files.size !== groups[group].length) continue;
    try {
      mkdirSync(mediaDir, { recursive: true });
      for (const [name, png] of files) writeFileSync(join(mediaDir, name), png);
      paths.set(
        group,
        [...files.keys()].map((name) => `${dir}/${name}`),
      );
    } catch {
      console.warn(`Illustration: could not publish ${group}; using classic.`);
    }
  }

  const scenes = storyboard.scenes.map((scene) => {
    if (!usesArt(scene.id)) return scene;
    // A short lesson can reserve any one of the original examples for
    // recall. Map by original sentence, never by the new display order.
    if (
      scene.practice ||
      (storyboard.lesson === "quick" && scene.id === "examples")
    ) {
      const originals = paths.get("examples");
      const indexes = scene.practice
        ? [scene.practice.example]
        : (scene.visual.items ?? []).map(({ title }) =>
            script.vocabulary.examples.indexOf(title),
          );
      const images =
        originals && indexes.length && indexes.every((i) => originals[i])
          ? indexes.map((i) => originals[i])
          : undefined;
      return { ...scene, visual: { ...scene.visual, images } };
    }
    const group = sceneGroups.get(scene.id);
    if (!group) return scene;
    const visual = { ...scene.visual };
    const images =
      paths.get(scene.id) ??
      paths.get(group) ??
      (scene.id === "outro" ? paths.get("memory") : undefined);
    if (images) visual.images = [...images];
    else delete visual.images;
    return { ...scene, visual };
  });
  return { ...storyboard, scenes };
}

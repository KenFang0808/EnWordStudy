import { storyboardSchema, type Storyboard } from "../models/storyboard";
import { assertMinimumDuration } from "./duration";
import studioExample from "./studio-example.json";

const studioStoryboard = (): unknown => {
  // Keep the optional local preview out of production bundles.
  if (process.env.NODE_ENV === "development") {
    try {
      // Rspack treats a require inside try as optional on clean checkouts.
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      return require("../../data/storyboard.json");
    } catch {
      return studioExample;
    }
  }
  throw new Error("Pass AIVideo a storyboard with --props=<path.json>.");
};

const formatStoryboardError = (error: {
  issues: Array<{ path: PropertyKey[]; message: string }>;
}): string => {
  return error.issues
    .map((issue) => {
      const path =
        issue.path.length > 0 ? issue.path.map(String).join(".") : "storyboard";
      return `${path}: ${issue.message}`;
    })
    .join("; ");
};

export const loadStoryboard = (
  storyboardJson: unknown = studioStoryboard(),
): Storyboard => {
  const parsed = storyboardSchema.safeParse(storyboardJson);
  if (!parsed.success) {
    throw new Error(
      `Invalid storyboard: ${formatStoryboardError(parsed.error)}`,
    );
  }

  const emptyNarration = parsed.data.scenes.find((scene) => {
    return scene.narration.trim().length === 0;
  });
  if (emptyNarration) {
    throw new Error(`Scene "${emptyNarration.id}" is missing narration.`);
  }

  assertMinimumDuration(parsed.data);
  return parsed.data;
};

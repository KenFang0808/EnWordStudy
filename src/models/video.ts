import { z } from "zod";
import { storyboardSchema, type Storyboard } from "./storyboard.ts";

export const VIDEO_DEFAULTS = {
  width: 1080,
  height: 1920,
  fps: 30,
  minDurationSeconds: 60,
  defaultDurationSeconds: 90,
  maxDurationSeconds: 120,
  language: "zh",
  style: "modern-tech",
  voiceVolume: 1,
  musicVolume: 0.08,
} as const;

const lessonDurations = {
  full: VIDEO_DEFAULTS,
  quick: {
    minDurationSeconds: 30,
    defaultDurationSeconds: 36,
    maxDurationSeconds: 45,
  },
  standard: {
    minDurationSeconds: 60,
    defaultDurationSeconds: 75,
    maxDurationSeconds: 90,
  },
  ielts: {
    minDurationSeconds: 90,
    defaultDurationSeconds: 105,
    maxDurationSeconds: 120,
  },
};

export const lessonTiming = (lesson: Storyboard["lesson"]) =>
  lessonDurations[lesson ?? "full"];

export const aiVideoPropsSchema = z.object({
  showCaptions: z.boolean(),
  storyboard: storyboardSchema.optional(),
});

export type AIVideoProps = z.infer<typeof aiVideoPropsSchema>;

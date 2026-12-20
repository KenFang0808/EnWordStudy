import { z } from "zod";
import { lessonSchema } from "./storyboard.ts";
import { lessonTiming, VIDEO_DEFAULTS } from "./video.ts";

export const templateSchema = z
  .enum(["classic", "classic-pro", "illustrated"])
  .default("illustrated");

export const videoRequestSchema = z
  .object({
    topic: z
      .string()
      .trim()
      .regex(
        /^[a-zA-Z]+(?:-[a-zA-Z]+)*$/,
        "Topic must be one English vocabulary word (letters and hyphens only).",
      ),
    language: z
      .string()
      .trim()
      .toLowerCase()
      .min(1)
      .default(VIDEO_DEFAULTS.language),
    voice: z.string().trim().min(1).optional(),
    // IndexTTS duration factor, not a playback multiplier: larger is slower.
    speed: z.number().min(0.5).max(2).optional(),
    template: templateSchema,
    lesson: lessonSchema.optional(),
    quiz: z.boolean().optional(),
    hook: z
      .string()
      .trim()
      .min(1)
      .max(240)
      .regex(/^[^<>\r\n]+$/)
      .optional(),
    duration: z.number().optional(),
    style: z.string().min(1).default(VIDEO_DEFAULTS.style),
    audience: z.string().min(1).default("General"),
  })
  .transform((input, ctx) => {
    const timing = lessonTiming(input.lesson);
    const duration = input.duration ?? timing.defaultDurationSeconds;
    if (
      duration < timing.minDurationSeconds ||
      duration > timing.maxDurationSeconds
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["duration"],
        message: `Expected ${timing.minDurationSeconds}-${timing.maxDurationSeconds} seconds for ${input.lesson ?? "full"} lessons.`,
      });
    }
    return { ...input, duration };
  });

export type VideoRequest = z.infer<typeof videoRequestSchema>;

import type { VideoRequest } from "../models/input.ts";
import type { Script } from "../models/script.ts";
import type { Scene } from "../models/storyboard.ts";
import { getOutroCallToAction } from "../utils/callToAction.ts";
import { isChineseLanguage } from "../utils/text.ts";
import { getWordFamilySplitPattern } from "../utils/wordFamily.ts";
import { countWords, estimateSpeakingDuration } from "../utils/words.ts";
import { COUNTDOWN_SECONDS } from "../utils/duration.ts";

// Keep the exact grammatical form in the recorded sentence. Prefer the
// headword and the last example, and never show another occurrence as a hint.
export function choosePractice(script: Script) {
  const { word, examples } = script.vocabulary;
  const candidates = examples
    .slice(0, 3)
    .flatMap((sentence, example) => {
      const matches = [...sentence.matchAll(getWordFamilySplitPattern(word))];
      if (matches.length !== 1) return [];
      const answer = matches[0][0];
      const question = sentence.replace(
        getWordFamilySplitPattern(word),
        "_____",
      );
      return [{ sentence, example, answer, question }];
    })
    .reverse();
  const chosen =
    candidates.find((c) => c.answer.toLowerCase() === word.toLowerCase()) ??
    candidates[0];
  if (!chosen)
    throw new Error(
      "Quiz needs an example with a single occurrence of the target word.",
    );
  return chosen;
}

export function practiceScenes(
  request: VideoRequest,
  script: Script,
  scenes: Scene[],
): Scene[] {
  const { example, question, sentence, answer } = choosePractice(script);
  const zh = isChineseLanguage(request.language);
  const cta = getOutroCallToAction(request.language, true);
  const prompt = zh
    ? "这里该填哪个词？大声说出来。"
    : "Which word fits the blank? Say it out loud.";
  const reveal = zh
    ? `答案是 ${answer}。${sentence} ${cta}。`
    : `${answer}. ${sentence} ${cta}.`;
  const original = scenes[scenes.length - 1];
  const quiz: Scene = {
    ...original,
    id: "quiz",
    type: "content",
    practice: { phase: "question", example },
    narration: prompt,
    durationInSeconds:
      estimateSpeakingDuration(countWords(prompt)) + COUNTDOWN_SECONDS,
    onScreenText: {
      eyebrow: zh ? "轮到你了" : "YOUR TURN",
      title: question,
      subtitle: zh ? "这里填什么词？" : "Fill in the blank",
    },
    visual: {},
    animation: { enter: "none", exit: "none" },
  };
  const outro: Scene = {
    ...original,
    practice: { phase: "answer", example },
    narration: reveal,
    durationInSeconds: estimateSpeakingDuration(countWords(reveal)),
    onScreenText: {
      eyebrow: zh ? "跟读一遍" : "SAY IT AGAIN",
      title: sentence,
      subtitle: answer,
      body: cta,
    },
    visual: { highlightTerm: script.topic, items: [{ title: sentence }] },
  };

  const quick = request.lesson === "quick";
  const body = scenes
    .slice(0, -1)
    .filter((s) => !quick || ["intro", "examples", "memory"].includes(s.id));
  // Do not overlap the previous word card or the answer with the quiz.
  const memory = body[body.length - 1];
  memory.transition = { type: "none", durationInSeconds: 0 };
  if (quick) {
    const examples = body.find((s) => s.id === "examples")!;
    const choices = script.vocabulary.examples
      .slice(0, 3)
      .filter((_, i) => i !== example);
    const lead = zh ? "听例句：" : "";
    const narration = (lines: string[]) => lead + lines.join(" ");
    const units = countWords(
      [
        body[0].narration,
        narration(choices),
        memory.narration,
        prompt,
        reveal,
      ].join(" "),
    );
    // A duration target guides content selection, never speech truncation.
    if (
      estimateSpeakingDuration(units) + COUNTDOWN_SECONDS >
      request.duration
    ) {
      choices.sort((a, b) => countWords(a) - countWords(b)).pop();
    }
    examples.narration = narration(choices);
    examples.visual.items = choices.map((title) => ({ title }));
    examples.onScreenText.title = zh ? "例句跟读" : "In context";
    examples.durationInSeconds = estimateSpeakingDuration(
      countWords(examples.narration),
    );
  }
  const result = [...body, quiz, outro];
  return result.map((s, i) => ({
    ...s,
    onScreenText: {
      ...s.onScreenText,
      progressLabel: `${i + 1} / ${result.length}`,
    },
  }));
}

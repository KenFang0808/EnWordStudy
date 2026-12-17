import type { VideoRequest } from "../models/input.ts";
import type { Script } from "../models/script.ts";
import type { Scene } from "../models/storyboard.ts";
import { hasCjkCharacters, isChineseLanguage } from "../utils/text.ts";
import { countWords, estimateSpeakingDuration } from "../utils/words.ts";
import { practiceScenes } from "./practice.ts";

// Original practice material, not past exam questions or band-score claims.
const examExamples: Record<string, { question: string; model: string }> = {
  anomaly: {
    question: "Can one unusual year prove that a trend has changed?",
    model:
      "The fall in car use may be an anomaly, since the city closed two major roads that year.",
  },
  arduous: {
    question: "Why do some people give up learning a new skill?",
    model:
      "Learning a language can be an arduous process, especially for adults who work long hours.",
  },
  ambivalence: {
    question: "Why do people have mixed feelings about working from home?",
    model:
      "Public ambivalence about remote work reflects a tension between greater flexibility and social isolation.",
  },
  courtesy: {
    question: "How can passengers make public transport more pleasant?",
    model:
      "Offering a seat to an older passenger is a simple act of courtesy that costs nothing.",
  },
};

function examScenes(script: Script): Scene[] {
  const zh = isChineseLanguage(script.language);
  const { word, examples } = script.vocabulary;
  const exercise = Object.prototype.hasOwnProperty.call(
    examExamples,
    word.toLowerCase(),
  )
    ? examExamples[word.toLowerCase()]
    : undefined;
  // For an unfamiliar word, anchor both exercises to a vetted example.
  // Never present a generated paraphrase as interchangeable with a synonym.
  const question =
    exercise?.question ??
    `When might you use the word "${word}" in everyday life?`;
  const model = exercise?.model ?? examples[0];
  const writing = zh
    ? `雅思写作练习。${model} 保留原意，把这句话改写一次。注意 ${word} 的词性和搭配。`
    : `For writing practice, take this sentence. ${model} Now paraphrase it without changing the meaning. Check how you used ${word}.`;
  const speaking = zh
    ? `雅思口语练习。${question} 用 ${word} 回答，先表明观点，再举一个具体例子。`
    : `Speaking practice. ${question} Use ${word} in your answer. Give a reason and a specific example.`;
  function card(
    id: string,
    title: string,
    narration: string,
    lines: string[],
  ): Scene {
    return {
      id,
      type: "content",
      narration,
      durationInSeconds: estimateSpeakingDuration(countWords(narration)) + 0.4,
      onScreenText: {
        eyebrow: word.toUpperCase(),
        title,
        body: zh ? `练习目标词：${word}` : `Focus word: ${word}`,
      },
      visual: { highlightTerm: word, items: lines.map((title) => ({ title })) },
      animation: { enter: "fade", exit: "fade" },
      // eslint-disable-next-line @remotion/non-pure-animation
      transition: { type: "fade", durationInSeconds: 0.4 },
    };
  }
  return [
    card("writing", zh ? "雅思写作 · 同义改写" : "IELTS Writing", writing, [
      model,
      zh
        ? "保留原意，检查词性与搭配"
        : "Keep the meaning. Check the collocation.",
    ]),
    card("speaking", zh ? "雅思口语 · 展开回答" : "IELTS Speaking", speaking, [
      question,
      zh
        ? `用 ${word} 回答，给出理由和例子`
        : `Use ${word}. Give a reason and an example.`,
    ]),
  ];
}

// Leave examples, exercises, and recall intact. Only remove complete
// trailing sentences from longer explanations, keeping their first sentence.
function fitCopy(scenes: Scene[], request: VideoRequest) {
  const zh = isChineseLanguage(request.language);
  const target = Math.round(
    (request.duration - (request.quiz ? 3 : 0)) * (zh ? 2.15 : 2.45),
  );
  const cuts = scenes
    .filter((s) => ["definition", "usage", "contrast"].includes(s.id))
    .map((scene) => ({
      scene,
      lines: scene.narration.split(
        /(?<=[.!?])\s+(?=[A-Z“"])|(?<=[。！？])\s*/u,
      ),
    }));
  const length = () => countWords(scenes.map((s) => s.narration).join(" "));
  while (length() > target) {
    const next = cuts
      .filter(
        (c) =>
          c.lines.length > 1 &&
          (!zh || c.lines.slice(0, -1).some(hasCjkCharacters)),
      )
      .sort(
        (a, b) => countWords(b.scene.narration) - countWords(a.scene.narration),
      )[0];
    if (!next) break;
    next.lines.pop();
    next.scene.narration = next.lines.join(" ");
    next.scene.durationInSeconds =
      estimateSpeakingDuration(countWords(next.scene.narration)) + 0.4;
  }
}

export function formatLesson(
  request: VideoRequest,
  script: Script,
  scenes: Scene[],
) {
  if (request.lesson === "quick")
    return practiceScenes(request, script, scenes);
  if (request.lesson === "ielts") {
    const memory = scenes.findIndex((s) => s.id === "memory");
    scenes.splice(memory, 0, ...examScenes(script));
  }
  const result = request.quiz
    ? practiceScenes(request, script, scenes)
    : scenes;
  if (request.lesson === "standard" || request.lesson === "ielts") {
    fitCopy(result, request);
    for (const [i, scene] of result.entries())
      scene.onScreenText.progressLabel = `${i + 1} / ${result.length}`;
  }
  return result;
}

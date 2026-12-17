import { fitText, measureText } from "@remotion/layout-utils";
import {
  AbsoluteFill,
  Img,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import type { Scene, SpokenWord } from "../../models/storyboard";
import { countdownAt } from "../../utils/duration";
import {
  activeIllustration,
  illustrationStarts,
} from "../../utils/illustrationTiming";
import { hasCjkCharacters } from "../../utils/text";
import { DictionaryStress } from "../components/DictionaryStress";
import { HighlightedText } from "../components/HighlightedText";
import { fontFamily } from "../font";

// 1080 × 1920 design grid: 76px left, 152px clear for the social rail.
const column = 852;
const face = `${fontFamily}, "PingFang SC", "Noto Sans CJK SC", sans-serif`;
const mint = "#7AF2D2";
const gold = "#FFD08A";
const paper = "#FAF9F4";

const singleLine = (
  text: string,
  maximum: number,
  width = column,
  letterSpacing = "-0.035em",
) => ({
  fontSize: Math.min(
    maximum,
    fitText({
      text,
      withinWidth: width - 8,
      fontFamily: face,
      fontWeight: 700,
      letterSpacing,
    }).fontSize,
  ),
  letterSpacing,
  whiteSpace: "nowrap",
});

// Measure real browser wrapping, including Chinese runs with no spaces.
const Copy: React.FC<{
  text: string;
  term?: string;
  size: number;
  height: number;
  width?: number;
  words?: SpokenWord[];
  timeMs?: number;
}> = ({ text, term = "", size, height, width = column, words, timeMs }) => {
  const layout = {
    whiteSpace: "normal",
    overflowWrap: "anywhere",
    ...(hasCjkCharacters(text) ? { textWrap: "balance" as const } : {}),
    lineHeight: "1.24",
  } as const;
  let fontSize = size;
  while (
    fontSize > 24 &&
    measureText({
      text,
      fontFamily: face,
      fontWeight: 700,
      fontSize,
      additionalStyles: { ...layout, width: `${width - 16}px` },
    }).height > height
  ) {
    fontSize -= 2;
  }
  return (
    <div style={{ ...layout, fontSize, width }}>
      <HighlightedText
        text={text}
        term={term}
        accentColor={gold}
        words={words}
        timeMs={timeMs}
      />
    </div>
  );
};

const Points: React.FC<{ scene: Scene; active: number }> = ({
  scene,
  active,
}) => {
  const { visual, onScreenText } = scene;
  const usage = scene.id === "usage";
  const contrast = scene.id === "contrast";
  const exercise = scene.id === "writing" || scene.id === "speaking";
  const fallback =
    onScreenText.subtitle || onScreenText.body || scene.narration;
  const items = visual.items?.length
    ? visual.items
    : usage && visual.nodes?.length
      ? visual.nodes.map(({ label, detail }) => ({
          title: label,
          body: detail,
        }))
      : [{ title: fallback }];
  const points = items.slice(0, 3);
  if (scene.id === "definition") {
    return (
      <div style={{ display: "grid", gap: 22 }}>
        {points.map(({ title, body }, i) => (
          <div
            key={i}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 22,
              color: i ? "#C3D5E5" : mint,
            }}
          >
            {i > 0 && (
              <div
                style={{
                  width: 12,
                  height: 12,
                  borderRadius: "50%",
                  background: gold,
                }}
              />
            )}
            <Copy
              text={body ? `${title} · ${body}` : title}
              term={visual.highlightTerm}
              size={i ? 45 : 72}
              height={i ? 84 : 150}
              width={i ? column - 36 : column}
            />
          </div>
        ))}
      </div>
    );
  }
  return (
    <div style={{ display: "grid", gap: 12 }}>
      {points.map(({ title, body }, i) => (
        <div
          key={i}
          style={{
            display: "flex",
            alignItems: "center",
            gap: 20,
            padding: "14px 20px",
            background: usage && i === active ? "#144640" : "#ffffff09",
            borderRadius: 20,
            boxShadow:
              usage && i === active ? `inset 5px 0 ${mint}` : undefined,
            color: usage && i !== active ? "#A1B5CB" : paper,
          }}
        >
          <span
            style={{
              width: 44,
              fontSize: 32,
              color:
                contrast && i === 1
                  ? gold
                  : usage && i !== active
                    ? "#8DA0B7"
                    : mint,
            }}
          >
            {contrast ? ["A", "B", "→"][i] : `0${i + 1}`}
          </span>
          <Copy
            text={body ? `${title} · ${body}` : title}
            term={usage && i !== active ? undefined : visual.highlightTerm}
            width={column - 104}
            height={
              exercise && points.length === 2 && i === 0
                ? 216
                : Math.floor(252 / points.length)
            }
            size={usage ? 49 : 44}
          />
        </div>
      ))}
    </div>
  );
};

export const IllustratedScene: React.FC<{ scene: Scene; images: string[] }> = ({
  scene,
  images,
}) => {
  const { fps, width } = useVideoConfig();
  const frame = useCurrentFrame();
  const seconds = frame / fps;
  const { id, onScreenText: text, visual } = scene;
  const question = scene.practice?.phase === "question";
  const clock = question ? countdownAt(scene, fps, frame) : null;
  const answer = scene.practice?.phase === "answer";
  const cover = id === "intro";
  const opening =
    cover && seconds < Math.min(3, scene.durationInSeconds * 0.55)
      ? text.opening
      : undefined;
  const closing = id === "memory" || (id === "outro" && !answer);
  const starts = visual.itemStarts ?? illustrationStarts(scene);
  const active = Math.min(2, activeIllustration(starts, seconds));
  const index = id === "examples" ? active : 0;
  const example = id === "examples" ? visual.items?.[index] : undefined;
  const recall =
    id === "outro" &&
    !answer &&
    seconds < Math.min(2.4, scene.durationInSeconds * 0.35);
  const chinese = hasCjkCharacters(scene.narration);
  const label = recall
    ? chinese
      ? "看图回忆"
      : "QUICK RECALL"
    : text.eyebrow || visual.highlightTerm?.toUpperCase() || "";
  const metadata = [text.pronunciation, text.partOfSpeech]
    .filter(Boolean)
    .join("   ·   ");
  const start = starts[index] ?? 0;
  const end =
    (example ? starts[index + 1] : undefined) ?? scene.durationInSeconds;
  const progress = Math.max(
    0,
    Math.min(1, (seconds - start) / Math.max(1 / fps, end - start)),
  );
  const zoom = scene.practice
    ? 1
    : 1.01 + (cover || closing ? 0.02 : 0.045) * progress;
  const [step, total] = (text.progressLabel ?? "1 / 7").split("/").map(Number);

  return (
    <AbsoluteFill
      style={{
        width: 1080,
        height: 1920,
        transform: `scale(${width / 1080})`,
        transformOrigin: "top left",
        background:
          "radial-gradient(ellipse at 15% 8%, #153649, transparent 54%), radial-gradient(ellipse at 95% 45%, #261E37, transparent 53%), #080F20",
        fontFamily: face,
        fontWeight: 700,
        lineHeight: 1.1,
        color: paper,
      }}
    >
      <div
        style={{
          margin: `${!images.length ? 440 : closing ? 210 : example ? 168 : 130}px 0 0 76px`,
          width: column,
          display: "grid",
          gap: cover || closing || example ? 48 : 32,
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 18,
            height: 40,
            color: mint,
          }}
        >
          <svg width={36} height={36} viewBox="0 0 36 36" fill={mint}>
            <path d="M16 0Q17 15 32 16Q17 17 16 32Q15 17 0 16Q15 15 16 0" />
            <circle cx={30} cy={30} r={4} fill={gold} />
          </svg>
          <div style={singleLine(label, 32, 430, "0.06em")}>{label}</div>
          <div
            style={{
              marginLeft: "auto",
              display: "flex",
              alignItems: "center",
              gap: total >= 9 ? 4 : 8,
            }}
          >
            {Array.from({ length: total }, (_, i) => (
              <div
                key={i}
                style={{
                  height: 7,
                  width: i + 1 === step ? 38 : 16,
                  borderRadius: 8,
                  background: i + 1 <= step ? mint : "#ffffff3b",
                }}
              />
            ))}
          </div>
          <div style={{ fontSize: 28, color: "#BACCE1", whiteSpace: "nowrap" }}>
            {text.progressLabel}
          </div>
        </div>

        {scene.practice && (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              height: 120,
            }}
          >
            <div
              style={{
                ...singleLine(text.subtitle!, 86, column - 144),
                color: answer ? gold : paper,
              }}
            >
              {text.subtitle}
            </div>
            <div
              style={{
                width: 112,
                height: 112,
                display: "grid",
                placeItems: "center",
                position: "relative",
                fontSize: 60,
                color: answer ? gold : mint,
              }}
            >
              <svg
                viewBox="0 0 112 112"
                style={{ position: "absolute", inset: 0 }}
                fill="none"
                strokeWidth={7}
              >
                <circle cx={56} cy={56} r={50} stroke="#ffffff1f" />
                <circle
                  cx={56}
                  cy={56}
                  r={50}
                  stroke="currentColor"
                  strokeLinecap="round"
                  pathLength={1}
                  strokeDasharray={`${clock?.fraction ?? 1} 1`}
                  transform="rotate(-90 56 56)"
                />
                {answer && (
                  <path
                    d="M32 56L49 73L81 39"
                    stroke="currentColor"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                )}
              </svg>
              {question && (clock?.number ?? "?")}
            </div>
          </div>
        )}
        {!closing && !scene.practice && (
          <div>
            <div style={singleLine(text.title, cover ? 184 : 78)}>
              {text.title}
            </div>
            {cover && metadata && (
              <div
                style={{
                  ...singleLine(metadata, 54, column - 64),
                  display: "flex",
                  gap: 32,
                  alignItems: "center",
                  marginTop: 20,
                  color: mint,
                }}
              >
                {text.pronunciation && (
                  <DictionaryStress ipa={text.pronunciation} />
                )}
                {text.partOfSpeech && (
                  <span
                    style={{
                      color: gold,
                      fontSize: "0.74em",
                      padding: "6px 20px",
                      borderRadius: 24,
                      background: "#FFD08A19",
                    }}
                  >
                    {text.partOfSpeech}
                  </span>
                )}
              </div>
            )}
          </div>
        )}

        {images[index] && (
          <div
            style={{
              height: 568,
              borderRadius: 40,
              overflow: "hidden",
              boxShadow: "0 22px 54px #02081766, 0 0 0 2px #FFFFFF26",
            }}
          >
            <Img
              key={images[index]}
              src={staticFile(images[index])}
              style={{
                width: "100%",
                height: "100%",
                objectFit: "cover",
                transform: `scale(${zoom}) translateX(${(cover || closing || scene.practice ? 0 : index === 1 ? -1 : 1) * progress * 1.2}%)`,
                transformOrigin: "50% 30%",
              }}
            />
          </div>
        )}

        {scene.practice && (
          <div style={{ display: "grid", gap: 34 }}>
            <Copy
              text={text.title}
              size={images.length ? 70 : 82}
              height={images.length ? 452 : 560}
              term={question ? "_____" : visual.highlightTerm}
              words={answer ? visual.items?.[0]?.words : undefined}
              timeMs={seconds * 1000}
            />
            {answer && text.body && (
              <div
                style={{
                  ...singleLine(text.body, 43, column - 64),
                  borderRadius: 24,
                  padding: "22px 32px",
                  background: mint,
                  color: "#092132",
                  textAlign: "center",
                  opacity: Math.min(
                    1,
                    Math.max(0, (seconds - scene.durationInSeconds * 0.52) * 4),
                  ),
                }}
              >
                {text.body}
              </div>
            )}
          </div>
        )}

        {cover && text.subtitle && (
          <div style={{ display: "grid", gap: 24 }}>
            <div
              style={{
                width: 84,
                height: 8,
                borderRadius: 10,
                background: opening ? mint : gold,
              }}
            />
            <Copy
              text={
                opening ||
                text.subtitle[0].toUpperCase() + text.subtitle.slice(1)
              }
              size={65}
              height={345}
            />
          </div>
        )}
        {example && (
          <div>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 14,
                marginBottom: 26,
                color: mint,
                fontSize: 34,
              }}
            >
              0{index + 1}
              {images.slice(0, 3).map((_, i) => (
                <div
                  key={i}
                  style={{
                    flex: 1,
                    height: 7,
                    borderRadius: 4,
                    background: i === index ? mint : "#32445A",
                  }}
                />
              ))}
            </div>
            <Copy
              text={example.title}
              term={visual.highlightTerm}
              words={example.words}
              timeMs={seconds * 1000}
              size={72}
              height={492}
            />
          </div>
        )}
        {closing && (
          <>
            <Copy
              text={
                recall
                  ? chinese
                    ? "还记得这个词吗？"
                    : "What’s the word?"
                  : text.title.replace(/"([^"]+)"/g, "“$1”")
              }
              term={visual.highlightTerm}
              size={78}
              height={446}
            />
            {id === "outro" && !recall && text.body && (
              <div
                style={{
                  ...singleLine(text.body, 46, column - 64),
                  padding: "24px 32px",
                  borderRadius: 24,
                  background: mint,
                  color: "#092132",
                  textAlign: "center",
                }}
              >
                {text.body}
              </div>
            )}
          </>
        )}
        {!cover && !closing && !example && !scene.practice && (
          <Points scene={scene} active={active} />
        )}
      </div>
    </AbsoluteFill>
  );
};

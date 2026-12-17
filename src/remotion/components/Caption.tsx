import {
  AbsoluteFill,
  Interactive,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import type { CaptionCue } from "../../models/storyboard";
import { fontFamily } from "../font";
import { HighlightedText } from "./HighlightedText";
import { measureText } from "@remotion/layout-utils";

export const Caption: React.FC<{
  readonly cues: CaptionCue[];
  readonly highlightTerm: string;
  readonly illustrated?: boolean;
}> = ({ cues, highlightTerm, illustrated }) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const isPortrait = height > width;
  const timeMs = (frame / fps) * 1000;
  const cue = cues.find(
    (item) => timeMs >= item.startMs && timeMs < item.endMs,
  );

  if (!cue) {
    return null;
  }

  if (illustrated) {
    const layout = {
      whiteSpace: "normal",
      overflowWrap: "anywhere",
      lineHeight: "1.22",
    } as const;
    let fontSize = 42;
    while (
      fontSize > 26 &&
      measureText({
        text: cue.text,
        fontFamily,
        fontSize,
        fontWeight: 700,
        additionalStyles: { ...layout, width: "824px" },
      }).height > 204
    )
      fontSize -= 2;
    return (
      <div
        style={{
          position: "absolute",
          left: (76 * width) / 1080,
          top: (1380 * width) / 1080,
          width: 852,
          borderTop: "2px solid #ffffff24",
          paddingTop: 24,
          color: "#D7E3EF",
          ...layout,
          fontSize,
          fontFamily,
          fontWeight: 700,
          transform: `scale(${width / 1080})`,
          transformOrigin: "top left",
        }}
      >
        <HighlightedText
          text={cue.text}
          term={highlightTerm}
          accentColor="#7AF2D2"
          words={cue.words}
          timeMs={timeMs}
        />
      </div>
    );
  }

  return (
    <AbsoluteFill
      style={{
        justifyContent: "flex-end",
        alignItems: "center",
        paddingBottom: isPortrait ? 190 : 110,
        pointerEvents: "none",
      }}
    >
      <Interactive.Div
        name="Caption"
        style={{
          fontFamily,
          fontSize: isPortrait ? 46 : 54,
          fontWeight: 800,
          color: "#F8FAFC",
          textAlign: "center",
          lineHeight: 1.2,
          maxWidth: isPortrait ? 860 : 1280,
          padding: isPortrait ? "20px 30px" : "18px 30px",
          borderRadius: 20,
          backgroundColor: "rgba(10, 14, 26, 0.72)",
          textShadow: "0 2px 16px rgba(0, 0, 0, 0.45)",
        }}
      >
        <HighlightedText
          text={cue.text}
          term={highlightTerm}
          words={cue.words}
          timeMs={timeMs}
        />
      </Interactive.Div>
    </AbsoluteFill>
  );
};

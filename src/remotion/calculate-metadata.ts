import type { CalculateMetadataFunction } from "remotion";
import type { AIVideoProps } from "../models/video";
import { getStoryboardDurationInFrames } from "../utils/duration";
import { loadStoryboard } from "../utils/storyboard";

export const calculateAIVideoMetadata: CalculateMetadataFunction<
  AIVideoProps
> = ({ props }) => {
  const storyboard = loadStoryboard(props.storyboard);

  return {
    props: { ...props, storyboard },
    durationInFrames: getStoryboardDurationInFrames(storyboard),
    fps: storyboard.fps,
    width: storyboard.width,
    height: storyboard.height,
    defaultOutName: "phase1",
  };
};

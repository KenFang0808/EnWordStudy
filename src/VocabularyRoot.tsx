import "./index.css";
import { Composition } from "remotion";
import { aiVideoPropsSchema } from "./models/video";
import { calculateAIVideoMetadata } from "./remotion/calculate-metadata";
import { AIVideo } from "./remotion/Video";

export const VocabularyRoot: React.FC = () => {
  return (
    <Composition
      id="AIVideo"
      component={AIVideo}
      schema={aiVideoPropsSchema}
      defaultProps={{ showCaptions: true }}
      calculateMetadata={calculateAIVideoMetadata}
    />
  );
};

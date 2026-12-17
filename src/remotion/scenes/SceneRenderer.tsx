import { useVideoConfig } from "remotion";
import type { Scene } from "../../models/storyboard";
import { ContentScene } from "./ContentScene";
import { DiagramScene } from "./DiagramScene";
import { IllustratedScene } from "./IllustratedScene";
import { IntroScene } from "./IntroScene";
import { ListScene } from "./ListScene";
import { OutroScene } from "./OutroScene";
import { QuoteScene } from "./QuoteScene";

export const SceneRenderer: React.FC<{
  readonly scene: Scene;
}> = ({ scene }) => {
  const { width, height } = useVideoConfig();
  const { images, items } = scene.visual;
  if (scene.practice)
    return <IllustratedScene scene={scene} images={images ?? []} />;
  const count = scene.id === "examples" ? (items?.length ?? 0) : 1;
  if (
    width * 16 === height * 9 &&
    count > 0 &&
    count <= 3 &&
    images &&
    images.length >= count &&
    images.slice(0, count).every((path) => path.trim()) &&
    (count === 1 || (items?.length ?? 0) >= count)
  ) {
    return <IllustratedScene scene={scene} images={images} />;
  }

  switch (scene.type) {
    case "intro":
      return <IntroScene scene={scene} />;
    case "content":
      return <ContentScene scene={scene} />;
    case "diagram":
      return <DiagramScene scene={scene} />;
    case "list":
      return <ListScene scene={scene} />;
    case "quote":
      return <QuoteScene scene={scene} />;
    case "outro":
      return <OutroScene scene={scene} />;
    default: {
      const unexpected: never = scene.type;
      throw new Error(`Unsupported scene type: ${String(unexpected)}`);
    }
  }
};

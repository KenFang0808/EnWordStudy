// Optional integration check on a workstation with Remotion and a local
// English lesson. No API, TTS, Studio snapshot or final-output writes.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { generateScript } from "../src/agents/scriptAgent.ts";
import { generateStoryboard } from "../src/agents/storyboardAgent.ts";
import { applyVisuals } from "../src/agents/visualAgent.ts";
import { generateCaptions } from "../src/agents/captionAgent.ts";
import { validateInput } from "../src/pipeline/validateInput.ts";
import { remotion, renderProps } from "../src/pipeline/render.ts";
import { getSceneStartSeconds } from "../src/utils/duration.ts";

const request = validateInput({ topic: "ambivalence", language: "en" });
const script = await generateScript(request, { offline: true });
const board = generateCaptions(
  applyVisuals(generateStoryboard(request, script)),
);
const dir = mkdtempSync(resolve("data/render-test-"));
const assets = join(dir, "assets");
const props = join(dir, "props.json");

try {
  mkdirSync(assets);
  execFileSync("ffmpeg", [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "testsrc=s=600x400",
    "-frames:v",
    "1",
    join(assets, "test.png"),
  ]);
  const starts = getSceneStartSeconds(board);
  const still = (scene, frame) => {
    const file = join(dir, `${scene}.png`);
    execFileSync(
      remotion,
      [
        "still",
        "AIVideo",
        file,
        `--props=${props}`,
        `--public-dir=${assets}`,
        `--frame=${frame}`,
      ],
      { stdio: "inherit" },
    );
    const dimensions = execFileSync(
      "ffprobe",
      [
        "-v",
        "error",
        "-show_entries",
        "stream=width,height",
        "-of",
        "csv=p=0",
        file,
      ],
      { encoding: "utf8" },
    );
    if (dimensions.trim() !== "1080,1920")
      throw new Error(`${scene}: unexpected size ${dimensions}`);
  };
  writeFileSync(props, JSON.stringify(renderProps(board, "public/demo")));
  still("classic", 0);
  for (const scene of board.scenes) {
    scene.visual.images = Array(scene.id === "examples" ? 3 : 1).fill(
      "demo/test.png",
    );
  }
  writeFileSync(props, JSON.stringify(renderProps(board, "public/demo")));
  for (const [i, scene] of board.scenes.entries()) {
    still(scene.id, i === 0 ? 0 : Math.round((starts[i] + 1) * board.fps));
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}

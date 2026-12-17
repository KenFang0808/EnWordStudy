import { spawnSync } from "node:child_process";
import { linkSync, mkdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { runQa, validateStoryboard } from "../agents/qaAgent.ts";
import type { Storyboard } from "../models/storyboard.ts";
import { PATHS } from "../utils/assets.ts";
import { getStoryboardDurationInFrames } from "../utils/duration.ts";
import { nextFinalOutputPath } from "../utils/outputName.ts";
import { writeJson } from "../utils/writeJson.ts";
import type { PipelineState } from "./pipelineState.ts";

export const remotion = resolve("node_modules/.bin/remotion");

// Every media path must belong to the snapshot. Give Remotion only that
// directory so it doesn't copy the entire archive for each still.
export function renderProps(storyboard: Storyboard, mediaDir: string) {
  const prefix = mediaDir.replace(/^public\//, "") + "/";
  function local(path: string) {
    if (
      !path.startsWith(prefix) ||
      !/^[\w-]+\.(mp3|png)$/.test(path.slice(prefix.length))
    ) {
      throw new Error(`Asset outside this run: ${path}`);
    }
    return path.slice(prefix.length);
  }
  return {
    showCaptions: true,
    storyboard: {
      ...storyboard,
      musicFile: storyboard.musicFile && local(storyboard.musicFile),
      voiceoverFile:
        storyboard.voiceoverFile && local(storyboard.voiceoverFile),
      scenes: storyboard.scenes.map((scene) => ({
        ...scene,
        voiceoverFile: scene.voiceoverFile && local(scene.voiceoverFile),
        visual: { ...scene.visual, images: scene.visual.images?.map(local) },
      })),
    },
  };
}

export function prepareRenderer(
  storyboard: Storyboard,
  runDir: string,
  mediaDir: string,
) {
  const propsFile = join(runDir, "props.json");
  writeJson(propsFile, renderProps(storyboard, mediaDir));
  return (mode: "still" | "render", output: string, ...args: string[]) => {
    const command = [
      mode,
      "AIVideo",
      output,
      `--props=${resolve(propsFile)}`,
      `--public-dir=${resolve(mediaDir)}`,
      "--timeout=90000",
      ...args,
    ];
    for (let attempt = 0; ; attempt++) {
      const result = spawnSync(remotion, command, {
        stdio: ["ignore", "inherit", "pipe"],
        encoding: "utf8",
        maxBuffer: 8 * 1024 * 1024,
      });
      if (result.error) throw result.error;
      if (result.stderr) console.error(result.stderr.trimEnd());
      if (result.status === 0) return;
      // Chrome's startup deadline is independent of the per-frame timeout.
      // Retry only before rendering starts, never replay TTS or a partial movie.
      if (
        attempt === 0 &&
        !result.signal &&
        /Timed out after \d+ ms while trying to connect to the browser!/.test(
          result.stderr,
        )
      ) {
        console.warn("Remotion: retrying browser startup once.");
        continue;
      }
      throw new Error(
        `Remotion ${mode} failed (${result.signal ?? result.status}).`,
      );
    }
  };
}

export function renderVideo(
  state: PipelineState,
  runDir: string,
  mediaDir: string,
  stem: string,
  stage: (name: PipelineState["stage"]) => void,
) {
  const { storyboard } = state;
  if (!storyboard) throw new Error("No storyboard to render.");
  validateStoryboard(storyboard);
  const run = prepareRenderer(storyboard, runDir, mediaDir);
  stage("preview");
  const frames = getStoryboardDurationInFrames(storyboard);
  for (const frame of [0, Math.floor(frames / 2), frames - 30]) {
    const output = join(runDir, `preview-${frame}.png`);
    run("still", output, `--frame=${frame}`);
    state.previewFrames.push(output);
  }
  stage("qa");
  runQa(state, "pre-render");
  stage("render");
  mkdirSync(PATHS.finalDir, { recursive: true });
  const temp = join(PATHS.finalDir, `.${runDir.split("/").pop()}.mp4`);
  try {
    run("render", temp);
    state.outputPath = temp;
    runQa(state, "post-render");
    const output = nextFinalOutputPath(stem);
    // Publish atomically, never replacing an existing version.
    linkSync(temp, output);
    state.outputPath = output;
    return output;
  } finally {
    rmSync(temp, { force: true });
  }
}

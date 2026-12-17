import { spawn, spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

export type IndexTtsConfig = {
  root: string;
  python: string;
  modelDir: string;
  voice: string;
  device: string;
  durationFactor: number;
};

type Scene = { id: string; text: string; outputPath: string };
type Job = { id: string; text: string; cachePath: string };

const worker = fileURLToPath(
  new URL("../../scripts/index_tts_worker.py", import.meta.url),
);
const hash = (input: string | Buffer) =>
  createHash("sha256").update(input).digest("hex");

async function publish(path: string, data: Buffer | string) {
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(tmp, data);
    await rename(tmp, path);
  } finally {
    await rm(tmp, { force: true });
  }
}

// Hash weights once, not on every video. A replaced or edited checkpoint
// invalidates its memo even if its size and modification time are preserved.
async function checkpointHash(path: string, cache: string) {
  const info = await stat(path, { bigint: true });
  if (info.size <= 1024 * 1024) return hash(await readFile(path));
  const stamp = hash(
    `${path}:${info.ino}:${info.size}:${info.mtimeNs}:${info.ctimeNs}`,
  );
  const memo = join(cache, "models", stamp);
  const saved = await readFile(memo, "utf8").catch(() => "");
  if (/^[0-9a-f]{64}$/.test(saved)) return saved;

  const sum = createHash("sha256");
  const stream = createReadStream(path, { highWaterMark: 1024 * 1024 });
  for await (const chunk of stream) sum.update(chunk);
  const digest = sum.digest("hex");
  await publish(memo, digest);
  return digest;
}

async function modelHash(modelDir: string, cache: string) {
  const files = (await readdir(modelDir, { recursive: true }))
    .filter(
      (name) =>
        !name.startsWith(".") &&
        !name.includes("/.") &&
        /\.(pth|pt|bin|safetensors|tiktoken|ya?ml|json)$/.test(name),
    )
    .sort();
  const model = createHash("sha256");
  for (const name of files) {
    const digest = await checkpointHash(join(modelDir, name), cache);
    model.update(JSON.stringify([name, digest]));
  }
  return model.digest("hex");
}

async function cachedAudio(path: string) {
  // The worker commits SHA-256(key + MP3) and the MP3 in one rename. Treat
  // swapped entries and truncated but still playable audio as misses.
  const entry = await readFile(path).catch((err: NodeJS.ErrnoException) => {
    if (err.code !== "ENOENT") throw err;
  });
  if (!entry || entry.length <= 32) return;
  const audio = entry.subarray(32);
  const digest = createHash("sha256")
    .update(basename(path, ".audio"))
    .update(audio)
    .digest();
  if (digest.equals(entry.subarray(0, 32))) return audio;
}

function startWorker(python: string, cache: string, tmp: string, key: string) {
  const child = spawn(python, ["-B", worker], {
    cwd: tmp,
    env: {
      ...process.env,
      PYTHONUTF8: "1",
      TMPDIR: tmp,
      NUMBA_CACHE_DIR: join(cache, "numba"),
      XDG_CACHE_HOME: join(cache, "runtime"),
      HF_HUB_OFFLINE: "1",
    },
    stdio: ["pipe", "ignore", "pipe", "pipe"],
  });
  let error = "";
  let pending:
    | { resolve: () => void; reject: (reason: Error) => void }
    | undefined;
  let stopped = false;
  const { stdin, stderr } = child;
  const ack = child.stdio[3];
  if (!stdin || !stderr || !ack) {
    child.kill();
    throw new Error("Unable to open IndexTTS worker pipes.");
  }
  createInterface({ input: stderr }).on("line", (line) => {
    error = `${error}\n${line}`.slice(-4096);
    if (line.startsWith("[IndexTTS] ")) console.log(line);
  });
  // One byte on the dedicated descriptor completes one serial request.
  ack.on("data", () => {
    pending?.resolve();
    pending = undefined;
  });
  child.on("error", (err) => {
    error = err.message;
  });
  stdin.on("error", (err) => {
    error += err.message;
  });
  const closed = new Promise<void>((done) => {
    child.once("close", (code, signal) => {
      stopped = true;
      pending?.reject(
        new Error(`IndexTTS failed (${signal ?? code}): ${error.trim()}`),
      );
      pending = undefined;
      done();
    });
  });
  return {
    key,
    get stopped() {
      return stopped || child.exitCode !== null || child.signalCode !== null;
    },
    send(config: IndexTtsConfig, language: string, jobs: Job[]) {
      return new Promise<void>((resolve, reject) => {
        pending = { resolve, reject };
        stdin.write(`${JSON.stringify({ config, language, jobs })}\n`);
      });
    },
    async close() {
      stdin.end();
      const timer = setTimeout(() => child.kill("SIGKILL"), 10_000);
      try {
        await closed;
      } finally {
        clearTimeout(timer);
        await rm(tmp, { recursive: true, force: true });
      }
    },
  };
}

// Process RSS misses compressed and GPU memory on Apple Silicon. Consult
// the kernel's pressure level, and retain the old behavior if unavailable.
function systemMemoryPressure() {
  if (process.platform !== "darwin") return undefined;
  const probe = spawnSync(
    "/usr/sbin/sysctl",
    ["-n", "kern.memorystatus_vm_pressure_level"],
    {
      encoding: "utf8",
      timeout: 1500,
    },
  );
  return probe.status === 0 ? Number(probe.stdout) : undefined;
}

// Owned by one CLI queue, never a global daemon. Do not keep a failed
// model alive: subsequent words get a fresh worker and reuse finished audio.
export class IndexTtsSession {
  private active?: ReturnType<typeof startWorker>;
  private busy = false;

  async beforeRender(readPressure = systemMemoryPressure) {
    if (!this.active) return;
    const pressure = readPressure();
    if (pressure !== 2 && pressure !== 4) return;
    console.warn(
      `[IndexTTS] Memory pressure ${pressure}; releasing model before render.`,
    );
    await this.close();
  }

  async close() {
    const active = this.active;
    this.active = undefined;
    await active?.close();
  }

  async run(
    config: IndexTtsConfig,
    language: string,
    jobs: Job[],
    cache: string,
    key: string,
  ) {
    if (this.busy) throw new Error("IndexTTS session requires a serial queue.");
    this.busy = true;
    try {
      if (this.active?.key !== key || this.active.stopped) {
        await this.close();
        const tmp = await mkdtemp(join(cache, "work-"));
        try {
          this.active = startWorker(config.python, cache, tmp, key);
        } catch (error) {
          await rm(tmp, { recursive: true, force: true });
          throw error;
        }
      } else {
        console.log("[IndexTTS] Reusing loaded model.");
      }
      await this.active.send(config, language, jobs);
    } catch (error) {
      await this.close();
      throw error;
    } finally {
      this.busy = false;
    }
  }
}

// Exercise the same Python environment, weights and device as a real
// cache miss, without invoking inference or touching scene cache entries.
export async function checkIndexModel(config: IndexTtsConfig) {
  const cache = resolve("data/cache/index-tts");
  await mkdir(cache, { recursive: true });
  const probe = new IndexTtsSession();
  try {
    await probe.run(config, "EN", [], cache, "model-check");
  } finally {
    await probe.close();
  }
}

export async function synthesizeIndexScenes(
  config: IndexTtsConfig,
  language: string,
  scenes: Scene[],
  refresh?: string,
  session?: IndexTtsSession,
): Promise<void> {
  if (
    refresh !== undefined &&
    refresh !== "all" &&
    !scenes.some((s) => s.id === refresh)
  ) {
    throw new Error(`Unknown IndexTTS refresh scene: ${refresh}`);
  }
  if (!scenes.length) return;
  if (!(config.durationFactor >= 0.5 && config.durationFactor <= 2)) {
    throw new Error("IndexTTS durationFactor must be between 0.5 and 2");
  }
  for (const scene of scenes) {
    if (
      !scene.text.trim() ||
      !isAbsolute(scene.outputPath) ||
      !/\.mp3$/i.test(scene.outputPath)
    ) {
      throw new Error(
        `IndexTTS scene ${scene.id} requires text and an absolute MP3 output path`,
      );
    }
  }

  const cache = resolve("data/cache/index-tts");
  const root = resolve(config.root);
  const modelDir = resolve(root, config.modelDir);
  let voice = resolve(root, config.voice);
  if ((await stat(voice)).isDirectory()) voice = join(voice, "prompt.wav");
  const identity = {
    version: 1,
    runtime: hash(await readFile(join(root, "indextts/infer_v2_5.py"))),
    model: await modelHash(modelDir, cache),
    voice: hash(await readFile(voice)),
    device: config.device,
  };
  const inputs = hash(
    JSON.stringify({
      ...identity,
      duration: config.durationFactor,
      language,
    }),
  );
  await mkdir(cache, { recursive: true });
  const misses = new Map<string, Scene[]>();
  for (const scene of scenes) {
    const path = join(cache, `${hash(inputs + scene.text)}.audio`);
    const audio =
      refresh === "all" || refresh === scene.id
        ? undefined
        : await cachedAudio(path);
    if (audio) await publish(scene.outputPath, audio);
    else misses.set(path, [...(misses.get(path) ?? []), scene]);
  }
  console.log(
    `IndexTTS: ${scenes.length} scenes, ${misses.size} distinct synthesis requests.`,
  );
  if (!misses.size) return;

  const jobs = Array.from(misses, ([cachePath, [{ id, text }]]) => ({
    cachePath,
    id,
    text,
  }));
  const python = config.python.includes("/")
    ? resolve(root, config.python)
    : config.python;
  // IndexTTS caches speaker embeddings by path, so also invalidate when
  // the prompt is replaced in place. Speed and language are per inference.
  const key = hash(
    JSON.stringify([cache, root, modelDir, python, voice, identity]),
  );
  const runner = session ?? new IndexTtsSession();
  try {
    await runner.run(
      { ...config, root, modelDir, voice, python },
      language,
      jobs,
      cache,
      key,
    );
  } finally {
    if (!session) await runner.close();
  }
  for (const [path, pending] of misses) {
    const audio = await cachedAudio(path);
    if (!audio)
      throw new Error(`Missing or invalid IndexTTS audio for ${pending[0].id}`);
    for (const scene of pending) await publish(scene.outputPath, audio);
  }
}

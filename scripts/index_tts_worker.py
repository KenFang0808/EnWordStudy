"""Process a serial queue of lesson requests. EOF releases the model."""

import hashlib
import json
import os
import resource
import subprocess
import sys
from pathlib import Path
from time import monotonic


def load_model(config):
    model_dir = Path(config["modelDir"])
    sys.path.insert(0, config["root"])
    hf_cache = str(model_dir / "hf_cache")
    os.environ["HF_HUB_CACHE"] = hf_cache
    from indextts.infer_v2_5 import IndexTTS2

    # infer_v2_5 overrides this at import time.
    os.environ["HF_HUB_CACHE"] = hf_cache
    return IndexTTS2(
        cfg_path=str(model_dir / "config.yaml"),
        model_dir=str(model_dir),
        device=config["device"],
        use_bf16=config["device"].split(":")[0] not in ("cpu", "mps"),
        use_cuda_kernel=None,
        use_deepspeed=False,
        use_accel=False,
        use_torch_compile=False,
        use_qwen_emo=False,
    )


def encode_scene(model, config, language, job):
    wav = Path.cwd() / "scene.wav"
    wav.unlink(missing_ok=True)
    model.infer(
        spk_audio_prompt=config["voice"],
        text=job["text"],
        lang=language,
        output_path=str(wav),
        verbose=False,
        duration_factor=config["durationFactor"],
        text_normalization=True,
    )
    subprocess.run(
        [
            "ffmpeg", "-nostdin", "-v", "error", "-xerror", "-y", "-i", str(wav),
            "-ar", "44100", "-ac", "1", "-b:a", "128k", "-abort_on", "empty_output",
            "scene.mp3",
        ],
        check=True,
    )
    # Never replace a good cache entry with a decodable but silent MP3.
    probe = subprocess.run(
        [
            "ffmpeg", "-nostdin", "-nostats", "-v", "info", "-xerror", "-f", "mp3",
            "-i", "scene.mp3", "-abort_on", "empty_output",
            "-af", "volumedetect", "-f", "null", "-",
        ],
        check=True,
        stderr=subprocess.PIPE,
        text=True,
    )
    for line in probe.stderr.splitlines():
        if "max_volume:" in line:
            return float(line.split("max_volume:")[1].split()[0])
    raise RuntimeError("Cannot measure audio peak")


def synthesize(model, config, language, job):
    if encode_scene(model, config, language, job) <= -60:
        print(f"[IndexTTS] {job['id']} silent; retrying once", file=sys.stderr, flush=True)
        if encode_scene(model, config, language, job) <= -60:
            raise RuntimeError("silent audio after retry")
    audio = Path("scene.mp3").read_bytes()
    # Publish each checksummed MP3 before starting the next scene, so a later
    # failure or interruption does not invalidate already completed work.
    target = Path(job["cachePath"])
    digest = hashlib.sha256(target.stem.encode("ascii") + audio).digest()
    entry = Path("scene.tmp")
    entry.write_bytes(digest + audio)
    entry.replace(target)


def main():
    model = None
    for line in sys.stdin:
        request = json.loads(line)
        config = request["config"]
        if model is None:
            start = monotonic()
            print("[IndexTTS] Loading model...", file=sys.stderr, flush=True)
            model = load_model(config)
            print(f"[IndexTTS] Model ready in {monotonic() - start:.1f}s", file=sys.stderr, flush=True)
        for job in request["jobs"]:
            try:
                start = monotonic()
                synthesize(model, config, request["language"], job)
                print(f"[IndexTTS] {job['id']} ready in {monotonic() - start:.1f}s", file=sys.stderr, flush=True)
            except Exception as exc:
                raise RuntimeError(f"IndexTTS scene {job['id']}: {exc}") from exc
        peak = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
        peak_mib = peak / (1024**2 if sys.platform == "darwin" else 1024)
        print(f"[IndexTTS] Worker peak RSS: {peak_mib:.0f} MiB", file=sys.stderr, flush=True)
        # stdout/stderr can contain arbitrary model logs. Acknowledge only
        # after every cache entry for this lesson has been published.
        os.write(3, b"\x01")


if __name__ == "__main__":
    main()

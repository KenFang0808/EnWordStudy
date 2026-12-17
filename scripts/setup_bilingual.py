"""Explicit one-time download. The video pipeline itself does not fetch models."""
import hashlib
from pathlib import Path
import subprocess
import tempfile

ROOT = Path("data/tools/bilingual/sensevoice")
VERSION = "2365baeacb507f821a0c8120fcee3d484dba7a07"
BASE = "https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17"
FILES = {
    "tokens.txt": "2cfc92fc2ff26aaa690b7c01fd96b41109413881",
    "LICENSE": "b5aafcccf5cfd5f7293c710bd6588dc6544eef2b",
    "model.int8.onnx": "c71f0ce00bec95b07744e116345e33d8cbbe08cef896382cf907bf4b51a2cd51",
}


def matches(path, expected):
    if not path.is_file():
        return False
    # LFS files use SHA-256; metadata files use the published Git blob ID.
    digest = (
        hashlib.sha256()
        if len(expected) == 64
        else hashlib.sha1(f"blob {path.stat().st_size}\0".encode())
    )
    with path.open("rb") as handle:
        for block in iter(lambda: handle.read(1024**2), b""):
            digest.update(block)
    return digest.hexdigest() == expected


if __name__ == "__main__":
    ROOT.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=ROOT) as tmp:
        for name, expected in FILES.items():
            target = ROOT / name
            if matches(target, expected):
                continue
            download = Path(tmp) / name
            subprocess.run(
                [
                    "curl",
                    "-fsSL",
                    "--retry",
                    "2",
                    "--max-time",
                    "300",
                    f"{BASE}/resolve/{VERSION}/{name}",
                    "-o",
                    str(download),
                ],
                check=True,
            )
            if not matches(download, expected):
                raise ValueError(f"Unexpected digest for {name}")
            download.replace(target)
            print(f"Verified {name}", flush=True)

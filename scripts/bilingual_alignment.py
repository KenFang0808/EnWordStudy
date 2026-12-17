"""Local Chinese/English subtitle alignment. Uses the pinned SenseVoice CTC export."""

import json
from pathlib import Path
import re
import subprocess
import sys

TOOLS = Path("data/tools/bilingual")
sys.path.insert(0, str(TOOLS.resolve()))
MODEL = TOOLS / "sensevoice"
TOKEN = re.compile(r"[a-z]+(?:'[a-z]+)*|[\u3400-\u9fff\uf900-\ufaff]")


def words(text):
    text = re.sub(r"<([A-Za-z]+)\|[^<>]+>", r"\1", text).replace("’", "'").lower()
    if re.search(r"[\w<>|]", TOKEN.sub("", text)):
        raise ValueError(
            "Spell out numbers and unsupported symbols for bilingual speech"
        )
    result = TOKEN.findall(text)
    if not result:
        raise ValueError("No spoken words")
    return result


class AcousticModel:
    def __init__(self):
        import numpy as np
        import onnxruntime as ort
        import kaldi_native_fbank as knf

        self.knf = knf
        self.symbols = [
            row.rsplit(" ", 1)[0]
            for row in (MODEL / "tokens.txt").read_text().splitlines()
        ]
        self.vocab = {symbol: i for i, symbol in enumerate(self.symbols)}
        options = ort.SessionOptions()
        options.intra_op_num_threads = 2
        self.model = ort.InferenceSession(
            str(MODEL / "model.int8.onnx"),
            sess_options=options,
            providers=["CPUExecutionProvider"],
        )
        meta = self.model.get_modelmeta().custom_metadata_map
        self.shift = int(meta["lfr_window_shift"])
        self.window = int(meta["lfr_window_size"])
        self.mean = np.fromstring(meta["neg_mean"], sep=",", dtype=np.float32)
        self.scale = np.fromstring(meta["inv_stddev"], sep=",", dtype=np.float32)
        self.language = int(meta["lang_zh"])
        self.normalization = int(meta["without_itn"])

    def logits(self, pcm):
        import numpy as np

        options = self.knf.FbankOptions()
        options.frame_opts.window_type = "hamming"
        options.frame_opts.dither = 0
        options.mel_opts.num_bins = 80
        extractor = self.knf.OnlineFbank(options)
        samples = np.frombuffer(pcm, dtype="<i2").astype(np.float32)
        if not len(samples) or np.max(np.abs(samples)) <= 32:
            raise ValueError("Silent or empty audio")
        extractor.accept_waveform(16000, samples.tolist())
        frames = np.array(
            [extractor.get_frame(i) for i in range(extractor.num_frames_ready)]
        )
        if not len(frames):
            raise ValueError("Audio too short")
        # Stack seven adjacent frames every six 10ms steps, padding the edges.
        centers = np.arange(0, len(frames), self.shift)[:, None]
        indices = centers + np.arange(self.window) - self.window // 2
        stacked = frames[indices.clip(0, len(frames) - 1)].reshape(len(centers), -1)
        x = (stacked + self.mean) * self.scale
        inputs = {
            "x": x[None],
            "x_length": np.array([len(x)], np.int32),
            "language": np.array([self.language], np.int32),
            "text_norm": np.array([self.normalization], np.int32),
        }
        # The four query positions carry language/event/emotion/normalization.
        return self.model.run(["logits"], inputs)[0][0, 4:]


def encode(text, vocab):
    units = words(text)
    ids, owners = [], []
    for i, word in enumerate(units):
        rest = "▁" + word if word.isascii() else word
        while rest:
            piece = next(
                (rest[:n] for n in range(len(rest), 0, -1) if rest[:n] in vocab), None
            )
            if not piece:
                raise ValueError(f"No model token for {word}")
            ids.append(vocab[piece])
            owners.append(i)
            rest = rest[len(piece) :]
    return units, ids, owners


def force_path(logits, ids):
    """CTC Viterbi. A repeated label must traverse an intervening blank."""
    import numpy as np

    labels = np.zeros(2 * len(ids) + 1, np.int32)
    labels[1::2] = ids
    scores = np.full(len(labels), -np.inf)
    scores[0] = 0
    skip = (labels != 0) & (labels != np.roll(labels, 2))
    skip[:2] = False
    trace = np.zeros((len(logits), len(labels)), np.uint8)
    for frame, row in enumerate(logits[:, labels]):
        moves = np.stack([scores, np.roll(scores, 1), np.roll(scores, 2)])
        moves[1, 0] = -np.inf
        moves[2, ~skip] = -np.inf
        trace[frame] = moves.argmax(axis=0)
        scores = moves.max(axis=0) + row
    state = len(labels) - 2 + int(scores[-1] > scores[-2])
    if not np.isfinite(scores[state]):
        raise ValueError("Audio too short for transcript")
    path = []
    for frame in reversed(range(len(logits))):
        if state % 2:
            path.append((frame, state // 2))
        state -= int(trace[frame, state])
    return path[::-1]


def time_words(logits, encoded, step, length):
    units, ids, owners = encoded
    path = force_path(logits, ids)
    peaks = logits.argmax(axis=1)
    evidence = set()
    spans = [[] for _ in units]
    for frame, token in path:
        spans[owners[token]].append(frame * step)
        if peaks[frame] == ids[token]:
            evidence.add(owners[token])
    # A forced path exists even for unrelated recordings. Do not label an
    # entire scene as aligned if most units have no acoustic support.
    if len(evidence) < len(units) * 0.5:
        raise ValueError(
            f"Transcript mismatch: only {len(evidence)}/{len(units)} units anchored"
        )
    timings = []
    for i, (word, frames) in enumerate(zip(units, spans)):
        start = max(0, frames[0] - 2 * step)
        end = min(length, frames[-1] + 3 * step)
        if i:
            boundary = (spans[i - 1][-1] + frames[0]) // 2
            timings[-1]["endMs"] = min(timings[-1]["endMs"], boundary)
            start = max(start, boundary)
        timings.append(
            dict(word=word, startMs=start, endMs=end, anchored=i in evidence)
        )
    return dict(words=timings, targets=[], anchored=len(evidence), frameMs=step)


def run(items):
    model = AcousticModel()
    results = {}
    for item in items:
        try:
            encoded = encode(item["text"], model.vocab)
            if "file" not in item:
                continue
            cmd = ["ffmpeg", "-nostdin", "-v", "error", "-xerror"]
            if "offset" in item:
                cmd.extend(["-ss", str(item["offset"]), "-t", str(item["seconds"])])
            pcm = subprocess.check_output(
                cmd
                + [
                    "-i",
                    item["file"],
                    "-map",
                    "0:a:0",
                    "-ac",
                    "1",
                    "-ar",
                    "16000",
                    "-f",
                    "s16le",
                    "-",
                ]
            )
            results[item["id"]] = time_words(
                model.logits(pcm), encoded, 10 * model.shift, len(pcm) // 32
            )
        except (ValueError, RuntimeError) as err:
            raise ValueError(f"{item['id']}: {err}") from err
    return results


if __name__ == "__main__":
    try:
        print(json.dumps(run(json.load(sys.stdin)), ensure_ascii=False))
    except (ImportError, FileNotFoundError) as err:
        sys.exit(
            f"{err}. Install the bilingual dependencies and run python3 scripts/setup_bilingual.py"
        )
    except (ValueError, RuntimeError, subprocess.CalledProcessError) as err:
        sys.exit(f"Bilingual alignment failed: {err}")

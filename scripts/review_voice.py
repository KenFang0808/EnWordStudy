"""Offline review of an English IndexTTS take. Never synthesize or replace speech."""

import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import wave

sys.path.insert(0, str(Path("data/tools/speech-align").resolve()))

SCENES = ("intro", "definition", "usage", "examples", "contrast", "memory", "outro")
TOKEN = re.compile(r"<([a-z]+)\|([^<>]+)>|[a-z]+(?:'[a-z]+)*", re.I)
RATE = 16000
# Untagged context words absent from the bundled English dictionary.
CONTEXT = {
    "ielts": "AY EH L T S",
    "mindfulness": "M AY N D F AH L N AH S",
    "disrespectfully": "D IH S R IH S P EH K T F AH L IY",
    "overreactions": "OW V ER R IY AE K SH AH N Z",
    "wi": "W AY",
    "listener's": "L IH S AH N ER Z",
    "scrutinise": "S K R UW T AH N AY Z",
    "indispensably": "IH N D IH S P EH N S AH B L IY",
    "watchmaker": "W AA CH M EY K ER",
}
# Hypotheses for listening review, not an exhaustive error model. A competing
# phone may be a valid accent or coarticulation, particularly final voicing.
CONTRASTS = {
    "advocate": ["AE D V AH K AH T", "AE D V AH K EY T"],
    "profound": ["P R AH F OW N D", "P R AH F AH N D"],
    "exacerbate": [
        "IH K S AE S ER B EY T",
        "IH G Z AE S ER B AH T",
        "IH G Z AE S ER B EY D",
        "IH G Z AE S ER B EY",
    ],
}


def normalize(phones):
    # PocketSphinx's en-US acoustic model has no lexical stress dimension.
    return " ".join(re.sub(r"[012.]", "", phones).split())


def tokens(text):
    text = text.lower().replace("’", "'")
    remainder = TOKEN.sub("", text)
    if re.search(r"[\w<>|]", remainder):
        raise ValueError(
            "Unsupported text or pronunciation tag; expected English words"
        )
    return [
        (m[1] or m[0], m[2].upper() if m[2] else None) for m in TOKEN.finditer(text)
    ]


def hypotheses(decoder, word, hint):
    readings = [normalize(hint)]
    for i in range(1, 10):
        entry = decoder.lookup_word(word if i == 1 else f"{word}({i})")
        if not entry:
            break
        readings.append(entry)
    return list(dict.fromkeys(readings + CONTRASTS.get(word, [])))


def prepare_decoder(words, reverse=False):
    from pocketsphinx import Decoder

    decoder = Decoder(lm=None, bestpath=False, loglevel="ERROR", frate=100)
    sequence, variants = [], {}
    for i, (word, hint) in enumerate(words):
        if not hint:
            if not decoder.lookup_word(word) and word in CONTEXT:
                decoder.add_word(word, CONTEXT[word])
            if not decoder.lookup_word(word):
                raise ValueError(
                    f"Word missing from English alignment dictionary: {word}"
                )
            sequence.append(word)
            continue
        # A separate alias per occurrence lets e.g. noun and verb readings
        # compete independently in the same sentence.
        alias = f"lessonword{i}"
        choices = hypotheses(decoder, word, hint)
        variants[i] = choices
        ordered = reversed(choices) if reverse else choices
        for n, phones in enumerate(ordered, 1):
            decoder.add_word(alias if n == 1 else f"{alias}({n})", phones)
        sequence.append(alias)
    if not sequence:
        raise ValueError("No words to align")
    decoder.set_align_text(" ".join(sequence))
    return decoder, sequence, variants


def align(pcm, words, reverse=False):
    decoder, sequence, variants = prepare_decoder(words, reverse)

    def decode():
        decoder.start_utt()
        decoder.process_raw(pcm, full_utt=True)
        decoder.end_utt()

    decode()
    if not decoder.hyp():
        raise ValueError("No complete alignment")
    decoder.set_alignment()
    decode()
    timings, targets = [], []
    for item in decoder.get_alignment():
        if item.name.startswith(("<", "[")):
            continue
        i = len(timings)
        if i >= len(sequence) or item.name.split("(")[0] != sequence[i]:
            raise ValueError("Alignment diverged from transcript")
        word, hint = words[i]
        timing = dict(
            word=word, startMs=item.start * 10, endMs=(item.start + item.duration) * 10
        )
        timings.append(timing)
        if not hint:
            continue
        phones = [
            dict(phone=p.name, startMs=p.start * 10, endMs=(p.start + p.duration) * 10)
            for p in item
        ]
        selected = " ".join(p["phone"] for p in phones)
        if selected not in variants[i]:
            raise ValueError("Unexpected acoustic model phones")
        targets.append(
            dict(
                **timing,
                expected=hint,
                candidates=variants[i],
                selected=selected,
                phones=phones,
            )
        )
    if len(timings) != len(sequence):
        raise ValueError("Incomplete alignment")
    return timings, targets


def assess(pcm, text):
    words = tokens(text)
    timings, targets = align(pcm, words)
    if any(len(t["candidates"]) > 1 for t in targets):
        # A choice determined by insertion order is not usable evidence.
        _, other = align(pcm, words, reverse=True)
    else:
        other = targets
    for target, check in zip(targets, other):
        if len(target["candidates"]) == 1:
            result = "timing-only"
        elif target["selected"] != check["selected"]:
            result = "inconclusive"
        elif target["selected"] != normalize(target["expected"]):
            result = "review-alternative"
        else:
            result = "expected-preferred"
        target["result"] = result
    return dict(words=timings, targets=targets)


def analyze(source, text):
    pcm = subprocess.check_output(
        [
            "ffmpeg",
            "-nostdin",
            "-v",
            "error",
            "-xerror",
            "-i",
            str(source),
            "-ac",
            "1",
            "-ar",
            str(RATE),
            "-f",
            "s16le",
            "-",
        ]
    )
    if not pcm or max(map(abs, memoryview(pcm).cast("h"))) <= 32:
        raise ValueError(f"{source}: silent or empty audio")
    data = assess(pcm, text)
    data["audioSha256"] = hashlib.sha256(source.read_bytes()).hexdigest()
    return data


def review(run_id, scene, out):
    if not re.fullmatch("[a-z0-9-]+", run_id):
        raise ValueError("Expected a run ID, not a file path")
    root = Path("data/runs") / run_id
    status = json.loads((root / "status.json").read_text())
    if (
        status["id"] != run_id
        or status["mediaId"] != run_id
        or status["result"] not in ("completed", "preview")
        or (status.get("voice") or {}).get("provider") != "index-tts"
    ):
        raise ValueError("Use the original successful IndexTTS run ID")
    script = json.loads((root / "script.json").read_text())
    if script["language"] != "en":
        raise ValueError("Only --language en is supported by this acoustic model")
    speech = {
        s["id"]: s["text"] for s in json.loads((root / "speech.json").read_text())
    }
    available = ("intro",) if status["result"] == "preview" else SCENES
    if scene != "all" and scene not in available:
        raise ValueError("Preview runs contain only the intro")
    for name in available if scene == "all" else [scene]:
        source = Path("public/runs") / run_id / f"{name}.mp3"
        data = analyze(source, speech[name])
        data["scene"] = name
        print(f"{run_id} / {name}: {script['vocabulary']['pronunciation']}")
        for i, target in enumerate(data["targets"], 1):
            start, end = target["startMs"], target["endMs"]
            clip = f"{run_id}-{name}-{i}.wav"
            target["clip"] = clip
            # Keep a little context around stop consonants and alignment errors.
            begin = max(0, start - 80)
            subprocess.run(
                [
                    "ffmpeg",
                    "-nostdin",
                    "-v",
                    "error",
                    "-ss",
                    str(begin / 1000),
                    "-t",
                    str((end + 100 - begin) / 1000),
                    "-i",
                    str(source),
                    "-filter_complex",
                    "asplit[a][b];[a]apad=pad_dur=0.45[c];"
                    "[b]atempo=0.75[d];[c][d]concat=n=2:v=0:a=1",
                    "-ar",
                    "44100",
                    "-ac",
                    "1",
                    "-c:a",
                    "pcm_s16le",
                    str(out / clip),
                ],
                check=True,
            )
            print(
                f"  {target['word']} {start}–{end} ms: {target['result']} "
                f"({target['expected']} → {target['selected']})"
            )
        if not data["targets"]:
            print("  No tagged target; word timings only.")
        yield dict(
            runId=run_id,
            ipa=script["vocabulary"]["pronunciation"],
            voice=status["voice"],
            **data,
        )


def main():
    if sys.argv[1:] == ["--pipe"]:
        # Internal protocol. With no audio paths, preflight only the text/model.
        output = {}
        for item in json.load(sys.stdin):
            try:
                if "file" in item:
                    output[item["id"]] = analyze(Path(item["file"]), item["text"])
                else:
                    prepare_decoder(tokens(item["text"]))
            except (ValueError, RuntimeError) as exc:
                raise ValueError(f"{item['id']}: {exc}") from exc
        print(json.dumps(output))
        return
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("runs", nargs="+")
    parser.add_argument("--scene", choices=(*SCENES, "all"), default="intro")
    args = parser.parse_args()
    from importlib.metadata import version

    model = version("pocketsphinx")
    parent = Path("data/reviews")
    parent.mkdir(parents=True, exist_ok=True)
    out = Path(tempfile.mkdtemp(dir=parent, prefix="voice-"))
    results = []
    for run_id in dict.fromkeys(args.runs):
        results.extend(review(run_id, args.scene, out))
    clips = [t["clip"] for scene in results for t in scene["targets"]]
    if clips:
        with wave.open(str(out / "listen.wav"), "wb") as reel:
            reel.setparams((1, 2, 44100, 0, "NONE", ""))
            for clip in clips:
                with wave.open(str(out / clip), "rb") as take:
                    reel.writeframes(take.readframes(take.getnframes()))
                    reel.writeframes(bytes(44100 * 2))
    report = dict(
        model=f"pocketsphinx {model} en-US", stressEvaluated=False, scenes=results
    )
    (out / "report.json").write_text(
        json.dumps(report, indent=2, ensure_ascii=False) + "\n"
    )
    print(f"Report & listening clips (original then 0.75x): {out}")
    print("Constrained candidates only. Review by ear; stress is not scored.")


if __name__ == "__main__":
    try:
        main()
    except ImportError as exc:
        sys.exit(
            f"{exc}. Run: python3 -m pip install --target data/tools/speech-align pocketsphinx==5.0.4"
        )
    except (
        OSError,
        ValueError,
        KeyError,
        RuntimeError,
        subprocess.CalledProcessError,
    ) as exc:
        sys.exit(f"Voice review failed: {exc}")

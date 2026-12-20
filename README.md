# AI Vocabulary Video Project

This project is built with `Remotion + React + TypeScript` and is currently focused on generating short English vocabulary videos.

The pipeline takes a topic or word and turns it into:

- `script`: voice-over script
- `storyboard`: structured scene data
- `voice`: per-scene narration audio
- `music`: background music
- `captions`: subtitles
- `video`: final MP4 output

The repository already includes several vocabulary-video customizations:

- a local vocabulary catalog with English and bilingual entries
- local `index-tts` voice integration
- one fixed TTS provider per lesson, with local voice and speed overrides
- illustrated scenes by default with per-scene fallback to the classic design
- full, quick, standard and IELTS lessons with timed recall

## 1. Stack

- `Remotion`
- `React 19`
- `TypeScript`
- `Zod`
- `Tailwind CSS`
- local `index-tts`
- optional cloud TTS providers:
  - `ElevenLabs`
  - `Fish Audio`
  - `OpenAI`

## 2. Current Pipeline

Single and batch commands share [runCommand.ts](src/pipeline/runCommand.ts). See [task.md](task.md) for the roadmap.

The standard flow is:

1. Read CLI input or `data/input.json`
2. Check dependencies and prepare the script
3. Generate a run-specific storyboard
4. Apply visual styling
5. Generate or reuse voice-over and optionally load illustrations
6. Generate background music
7. Generate captions
8. Render QA preview frames
9. Run QA checks
10. Render the final MP4 into `output/final`

## 3. Project Structure

Path conventions are defined in [assets.ts](file:///Users/bytedance/ai-video/src/utils/assets.ts):

- `data/runs/<run-id>/`: request, script, speech hints, storyboard, previews and status with timings
- `public/runs/<run-id>/`: voice, music and images
- `data/cache/` and `data/completed/`: scene caches and verified output checkpoints
- `data/{input,script,storyboard}.json`: latest successful snapshots for Studio and no-argument generation
- `output/final/`: final MP4 output

Important code directories:

- `src/pipeline/`: main pipeline
- `src/agents/`: agent implementations
- `src/remotion/`: Remotion scenes and components
- `src/models/`: schemas and typed models
- `src/utils/`: helpers and path utilities

## 4. Script Generation

Script generation starts in [scriptAgent.ts](file:///Users/bytedance/ai-video/src/agents/scriptAgent.ts).

The first choice is a validated entry in `data/words/catalog.json`, matched by word and language style (`en` or `bilingual`). Resume, scene refresh, custom hooks and practice variants can reuse an accepted draft with the same writing brief. When a valid local source is unavailable, generating a new script requires `OPENAI_API_KEY`. Dry runs never request a remote draft.

## 5. Storyboard And Ending Logic

Storyboard logic lives in [storyboardAgent.ts](file:///Users/bytedance/ai-video/src/agents/storyboardAgent.ts).

The default full lesson has seven scenes: `intro`, `definition`, `usage`, `examples`, `contrast`, `memory`, `outro`. The cover shows the word, pronunciation and part of speech from frame zero. The first sentence of `closing` is the memory cue. The remaining close and a follow prompt normally end the lesson. See [quick lessons and interactive endings](#quick-lessons-and-interactive-endings) for the five- and eight-scene alternatives.

## 6. Voice Generation

Voice logic lives in [voiceAgent.ts](file:///Users/bytedance/ai-video/src/agents/voiceAgent.ts).

The current TTS priority is:

1. `ElevenLabs`
2. `Fish Audio`
3. `OpenAI TTS`
4. local `index-tts`
5. macOS `say`

The pipeline selects a provider once per lesson and stops on a synthesis error. Specifying `--voice` or `--speed` selects local IndexTTS. Speed is a duration factor from 0.5 to 2, so higher is slower. A serial batch lazily loads one model on the first cache miss, restarts it after a crash or model/speaker change, and releases it on exit.

`INDEX_TTS_BATCH_REUSE=auto` (default) releases the model before rendering when macOS reports warning (2) or critical (4) memory pressure after synthesis. The next miss reloads it. Preview-only queues, other platforms and unavailable readings retain reuse. Set `0` to release after each lesson or `1` to force reuse as in the batch benchmarks.

### `index-tts` Environment Variables

In [.env.example](file:///Users/bytedance/ai-video/.env.example), the local TTS-related configuration includes:

- `INDEX_TTS_ROOT`
- `INDEX_TTS_PYTHON`
- `INDEX_TTS_MODEL_DIR`
- `INDEX_TTS_VOICE`
- `INDEX_TTS_DEVICE`
- `INDEX_TTS_DURATION_FACTOR`

Common usage:

- `INDEX_TTS_VOICE`: points to a voice file or a preset `prompt.wav`
- `INDEX_TTS_DURATION_FACTOR`: adjusts speaking speed
  - `1.0`: normal
  - `1.1 / 1.2 / 1.3 / 1.5`: larger means slower

### Common Voice Paths Already Used

- `/Users/bytedance/index-tts/examples/voice_07.wav`
- `/Users/bytedance/index-tts/examples/woman_09.wav`
- `/Users/bytedance/index-tts/examples/woman-11.wav`
- `/Users/bytedance/index-tts/outputs/presets/Bill/prompt.wav`
- `/Users/bytedance/index-tts/outputs/presets/TrumpVoice/prompt.wav`

## 7. Setup

### 7.1 Install Dependencies

```bash
npm install
```

### 7.2 Prepare `.env`

Copy the template:

```bash
cp .env.example .env
```

Fill in the values you need:

- `OPENAI_API_KEY`
- `ELEVENLABS_API_KEY`
- `ELEVENLABS_VOICE_ID`
- `INDEX_TTS_*`
- any other provider config you plan to use

If you mainly use local `index-tts`, make sure:

- `INDEX_TTS_ROOT` points to your local `index-tts`
- `INDEX_TTS_VOICE` points to a valid voice file

## 8. Common Commands

### Local production dashboard

Run `npm run studio` and open the printed URL (default `http://127.0.0.1:4173`). The [dashboard](docs/studio.md) manages batches, voices, artwork, presets and video versions. The [library](docs/library.md) supports categories, version diffs and restoration. [Publishing](docs/publish.md) prepares manual upload packages and tracks confirmed posts and authorized metrics. Exporting does not publish anything; see [Douyin requirements](docs/douyin.md).

The dashboard checks pending jobs, drafts, published records and historical files before production. Direct CLI runs remain available for deliberate variants. `npm run dev` opens the separate Remotion preview. Space Grotesk is bundled locally; Chinese text uses system fonts. Both covers display the IPA in one color, preserving the original stress marks.

### Start Local Preview

```bash
npm run dev
```

### Lint And Type Check

```bash
npm run lint
```

### Generate Through The Main Pipeline

```bash
npm run generate -- <topic> --duration 60 --language en --style vocabulary-cinematic --audience "English learners"
```

Example:

```bash
npm run generate -- accolade --duration 60 --language en --style vocabulary-cinematic --audience "English learners"
```

### Generate From `data/input.json`

If `data/input.json` already exists, you can also run:

```bash
npm run generate
```

### Preflight, preview and recovery

Use Node.js 22.22 or compatible, with `ffmpeg` and `ffprobe` on PATH. Local IndexTTS needs its Python environment and model files.

```bash
npm run generate -- --check-model --voice Bill
npm run generate:batch -- --file data/words.txt --range 1-5 --voice woman-09 --speed 1.2 --language en --dry-run
npm run generate -- advocate --voice Bill --speed 1.1 --language en --preview-voice
npm run generate:batch -- --file tests/voice-review.txt --voice Bill --speed 1.1 --language en --preview-voice
npm run generate:batch -- --file data/words.txt --range 1-5 --voice woman-09 --speed 1.2 --language en --resume
npm run generate -- advocate --voice Bill --speed 1.1 --language en --refresh-scene usage
npm run generate -- --render-only <run-id>
```

`--dry-run` checks local inputs without network requests or output writes. Missing lessons return a nonzero exit status. Ranges are inclusive and one-based, before deduplication. `--preview-voice` produces only the intro MP3. Normal runs create new versions, while `--resume` skips verified matching movies. IndexTTS reuses cached scenes unless forced with `--refresh-scene <id|all>`. `--render-only` uses a saved storyboard and media.

`--check-model --voice Bill` loads and releases IndexTTS without inference. `--resume` and `--refresh-scene` can reuse a validated cloud draft from `data/cache/scripts/` for the same brief; valid local entries always take priority.

Check `data/runs/<run-id>/audio-qa.json` for each narration track's peak, RMS, longest silence, and estimated pace. Silent audio blocks rendering. IndexTTS retries a newly synthesized silent scene once before replacing any cache entry. Possible clipping, long pauses, low levels or extreme pace are review flags, not pronunciation scores.

### Optional English pronunciation review and word timing

Install the local English acoustic model once. Use the original IndexTTS run IDs printed in `public/runs/<run-id>/intro.mp3` paths, not MP4 filenames.

```bash
python3 -m pip install --target data/tools/speech-align --no-deps pocketsphinx==5.0.4
npm run generate:batch -- --file tests/voice-review.txt --voice Bill --speed 1.1 --language en --preview-voice --align-speech
npm run review:voice -- <run-id-1> <run-id-2>
npm run review:voice -- <full-run-id> --scene all
npm run generate -- anomaly --voice woman-09 --speed 1.2 --language en --template illustrated --align-speech --dry-run
npm run generate -- --render-only <full-run-id> --align-speech
```

`review:voice` reads unmixed MP3s and the original `speech.json`. It defaults to the intro; use `--scene examples` or `all` on full runs. `data/reviews/voice-*/` contains `report.json` and, for tagged words, individual clips and a combined `listen.wav` at original speed then 0.75×. Each target is aligned against dictionary variants and selected confusions in both candidate orders. `review-alternative` calls for listening, `expected-preferred` only indicates a preference within the candidate set, `inconclusive` indicates order sensitivity and `timing-only` means there was no alternative. This does not grade stress or automatically regenerate speech.

`--align-speech` uses PocketSphinx for English (`en`) IndexTTS and the optional bilingual model below for `zh`. Dry runs check the local decoder and vocabulary. Real runs save scene-relative milliseconds in `data/runs/<run-id>/alignment.json` and use them to highlight spoken words in captions and illustrated examples. Paraphrased cards keep pause-based timing. Omit the flag to skip both dependencies.

### Optional Chinese/English word timing

Install the bilingual dependencies once (Python 3.10 example). Setup downloads and verifies a pinned SenseVoice model (~239 MB). Alignment runs locally without uploading audio.

```bash
python3 -m pip install --target data/tools/bilingual kaldi-native-fbank==1.21.1 numpy==1.26.4 onnxruntime==1.21.0
python3 -B scripts/setup_bilingual.py
python3 -B -m unittest discover -s tests -p 'test_bilingual_alignment.py'
npm run generate -- courtesy --language zh --voice woman-11 --speed 1.2 --template illustrated --align-speech --dry-run
npm run illustrate:existing -- examples/courtesy-bilingual.json --align-speech --dry-run
```

Remove `--dry-run` to align audio. New and `--render-only` jobs use IndexTTS narration. `illustrate:existing` supports alignment only for `zh` with a verified script and scene starts. The model locates Chinese characters and English words; highlights group Chinese characters into words and preserve the original copy. Spell out numbers. Scenes with acoustic support for fewer than half of the units fail. Timing is not pronunciation grading; `review:voice` still requires isolated English narration.

### Compare situational openings

```bash
npm run generate -- anomaly --language en --voice woman-09 --speed 1.2 --template illustrated \
  --hook "Which duck stands out? The yellow one is an anomaly." \
  --hook "Spot the odd one out. That yellow duck is an anomaly."
```

Use `--hook` with one explicit topic. Each plain-text line must include the word and contain 8–30 spoken units (a Chinese character counts as 0.55). Distinct trimmed variants render in order. Illustrated covers show the first sentence for up to three seconds, then the definition. The remaining six narrations stay the same and reuse matching audio caches. Add `--preview-voice` for intro audio only.

### Quick lessons and interactive endings

```bash
npm run generate -- anomaly --lesson quick --language en --voice woman-09 --speed 1.2 --template illustrated --align-speech --dry-run
npm run generate -- courtesy --lesson quick --language zh --voice woman-11 --speed 1.2 --template illustrated --dry-run
npm run generate -- courtesy --lesson standard --language zh --voice woman-11 --speed 1.2 --template illustrated --align-speech --dry-run
npm run generate -- anomaly --lesson ielts --language en --voice woman-09 --speed 1.2 --template illustrated --align-speech --dry-run
npm run generate:batch -- --file examples/cold-words.txt --quiz --language en --voice woman-09 --speed 1.2 --dry-run
```

Remove `--dry-run` to render. `--lesson` selects the content independently of `--template classic|classic-pro|illustrated`. Quick lessons (30–45 seconds) use a validated full source to teach the definition, one or two examples and a memory cue, then ask a question and reveal the answer. `--duration` guides example selection. One sentence is held back for the quiz. The blank prefers the headword but preserves the actual inflected form where necessary.

`standard` keeps seven scenes and all examples, trimming whole sentences from longer explanations as needed. `ielts` adds writing and speaking practice before the memory cue. Words without a custom exercise use a catalog example and a general prompt. These are practice activities, not past exam questions or band predictions. Both accept `--quiz` and have independent `-standard` and `-ielts` outputs and checkpoints. The requested duration guides copy selection; the actual length depends on the recording. QA rejects visual holds longer than six seconds.

Quick lessons include the quiz automatically. For a full lesson, `--quiz` keeps the first six scenes and ends with two scenes reviewing an example. The prompt finishes before a three-second countdown. The next scene reveals and reads the answer and sentence, then invites viewers to follow. Illustrated quizzes reuse the corresponding example image. Use `--refresh-scene quiz` or `--refresh-scene outro` to regenerate either recording. Quick and full quiz outputs have separate `-quick` and `-quiz` suffixes and resume checkpoints. `script.json` retains the full source; see `storyboard.json` and `speech.json` for the actual narration. Short recordings are padded to the minimum; overlong speech fails without being cut.

### Full lesson benchmark

`npm run benchmark:lesson -- anomaly woman-09 1.2` runs three real English renders in an isolated `data/benchmarks/` workspace: cold, cached and intro refresh. It holds the generation lock, checks reused audio SHA-256 hashes and writes `report.json` with wall time, stage timings, synthesis counts and worker peak RSS when loaded. This is a lengthy local test, not a long-queue stress test. It leaves production caches, movies and Studio snapshots unchanged.

Use the directory from that run as the seed for `npm run benchmark:batch -- data/benchmarks/anomaly-XXXXXX examples/anomaly-hooks.txt`. This renders five full variants in a separate workspace, synthesizing only the intro each time. `batch.json` reports model loads, reuses, throughput, process-tree RSS sampled via `ps` every two seconds and, on macOS, memory pressure levels. This measures a warm repeated lesson, not cold throughput across new words.

To benchmark different words without a seed, use `npm run benchmark:batch -- --cold examples/cold-words.txt woman-09 1.2`. This starts with an empty audio cache, expects seven distinct synthesis requests per word and reuses the model across the queue. Local English entries are required. The batch uses the illustrated template if all words have artwork directories, otherwise classic. It holds the generation lock and writes an isolated `batch.json`.

Replace `--cold` with `--cold-auto` to measure pressure-aware model release. Compare model loads, peak pressure and elapsed time in `batch.json`. macOS memory pressure is system-wide and can vary with other workloads.

### Classic Pro

`--template classic-pro` keeps the large classic cover and opening captions. The narration starts with the headword, without repeating it if the hook already starts with it. Only examples and memory use artwork: `example-1.png` through `example-3.png` as a set, and `memory.png` independently. No hero image is requested. Outputs include `-classic-pro`. For word-level highlighting, use `--align-speech`:

```bash
npm run generate -- meticulous --template classic-pro --language en --voice Bill --speed 1.1 --align-speech --dry-run
```

### Illustrated template

New single-word, batch and dashboard jobs default to `illustrated`. Use `--template classic` for text-only videos. Explicit template choices in saved inputs and presets are respected.

Place 3:2 PNGs under `public/illustrations/<lowercase-word>/`: `hero.png`, `example-1.png` through `example-3.png`, and `memory.png`. Manual images take priority, followed by cached images. Missing groups fall back to `classic`, so a lesson with no usable artwork can still be text-only. If `IMAGE_API_KEY` is configured, CLI renders can request paid images even when `--template` is omitted. Leave the key blank to disable paid requests. `IMAGE_MODEL` defaults to `gpt-image-1.5`. Set `IMAGE_FORCE_REGEN` to a slot name or `1` for all generated images.

Optional local `definition.png`, `usage.png` and `contrast.png` override the shared hero in those scenes without adding paid requests. The ending reuses the cover for a recall prompt. Without `--align-speech`, usage highlights and example switches use estimated text positions adjusted to nearby speech pauses (`visual.itemStarts`, in seconds relative to the scene). Local artwork under `public/` is not tracked by Git.

### Reillustrate an existing lesson without changing its audio

```bash
npm run illustrate:existing -- examples/illustrated-lessons.json --dry-run
npm run illustrate:existing -- examples/illustrated-lessons.json
```

Copy the [sample manifest](examples/illustrated-lessons.json) and specify the original frame count and seven zero-based scene starts (the first frame of each transition). Use a 60–120 second, 1080×1920, 30 fps MP4 with one AAC track under `output/final/` or `output/final/posted/`. Check that the local catalog matches the spoken script; this command does not transcribe speech.

Preflight requires all five base images locally or in cache. Rendering uses no TTS or image API. It copies the original audio, checks the frame count and AAC stream SHA-256, then saves a new version under `output/previews/` without replacing originals, previews or shared snapshots.

## 9. Current Input Defaults And Constraints

The input schema lives in [input.ts](file:///Users/bytedance/ai-video/src/models/input.ts).

Current constraints:

- `topic`: required
- `language`: defaults to `zh` (bilingual); use `en` for English only
- `lesson`: `full` (default), `quick`, `standard` or `ielts`
- `duration` in seconds: full 60–120 (default 90), quick 30–45 (36), standard 60–90 (75), IELTS 90–120 (105)
- `style`: defaults to `modern-tech`
- `audience`: defaults to `General`

The most common real-world usage in this repository is:

- `topic`: a word
- `language`: `en`
- `duration`: `60`
- `style`: `vocabulary-cinematic`
- `audience`: `English learners`

## 10. QA Notes

QA logic lives in [qaAgent.ts](file:///Users/bytedance/ai-video/src/agents/qaAgent.ts).

Current QA mainly checks:

- storyboard schema validity
- scene duration validity
- empty narration
- missing voice files
- missing background music
- missing captions
- missing preview frames
- missing final MP4

QA also checks for duplicate narrations, common copy problems, mismatched examples, captions that reveal the answer, and incorrect quiz timing. The final MP4 must have audio and video streams, the expected dimensions and a duration consistent with the storyboard. These checks do not replace listening or human review.

## 11. Current Project State

This README reflects the current repository state. It is no longer the default Remotion starter documentation.

At this point, the repository is:

- not just an empty Remotion template
- a working English vocabulary video generation project
- already carrying real generated assets and tested voice paths
- supporting all four lesson formats with a timed quiz

## 12. FAQ

### 1. Where should I add new words?

Add an entry matching [the vocabulary schema](src/models/vocabulary.ts) to `data/words/catalog.json`. No changes to the script agent are required.

### 2. Why do different voices create very different video lengths?

Because:

- `INDEX_TTS_DURATION_FACTOR` directly changes pacing
- different voices naturally speak at different speeds
- final scene durations are stretched to match real generated audio

### 3. Why do background commands sometimes show very little log output?

Model loading and long narration segments can take several minutes. Check the IndexTTS scene logs and per-run `status.json`. Do not relaunch a running queue. Use `--resume` after an interruption.

## 13. Recommended Workflow

If you plan to keep extending this project, the recommended workflow is:

1. decide voice and speed first
2. add high-frequency vocabulary words to `data/words/catalog.json`
3. use `npm run generate -- ...` for the standard pipeline
4. use one-off script generation only for quick experimentation
5. keep logic changes and generated artifacts in separate commits whenever possible

## 14. Good Next Improvements

See [task.md](task.md) for outstanding production checks and teaching formats.

# AI 单词视频项目说明

这是一个基于 `Remotion + React + TypeScript` 的短视频生成项目，当前主要用于批量生成英语单词讲解视频。

项目会把一个主题词或主题输入，依次转换为：

- `script`：口播脚本
- `storyboard`：分镜数据
- `voice`：逐场景配音
- `music`：背景音乐
- `captions`：字幕
- `video`：最终 MP4 成片

当前仓库已经针对“单词学习视频”做了一些定制，包括：

- `data/words/catalog.json` 外置单词词库
- 音标、词性、释义、搭配、例句、易混词和记忆钩子
- 本地 `index-tts` 音色接入
- 每课固定使用一个 TTS 服务，支持命令行选音色和语速
- 可选图文版，支持手工插画、图片缓存和缺图回退
- 完整情境例句和收尾记忆钩子
- 跨镜复读、例句质量和画面信息重复检查

## 1. 技术栈

- `Remotion`
- `React 19`
- `TypeScript`
- `Zod`
- `Tailwind CSS`
- 本地 `index-tts`
- 可选云端 TTS：
  - `ElevenLabs`
  - `Fish Audio`
  - `OpenAI`

## 2. 当前生成流程

单词和批量任务共用[生成管线](src/pipeline/runCommand.ts)。升级进度见 [task.md](task.md)。

标准流程如下：

1. 读取输入参数或 `data/input.json`
2. 校验依赖并生成脚本
3. 生成分镜
4. 准备视觉样式和发音提示
5. 合成或复用配音，按需加载插画
6. 生成背景音乐
7. 生成句级字幕并高亮目标词
8. 渲染 QA 预览帧
9. 执行单词教学内容 QA
10. 渲染最终视频到 `output/final/<单词>-<音色>-<语速>-v<版本>.mp4`

项目只接受一个英文单词作为 `topic`，不会再退化为通用演讲或主题讲解模板。

## 3. 项目结构

核心目录约定在 [assets.ts](file:///Users/bytedance/ai-video/src/utils/assets.ts)：

- `data/runs/<run-id>/`：任务参数、文案、注音、分镜、预览帧和 `status.json`（阶段、耗时、结果）
- `public/runs/<run-id>/`：任务配音、背景音乐和插画；仅重渲染时引用原任务的素材
- `data/cache/`：分镜音频和生成的图片；`data/completed/`：续跑校验记录
- `data/{input,script,storyboard}.json`：最近一次成功出片的快照，供无参数生成和 Studio 使用
- `output/final/`：最终 MP4 成片，文件名形如 `tantrum-bill-1p1x-v1.mp4`

主要代码目录：

- `src/pipeline/`：主生成管线
- `src/agents/`：各个 Agent
- `src/remotion/`：Remotion 场景与组件
- `src/models/`：数据结构与 schema
- `src/utils/`：工具函数和路径管理

## 4. 脚本生成逻辑

脚本生成入口在 [scriptAgent.ts](file:///Users/bytedance/ai-video/src/agents/scriptAgent.ts)。

当前逻辑只服务单词讲解：

1. 按单词和语言风格读取 `data/words/catalog.json` 中的结构化词条
2. 本地没有对应风格的词条且配置了 `OPENAI_API_KEY` 时，调用单词专用提示词生成
3. 两者都不可用时立即报错，不会回退到通用主题或演讲脚本

词条通过 `style` 区分 `en`（纯英文）和 `bilingual`（英文单词、搭配和例句，中文解释）。同一个单词可以各存一条，彼此不会覆盖；未写 `style` 的旧词条默认是 `en`。每个词条包含两部分：一是音标、词性、释义、记忆钩子、三个完整例句这类元信息，二是人工撰写的讲解文案，即开场句、四个小节（`meaning` / `usage` / `examples` / `contrast`，各自带标题、旁白和三个要点）和收尾句。

完整源稿须通过长度上下限与文案检查，包括使用 `--lesson quick` 时。快速版从源稿中选取例句、记忆提示和填空题，不修改原词条。

## 5. 分镜与收尾逻辑

分镜逻辑位于 [storyboardAgent.ts](file:///Users/bytedance/ai-video/src/agents/storyboardAgent.ts)。

默认场景规划为：

- `intro`
- `definition`
- `usage`
- `examples`
- `contrast`
- `memory`
- `outro`

默认完整版（`--lesson full`）的七镜按“单词亮相 → 分层教学 → 主动回忆”组织：

- `intro` 从第 0 帧就完整显示单词、音标、词性和释义，且不做入场动画，因为首帧会直接用作封面
- `definition` 只解释核心含义和语气
- `usage` 只教自然搭配与可复用句型
- `examples` 展示三个完整、具体且情境不同的句子，不再叠加底部字幕
- `contrast` 给出近义词选择规则
- `memory` 保留一句记忆钩子
- `outro` 用词条 `closing` 的收尾句居中收束

每镜右上角显示进度（例如 `4 / 7`），让观众明确剩余长度。词库旧稿里 “These examples show...” 这类例句复述会在脚本阶段自动移除。

QA 会守住封面这条底线：`intro` 的标题必须是目标词，必须带音标和词性，且入场动画必须是 `none`，否则直接报错。

分镜阶段按约 145 词/分钟估算时长。实际时长取决于各镜头的配音和停顿。完整版允许 60～120 秒，快速版允许 30～45 秒。不足下限时按帧补齐，保留固定的答题时间；超过上限则报错，不截断音频。`--duration` 是选材或写稿的目标值，不保证精确到秒。

默认完整版使用词条 `closing` 的第一句作为记忆镜头，后续句子和关注引导作为结尾。加 `--quiz` 可改为填空与跟读。

## 6. 语音生成逻辑

语音逻辑位于 [voiceAgent.ts](file:///Users/bytedance/ai-video/src/agents/voiceAgent.ts)。

当前 TTS 优先级如下：

1. `ElevenLabs`
2. `Fish Audio`
3. `OpenAI TTS`
4. 本地 `index-tts`
5. macOS `say`

未指定音色和语速时按配置选择一次。指定 `--voice` 或 `--speed` 会使用本地 IndexTTS，优先于 `.env`。合成失败时停止当前词，不会中途更换音色。

批量命令在第一次缺少音频缓存时才加载 IndexTTS。默认 `INDEX_TTS_BATCH_REUSE=auto`：跨词复用，批次结束后释放。在 macOS 上，每课配音完成、准备渲染时检查系统内存压力；警告（2）或严重（4）时先释放模型，下一次缺缓存时再加载。其他系统、无法读取压力值或只试听片头时仍复用。设 `0` 每词配音后释放；设 `1` 强制跨词复用（批量性能测试采用此设置）。模型、设备或音色文件变化会触发重新加载。日志中的 `Worker peak RSS` 是进程历史峰值，不代表实时显存。

### `index-tts` 相关环境变量

在 [.env.example](file:///Users/bytedance/ai-video/.env.example) 中，当前可用的本地 TTS 相关配置有：

- `INDEX_TTS_ROOT`
- `INDEX_TTS_PYTHON`
- `INDEX_TTS_MODEL_DIR`
- `INDEX_TTS_VOICE`
- `INDEX_TTS_DEVICE`
- `INDEX_TTS_DURATION_FACTOR`

常见用法：

- `INDEX_TTS_VOICE`：指定音色文件或 preset 里的 `prompt.wav`
- `INDEX_TTS_DURATION_FACTOR`：调节语速
  - `1.0`：正常
  - `1.1 / 1.2 / 1.3 / 1.5`：越大越慢

### 已验证过的常见音色路径

- `/Users/bytedance/index-tts/examples/voice_07.wav`
- `/Users/bytedance/index-tts/examples/woman_09.wav`
- `/Users/bytedance/index-tts/examples/woman-11.wav`
- `/Users/bytedance/index-tts/outputs/presets/Bill/prompt.wav`
- `/Users/bytedance/index-tts/outputs/presets/TrumpVoice/prompt.wav`

## 7. 环境准备

### 7.1 安装依赖

使用 Node.js 22.22 或兼容版本，并确保 `ffmpeg` 和 `ffprobe` 在 PATH 中。本地 IndexTTS 还需要已安装依赖的 Python 环境和模型权重。

```bash
npm install
```

### 7.2 准备 `.env`

复制环境变量模板：

```bash
cp .env.example .env
```

根据需要填写：

- `OPENAI_API_KEY`
- `ELEVENLABS_API_KEY`
- `ELEVENLABS_VOICE_ID`
- `INDEX_TTS_*`
- 其他你要使用的 provider 配置

如果你主要用本地 `index-tts`，至少需要确认：

- `INDEX_TTS_ROOT` 指向本地 `index-tts`
- `INDEX_TTS_VOICE` 可以找到目标音色文件

## 8. 常用命令

### 本地制作工作台

运行 `npm run studio`，访问终端提示的地址（默认 `http://127.0.0.1:4173`）。[工作台](docs/studio.md)支持选词、音色试听、插画与模板管理、批量进度和成片预览下载；[词库](docs/library.md)支持分类、版本差异和整库恢复；[发布与数据](docs/publish.md)支持生成手动上传包、登记平台作品和导入已授权指标。导出不等于发布，详见[抖音权限与实机验收](docs/douyin.md)。

制作队列会拦截已有发布记录、草稿、历史文件或正在排队制作的单词。直接运行 CLI 可制作有意保留的其他版本。`npm run dev` 为独立的 Remotion 预览入口。视频所用的 Space Grotesk 随 npm 依赖打包，中文需要系统字体。两套封面均以单色显示音标，保留原有重音符号。

### 本地预览

```bash
npm run dev
```

### 类型检查与 lint

```bash
npm run lint
```

### 通过主管线生成视频

```bash
npm run generate -- <topic> --duration 90
```

示例：

```bash
npm run generate -- accolade --duration 90
```

默认走双语讲解。纯英文版加上 `--language en`。两种请求会从词库选择各自的 `bilingual` / `en` 词条；片尾 CTA 和 IndexTTS 的 `ZH` / `EN` 模式也会同步切换。

### 使用 `data/input.json` 直接生成

如果 `data/input.json` 已经存在，也可以直接：

```bash
npm run generate
```

### 从词表批量生成

把英文单词逐行写入 `data/words.txt`，然后执行：

```bash
npm run generate:batch -- --file data/words.txt --duration 90
```

成片默认命名为 `<单词>-<音色>-<语速>-v<版本>.mp4`，例如 `tantrum-bill-1p1x-v1.mp4`。普通重跑会生成新版本。`--speed` 沿用 IndexTTS 的时长系数（0.5～2，默认 1，越大越慢），不是播放器倍速。

### 预检、试听和续跑

```bash
npm run generate -- --check-model --voice Bill
npm run generate:batch -- --file data/words.txt --range 1-5 --voice woman-09 --speed 1.2 --language en --dry-run
npm run generate -- advocate --voice Bill --speed 1.1 --language en --preview-voice
npm run generate:batch -- --file tests/voice-review.txt --voice Bill --speed 1.1 --language en --preview-voice
npm run generate:batch -- --file data/words.txt --range 1-5 --voice woman-09 --speed 1.2 --language en --resume
npm run generate -- advocate --voice Bill --speed 1.1 --language en --refresh-scene usage
npm run generate -- --render-only <run-id>
```

- `--dry-run` 检查本地依赖、词库、文案和配音输入，不联网、不加载 TTS、不写产物。指定 `--align-speech` 时会加载对应语言的本地对齐模型检查词表。缺词时返回非零；不能验证云端服务、实际听感或最终时长。
- `--check-model --voice Bill` 单独运行，检查音色文件并实际加载、释放 IndexTTS，可发现 Python 依赖或设备不可用的问题。它需要占用生成锁，不读取词库、不做推理、不产生音视频。
- `--range` 从 1 开始，包含两端；忽略空行和 `#` 注释后先取范围，再去重。单词失败后继续处理下一词，整批有失败时返回非零。
- `--preview-voice` 只生成开场 MP3，终端输出路径。`--resume` 核验已完成视频的摘要、音视频流、分辨率和时长，重试未完成项。IndexTTS 会自动复用匹配的分镜缓存。
- `--refresh-scene` 强制重配指定镜头（或 `all`），其他镜头有缓存则复用。`--render-only` 只使用已保存的完整分镜和素材，不重新配音。这两种模式都不要与 `--resume` 混用。
- 本地词库优先。如果使用云端文案，`--resume` 和 `--refresh-scene` 会按词、语言、受众、时长、风格、模型和词条内容查找 `data/cache/scripts/` 中的已验收文案。普通生成不复用云端草稿。脚本请求遇到 HTTP 502/503/504 时额外重试一次。

### 配音质量检查

试听、出片和仅重渲染均对人声单独检查，报告在 `data/runs/<run-id>/audio-qa.json`。峰值不高于 −60 dBFS 的音频会被拦截；IndexTTS 新合成时会先重试该镜头一次，仍静音则不替换旧缓存。持续低音量、连续静音至少 1.5 秒、疑似削波或极端语速只给出复核提示。语速按英文单词和加权汉字估算。

这些指标不判断单词读音。可结合 `speech.json` 的音素和 `public/runs/<run-id>/intro.mp3` 人工核对，校音词表包含 `advocate`、`exacerbate` 和 `profound`。仅重配开场试听时可同时使用 `--preview-voice --refresh-scene intro`。

### 英文发音复核与逐词高亮（可选）

首次安装后可离线使用。仅支持 `--language en` 的 IndexTTS 独立人声，不上传音频。

```bash
python3 -m pip install --target data/tools/speech-align --no-deps pocketsphinx==5.0.4
npm run generate:batch -- --file tests/voice-review.txt --voice Bill --speed 1.1 --language en --preview-voice --align-speech
# 用上一步 Listen 路径中 public/runs/ 后的目录名替换下方 ID，可一次传多个
npm run review:voice -- <run-id-1> <run-id-2>
npm run review:voice -- <完整成片的原始运行ID> --scene all
npm run generate -- anomaly --voice woman-09 --speed 1.2 --language en --template illustrated --align-speech --dry-run
npm run generate -- --render-only <完整成片的原始运行ID> --align-speech
```

`review:voice` 使用原始运行的 `speech.json` 和 MP3。默认只听片头，完整任务可选 `--scene examples` 等镜头或 `all`。在 `data/reviews/voice-*/` 查看 `report.json` 和每个标注词的 WAV，有标注词时同时生成 `listen.wav` 合集（原速、0.75 倍速）。词典及易混读法按正反顺序各解码一次：`expected-preferred` 表示两次均偏向预期，`review-alternative` 提示复听，`inconclusive` 表示顺序影响了结果，`timing-only` 表示只有一种候选。只在给定候选中比较，不能判断重音、漏读或所有口音差异，不自动重配。

`--align-speech` 会在 `data/runs/<run-id>/alignment.json` 记录镜头内词级时间和目标词音素（毫秒），按语音停顿拆分字幕，随口播高亮当前词。图文例句保留引导语的时间，但只高亮画面上的例句。若卡片是意译，匹配不上则保留原切换节奏。缺少依赖或对齐失败会报错；去掉参数仍可按原方式生成。普通模式和对齐模式分别记录续跑结果。

### 中英混读高亮（可选）

`--language zh --align-speech` 使用本地 SenseVoice 对齐中英讲稿。首次安装需要联网下载并校验约 239 MB 的模型，后续对齐不上传音频。以下示例使用 Python 3.10：

```bash
python3 -m pip install --target data/tools/bilingual kaldi-native-fbank==1.21.1 numpy==1.26.4 onnxruntime==1.21.0
python3 -B scripts/setup_bilingual.py
python3 -B -m unittest discover -s tests -p 'test_bilingual_alignment.py'
npm run generate -- courtesy --language zh --voice woman-11 --speed 1.2 --template illustrated --align-speech --dry-run
npm run illustrate:existing -- examples/courtesy-bilingual.json --align-speech --dry-run
```

去掉 `--dry-run` 后才会实际对齐。新任务和 `--render-only` 使用 IndexTTS 独立人声；旧片换图的 `--align-speech` 仅支持 `zh`，需要先核对原片、讲稿和分镜起始帧。中文按字定位后按词组高亮，英文按单词高亮，保留原文及标点。数字请写成读法。单镜有声学依据的单位不足一半时停止。时间定位不能判断发音是否准确，`review:voice` 仍仅支持英文独立人声。

### 情境式开头

```bash
npm run generate -- anomaly --language en --voice woman-09 --speed 1.2 --template illustrated \
  --hook "Which duck stands out? The yellow one is an anomaly." \
  --hook "Spot the odd one out. That yellow duck is an anomaly."
```

`--hook` 只能用于显式指定的单词。每条须为单行纯文本，包含目标词，长度为 8～30 个口播单位（汉字按 0.55 折算）。重复参数按去除首尾空白后的文本去重，依次出片。图文封面先显示首句，最多 3 秒后切回释义。其余六镜沿用同一讲稿，音频缓存匹配时复用。可加 `--preview-voice` 只试听片头。

### 快速记忆版与互动结尾

```bash
npm run generate -- anomaly --lesson quick --language en --voice woman-09 --speed 1.2 --template illustrated --align-speech --dry-run
npm run generate -- courtesy --lesson quick --language zh --voice woman-11 --speed 1.2 --template illustrated --dry-run
npm run generate -- courtesy --lesson standard --language zh --voice woman-11 --speed 1.2 --template illustrated --align-speech --dry-run
npm run generate -- anomaly --lesson ielts --language en --voice woman-09 --speed 1.2 --template illustrated --align-speech --dry-run
npm run generate:batch -- --file examples/cold-words.txt --quiz --language en --voice woman-09 --speed 1.2 --dry-run
```

去掉 `--dry-run` 生成视频。`--lesson` 控制教学内容，`--template classic|classic-pro|illustrated` 控制画面，两者独立。快速版从通过质检的完整词条选材，依次为封面释义、1～2 个例句、记忆提示、填空、答案跟读。`--duration` 默认 36 秒，用来选择例句数量。留出一道此前没有展示的例句作为题目，优先选单词原形；若只有派生形式，按原句揭晓，不改变语法。

标准版 `standard` 保留七镜和完整例句，按目标时长从释义、用法、辨析中整句精简。雅思进阶版 `ielts` 在记忆提示前加入写作改写和口语展开练习，未配置专项练习的词使用词条例句及通用提问。练习不是历年真题，不预测分数。两版支持 `--quiz`，分别以 `-standard`、`-ielts` 区分成片和续跑。目标时长用于选材，实际时长取决于配音。过短时补帧，单镜留白超过 6 秒或整片超长会报错，不截断语音。

快速版自带互动结尾。完整版加 `--quiz` 会保留前六镜，最后用两个镜头复习已学例句。提问读完再倒计时 3 秒，答案和完整例句从下一镜开始播放，最后显示关注提示。图文版复用题目对应的例句图，不增加绘图请求。可以用 `--refresh-scene quiz` 或 `--refresh-scene outro` 分别重配问题和答案。输出文件分别带 `-quick`、`-quiz`，与普通版独立续跑。`script.json` 保留完整源稿，实际口播见 `storyboard.json` 和 `speech.json`。

### 整课性能对比

`npm run benchmark:lesson -- anomaly woman-09 1.2` 会在 `data/benchmarks/` 新建独立工作目录，串行执行三次真实的英文整课合成与渲染：空缓存、全命中、仅重配片头。需要本地词库、IndexTTS 和 Remotion，耗时较长，运行时占用生成锁。自动比较复用音频的 SHA-256，并在 `report.json` 记录墙钟时间、阶段耗时、推理请求数和模型进程峰值 RSS（如有）。不改原缓存、原成片或 Studio 快照。对比只代表本机该次运行，不是长批次压力测试。

将前一步生成的目录作为种子，用 `npm run benchmark:batch -- data/benchmarks/anomaly-XXXXXX examples/anomaly-hooks.txt` 连续渲染五个版本。每条只重配片头，在独立工作目录的 `batch.json` 记录模型加载和复用次数、吞吐、每两秒采样的进程树 RSS 峰值及 macOS 内存压力等级。需要 `ps`；结果不代表多个新词从零生成的速度。

多词空缓存实测使用 `npm run benchmark:batch -- --cold examples/cold-words.txt woman-09 1.2`。不需要种子，独立目录从空音频缓存开始。每个不同单词应产生 7 个独立合成请求，同一模型跨词复用。要求本地英文词条；所有词均有插画目录时使用图文版，否则统一选经典版。测试期间占用生成锁，结果保存在命令输出的目录中。

将 `--cold` 换成 `--cold-auto`，可在相同条件下测试按内存压力释放模型的策略。对比 `batch.json` 的加载次数、压力峰值和总耗时。macOS 的内存压力是系统级信号，受其他程序影响。

### 经典增强版

经典增强版 `classic-pro` 采用经典大字封面和开场字幕，先读目标词（原开场已以该词起头时不重复）。仅例句和记忆提示使用 `example-1.png` 至 `example-3.png` 和 `memory.png`，不读取或生成主图。例句图不齐则整组回退，记忆图独立回退。成片文件名包含 `-classic-pro`。使用 `--align-speech` 开启逐词跟读：

```bash
npm run generate -- meticulous --template classic-pro --language en --voice Bill --speed 1.1 --align-speech --dry-run
```

### 图文版

单词、批量和工作台新任务默认使用图文版 `illustrated`。要用纯文字版，请指定 `--template classic`。已有输入文件和已保存预设中明确指定的模板仍然有效。

在 `public/illustrations/<小写单词>/` 放 3:2 横版 PNG：`hero.png`、`example-1.png` 至 `example-3.png`、`memory.png`。主图用于开场和结尾看图回忆，记忆图用于记忆提示。释义、搭配、易混词可以分别提供 `definition.png`、`usage.png`、`contrast.png`，否则复用主图。这三个可选图位只读取本地文件，不增加付费绘图次数。例句图须三张齐全；缺图且无法复用的场景使用经典版。全部缺图时，成片仍可能是纯文字版。

```bash
npm run generate -- ambivalence --language en --voice Bill --speed 1.1 --dry-run
```

去掉 `--dry-run` 按正常流程生成新版本。`public/` 下的插画是本机素材，不随 Git 同步。未开启 `--align-speech` 时，图文版根据口播文本估算例句和搭配的切换位置，再就近匹配人声停顿，结果保存在分镜 `visual.itemStarts`，单位为镜头内秒数。

手工图优先，其次是缓存。若配置了 `IMAGE_API_KEY`，命令行正式生成时即使省略 `--template`，也可能为缺图发起付费绘图请求。留空可禁用，单独配置 `OPENAI_API_KEY` 不会触发绘图。`IMAGE_MODEL` 默认 `gpt-image-1.5`。`IMAGE_FORCE_REGEN=example-2` 刷新一张，`1` 刷新全部，不覆盖手工图。

### 给旧片换插画，保留原声

```bash
npm run illustrate:existing -- examples/illustrated-lessons.json --dry-run
npm run illustrate:existing -- examples/illustrated-lessons.json
```

按[示例清单](examples/illustrated-lessons.json)填写单词、语言、原片路径、总帧数 `frames` 和七镜起始帧 `starts`（从 0 开始，按转场开始帧计）。原片须在 `output/final/` 或其 `posted/` 下，为 1080×1920、30 fps、60～120 秒、单条 AAC 音轨。请先确认词库文案与原片口播一致；工具不做语音转写。

预检仅读取本地词库、原片和插画，缺基础图时停止。正式运行逐条渲染画面，直接复制原音轨，校验总帧数及 AAC 码流 SHA-256 后写入 `output/previews/`。同名预览自动加序号；不覆盖原片和共享快照，不调用配音或绘图服务。

## 9. 当前默认输入与限制

输入参数 schema 位于 [input.ts](file:///Users/bytedance/ai-video/src/models/input.ts)。

当前约束：

- `topic`：必填
- `language`：默认 `zh`（双语讲解）
- `lesson`：默认 `full`，可选 `quick`、`standard`、`ielts`
- `duration`（秒）：完整版 60～120（默认 90），快速版 30～45（36），标准版 60～90（75），雅思进阶版 90～120（105）
- `style`：默认 `modern-tech`
- `audience`：默认 `General`

项目当前实际最常见的使用方式是：

- `topic`: 单词
- `language`: `zh`
- `duration`: `90`
- `style`: `vocabulary-cinematic`
- `audience`: `English learners`

## 10. QA 说明

QA 逻辑位于 [qaAgent.ts](file:///Users/bytedance/ai-video/src/agents/qaAgent.ts)。

当前 QA 主要检查：

- `storyboard` schema 是否合法
- 场景时长是否合法
- 场景 narration 是否为空
- 配音文件是否存在
- 背景音乐是否存在
- 字幕是否存在
- 预览帧是否存在
- 最终 MP4 是否有音视频流，尺寸、时长是否与分镜一致

QA 还会检查口播是否在不同小节里复述同一层意思。开场、释义、用法和对比里如果出现相同的三词内容片段（例如 hook 和 meaning 都说 `means extremely angry`），脚本阶段会丢掉这次文案并自动重写，最多 3 次。例句段如果再用 “these examples show” 把刚念过的句子总结一遍，同样会触发重写。词库稿本身重复时，会改走 OpenAI 生成新稿。三次仍不通过才停止。配音之后的 QA 只作为兜底。

## 11. 当前项目状态

这份中文版 README 基于当前仓库状态整理，和最初的 Remotion 初始化 README 不同，它已经反映了本项目现在的真实用途：

- 不是一个纯空白的 Remotion 模板
- 而是一个可以批量生成英语单词视频的项目
- 项目里已经包含若干真实生成产物与音色测试路径
- 支持完整版、快速记忆版和倒计时填空结尾

## 12. 常见问题

### 1. 如何添加新单词？

在 `data/words/catalog.json` 添加一个结构化词条即可，不需要修改 TypeScript。纯英文词条使用 `"style": "en"`，双语词条使用 `"style": "bilingual"`；同一个单词可以同时保存两种版本。若配置了 `OPENAI_API_KEY`，缺少的语言版本也可以由单词专用生成器创建脚本。

### 2. 为什么不同音色下时长差很多？

因为：

- `INDEX_TTS_DURATION_FACTOR` 会直接影响节奏
- 不同音色本身说话速度也不同
- 各场景最终时长会根据真实音频长度确定
- 完整版在 60～120 秒之间浮动，快速版为 30～45 秒

### 3. 为什么有时后台命令不怎么刷日志？

模型冷启动和长句合成可能耗时较长。先查看终端的 IndexTTS 加载、分镜完成信息及任务 `status.json`。不要重复启动正在运行的批次；中断后可以用原命令加 `--resume`。

## 13. 推荐工作方式

如果你要长期继续维护这个项目，推荐按下面的习惯使用：

1. 先确定音色和语速
2. 优先把高频单词加入 `data/words/catalog.json`
3. 用 `npm run generate -- ...` 走标准主管线
4. 只在快速试词时使用一次性脚本方式
5. 提交代码时，尽量把“逻辑修改”和“生成产物”分开提交

## 14. 后续可继续优化的方向

详见 [task.md](task.md) 中的生产验收和教学模板任务。

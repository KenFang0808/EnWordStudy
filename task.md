# 英语单词视频升级任务清单

按生产稳定性 → 生成性能 → 图文样片的顺序推进 P0。`[x]` 表示已实现并验证；未勾选项即使已有部分实现，也仍需验收。每次迭代把验证范围记在文末。

## 第一阶段 · 生产稳定性（P0）

- [x] `advocate` 按上下文、封面 IPA 和词性区分动词与名词；未知多音词不强制选择词典首个读音。
- [x] 修复已覆盖词族的派生词、复数和过去式标音，包括 `anomalies` 和 `exacerbated`；保留人工校音优先级。
- [x] 新增 `record`、`permit`、`estimate` 等 22 组多音词的重音或词尾规则，用词性、邻近语法和词典选择读法。语境不明且没有明确词性时不强制标音。
- [x] 导出三词的[原速和慢速试听合集](data/reviews/voice-f7w8wrp6/listen.wav)及[音素复核记录](data/reviews/voice-f7w8wrp6/report.json)，可用 `npm run review:voice` 复跑。
- [ ] 人工抽听 `advocate`、`profound` 和 `exacerbate`，核对 IPA、音素与实际听感。重点复核 `exacerbate` 的词尾 /t/ 与 /d/，不能仅据模型偏好判错。
- [x] 单词、批量命令支持音色、语速、语言，无需改 `.env`。
- [x] 同一视频固定音色，指定音色失败时禁止中途换声。
- [x] 分离各任务的脚本、分镜、音频和预览，避免串词。
- [x] 批量按范围取词、去重、串行处理；整批持锁，拒绝并发启动。
- [x] `--resume` 校验成片摘要、音视频流、分辨率和时长再跳过，未完成项可重试。
- [x] 远程脚本遇到 502/503/504 时最多额外重试一次；续跑、局部重配时复用相同写作要求下的已验收文案，优先采用本地词库。
- [x] `--dry-run` 离线检查词库、文案、音色、模型文件和渲染命令，列出缺图；不合成、不计为成片。
- [x] 记录任务状态、阶段耗时、音色配置和成片版本；状态记录不保存密钥或服务端错误正文。
- [x] 非预检任务在音色配置、文案或分镜准备失败时记录阶段、耗时和错误类型。`npm run generate -- --check-model --voice Bill` 单独加载并释放真实模型，不生成配音。

## 第二阶段 · 生成性能（P0）

- [x] IndexTTS 在单条视频内复用同一个模型实例，全部缓存命中时无需加载。
- [x] 同一批次内跨词复用模型，按需加载，音色或模型文件变化时重启，批次结束后回收。`INDEX_TTS_BATCH_REUSE=0` 可关闭。实测连续片头和进程峰值，模拟异常退出后恢复。
- [x] 监测同一课连续 5 条完整图文版的模型常驻、渲染内存压力与吞吐量，每条重配开场、复用六镜。
- [x] 实测 3 个不同单词、共 21 镜的空缓存批次，记录内存压力和每小时可生成的新课数量。
- [x] 增加 `INDEX_TTS_BATCH_REUSE=auto`：macOS 在配音结束时报告警告或严重压力则先释放模型再渲染；模拟验证回收、缓存命中及重载。
- [x] 用相同三词对比 `auto` 和强制常驻的峰值压力、总耗时。连续实测完成，本次用时较短，但系统压力峰值没有降低。
- [x] 音频按实际配音文本、语言、音色内容、时长系数和模型文件等缓存。
- [x] 可单独重配指定场景，重新计算时长和字幕；按帧补齐最低时长。
- [x] 可复用已保存的分镜和素材仅重新渲染。
- [x] 生成片头供试听，不必等完整视频。
- [x] 检查 IndexTTS 音频可解码性、时长和缓存完整性，损坏缓存按需重建。
- [x] `audio-qa.json` 记录人声峰值、均方根电平、最长静音和估算语速，标记低音量、长停顿、疑似削波及异常语速。IndexTTS 新生成的静音镜头自动重试一次，再失败则保留旧缓存。
- [x] 接入本地英文语音对齐，比较标注读法、词典变体和指定易错音。仅一种候选时只提供时间定位，候选顺序影响结果时标为不确定，不评分重音。
- [x] 用真实 IndexTTS 和 Remotion 对比整课首次生成、缓存命中和局部重做的性能，核对复用片段的内容摘要。

## 第三阶段 · UI 与图文升级（P0）

- [x] 新增深色图文模板，使用 `ambivalence` 和测试图检查七个场景的渲染。
- [x] 用 8 张 3D 卡通风格插画完成 `ambivalence` 七镜样片、十张关键帧和经典版封面对比。
- [x] 视觉方案已确认，推广到 `anomaly`、`arduous`，各制作 8 张独立插画并导出完整英文图文版。
- [x] `illustrate:existing` 支持按[帧清单](examples/illustrated-lessons.json)批量替换旧片画面。仅用本地词库和插画，复制原音轨，核验后另存至预览目录。
- [x] 实现可选绘图接口、有限重试、按场景回退经典版；用模拟响应验证。
- [x] 根据释义、例句和记忆钩子生成含统一人物设定的绘图提示词。
- [x] 用参考图统一样片角色与材质，检查插画裁切、手势和路牌方向。
- [ ] 单独验证项目 `IMAGE_API_KEY` 绘图接口的出图一致性和无水印要求。样片使用本地插图，未调用该接口。
- [x] 每课 5 个基础图位，支持手工素材优先、缓存、复用和单张重生成。另支持释义、搭配和易混词 3 张可选本地插画。
- [x] 图文封面：首帧显示单词、音标、词性，字号随词长调整。
- [x] 核心释义：用获奖与工作压力并存的场景解释矛盾情绪，突出核心释义，封面不重复叠加口播字幕。
- [x] 常见搭配：按短语位置和配音停顿逐条高亮卡片。
- [x] 情景例句：三句独立配图，按文本长度估算并匹配附近停顿；三图不齐时整镜回退。
- [x] 易混词：用灰色心形与双色心形对比冷漠和矛盾情绪，配合辨析要点。
- [x] 记忆场景：用一手邀请、一手阻拦表现 `memoryHook`。
- [x] 结尾：复用主图，先隐藏词名提问，再显示答案和使用提示。
- [x] 缓慢缩放、轻微平移、场景淡入淡出，检查 1080×1920 成片关键帧，预留右侧和底部空间。
- [ ] 抖音真机检查按钮、底部安全区及长词和中英混排；评估是否需要分层视差。
- [x] 单词、批量及工作台新任务默认使用 `illustrated`，可指定 `--template classic`；支持中英文预检，缺图场景仍回退到经典版。
- [x] 经典增强版 `classic-pro`：经典大字首屏，先读目标词并保留开场字幕，仅例句和记忆提示配图；支持独立续跑、工作台预设和发布统计。

## 第四阶段 · 内容竞争力（P1）

- [x] 支持 `--hook` 情境式开头，图文版先显示首句，最多 3 秒后切换至释义。可一次生成多个版本用于对比；实际留存效果待发布后评估。
- [x] 英文 IndexTTS 支持 `--align-speech`：人声逐词时间戳、按停顿分段、字幕和图文例句跟读高亮。普通字幕和动态字幕均限制在下一镜起点之前。
- [x] 补齐双语语音对齐、中文分词及英文逐词高亮，检查 `courtesy` 实片长句换行、字幕与卡片间距。平台按钮遮挡仍需真机确认。
- [x] 统一 100 组词族，经典和图文封面均以单色显示 IPA，保留原有重音符号。
- [x] `--quiz` 可为完整版加入图文填空，读完题目后倒计时 3 秒，再揭晓、复读答案与完整例句并显示关注引导。缺图时使用文字题。
- [x] 快速记忆版 `--lesson quick`（30～45 秒）：开场释义、例句、联想记忆、看图填空、答案跟读。默认含互动结尾，独立命名和续跑。
- [x] 标准教学版 `--lesson standard`（60～90 秒，默认目标 75 秒）：保留七镜及完整例句。
- [x] 雅思进阶版 `--lesson ielts`（90～120 秒，默认目标 105 秒）：写作改写和口语展开练习。
- [x] 教学模板可与纯英文、中英双语及视觉模板组合。新增两版均支持互动结尾；真实模型回归单独验收。

## 第五阶段 · 产品化（P1）

- [x] 本地中文[制作工作台](docs/studio.md)，`npm run studio` 启动。
- [x] [词库管理与分类](docs/library.md)，支持语言、分类及全文筛选。
- [x] 本地音色管理、原始 WAV 试听及默认音色选择。
- [x] 插画检查、导入、替换与备份。
- [x] 内置视频模板和浏览器本地自定义预设。
- [x] 批次排队、撤销、重试、逐词进度和基于同类成功样本的剩余时间估计。
- [x] 成片预览、分段下载、收藏与历史版本管理。
- [x] [发布记录](docs/publish.md)按词、文件摘要和作品 ID 防重；工作台入队、开跑前复核，直接使用 CLI 仍可有意制作变体。

## 第六阶段 · 发布与数据优化（P2）

- [x] [核对抖音官方能力与定时限制](docs/douyin.md)。公开创建视频接口未列定时参数，不能假定个人账号可用代投稿。
- [ ] 在应用满足主体要求、权限获批且用户授权后接入发布流程，真实提交需单独确认。
- [x] 自动生成标题、简介、话题标签及首帧封面，导出手动上传包。
- [x] 管理草稿、已打包与已发布状态，支持手动导入已授权的播放、点赞、收藏等累计指标。
- [x] 按有效播放量加权分析前 3 秒留存及完播率，对比音色、模板、时长；缺失指标不当作 0。
- [x] 根据可比较的同词性历史表现推荐下一批未制作单词；无历史样本时不生成推荐。
- [ ] 使用实际授权数据验证复盘和推荐，平台自动采集须另行确认权限与字段。

## 贯穿各阶段 · 工程质量

- [x] 词库版本管理、手动与自动备份、差异对比和整库恢复，保存在 `data/words/history/`，与生成产物分离。
- [x] 单元测试与隔离 CLI 集成测试，可用 `npm test` 离线运行。
- [x] 真实 IndexTTS + Remotion 成片回归，覆盖英文雅思版、双语标准版及三词批量生产。连续 `auto` 性能对比单独验收。
- [x] 图片格式和比例、音频有效性、成片音视频流、分辨率与时长检查。
- [x] 同步 `.env.example`、中英文 README 的生成参数和任务目录。
- [x] 清理不再注册的 `Root.tsx`、`DemoVideo`、`HelloWorld` 示例及专用场景查找函数，保留 `VocabularyRoot` 和兼容旧快照的渲染场景。
- [x] 统一中英文文档中的词库来源、默认七镜、快速版和互动结尾说明，移除过时的通用演讲和轮换结尾描述。
- [x] 配置 GitHub Actions：PR、推送 main 或手动触发离线测试、静态检查和 NumPy 对齐测试。本机检查配置，未推送，远端执行待确认。

## 需要人工或外部授权的验收

本地自动验收已结束。以下 5 项仍未勾选，没有发起付费绘图、对外发布或拉取平台数据：

1. [试听三词](data/reviews/voice-f7w8wrp6/listen.wav)，重点听 `exacerbate` 尾音，反馈有问题的时间点。
2. 明确是否允许使用项目绘图接口及最大出图数量，再抽查角色一致性和水印。
3. 依照[真机检查步骤](docs/douyin.md)检查长词、双语字幕和右侧按钮，记录机型与遮挡位置。
4. 核实抖音应用主体与已获批能力，真实发布需另行确认。无需在聊天里提供密钥。
5. 按[指标格式](docs/publish.md#数据口径)提供已授权、同一观察周期的真实作品数据，验证复盘和推荐。

## 验收记录

- 第十一轮 · [auto 连续实测](data/benchmarks/anomaly-TFYGy0/batch.json)对比[强制常驻基线](data/benchmarks/anomaly-WA19xT/batch.json)。两次均从空缓存开始，英文图文版、woman-09、时长系数 1.2，三份 `speech.json` 分别完全相同。`auto` 用时 1373.44 秒，7.86 条/小时；强制常驻用时 2046.38 秒，5.28 条/小时。本轮总耗时少 32.9%，但两次运行间有字体、构建配置和系统负载差异，不能将差值归因于释放策略。
- 第十一轮 · `auto` 三次均在压力等级 2 时于渲染前释放模型，加载 3 次、复用 0 次，最长采样间隔 2.029 秒。强制常驻加载 1 次、复用 2 次。模型峰值 RSS 均为 6953 MiB，渲染进程树采样峰值分别为 3495 和 3627 MiB；系统压力逐课峰值分别为 4/4/4 和 4/2/2，未观察到系统峰值改善。
- 第十一轮 · [anomaly](data/benchmarks/anomaly-TFYGy0/output/final/anomaly-woman-09-1p2x-v1.mp4)、[arduous](data/benchmarks/anomaly-TFYGy0/output/final/arduous-woman-09-1p2x-v1.mp4)、[ambivalence](data/benchmarks/anomaly-TFYGy0/output/final/ambivalence-woman-09-1p2x-v1.mp4) 均为 1080×1920 H.264/AAC，三片完整解码通过，21 镜音频信号无告警。`npm test` 95 项、Python 双语对齐 3 项、`npm run lint`、`git diff --check` 均通过。

- 第十轮 · [anomaly 英文雅思进阶版](data/benchmarks/anomaly-BgbLVl/output/final/anomaly-woman-09-1p2x-ielts-v1.mp4)（[九镜预览](data/benchmarks/anomaly-BgbLVl/scenes.png)），woman-09、时长系数 1.2，2874 帧（95.8 秒），29 条字幕。复用 6 镜，重新合成辨析、写作、口语。 [courtesy 双语标准版](data/benchmarks/courtesy-YCIYEA/output/final/courtesy-woman-11-1p2x-standard-v1.mp4)（[七镜预览](data/benchmarks/courtesy-YCIYEA/scenes.png)），woman-11、时长系数 1.2，2170 帧（72.33 秒），14 条字幕。两片均为 1080×1920、30 fps，每镜均有插图及对齐时间戳，全片解码通过，音频信号无告警。已查看逐镜抽帧，未替代实际听感和真机验收。
- 第十轮 · 双语首次实测 7 镜配音完成后，Chrome 连接超时。新增仅在浏览器启动连接超时时重试一次的逻辑，隔离测试确认不会重复合成或重试其他错误。单独重试未解决本机启动超时；将 Tailwind 扫描范围限定到 `src` 后，在新工作目录用 `node --experimental-strip-types --experimental-default-type=module tests/render-formats.mjs standard data/benchmarks/courtesy-pI7ZR3` 复用 7 镜配音，77.59 秒内成功完成预检、对齐、渲染与验收。英文复跑使用 `ielts data/benchmarks/anomaly-rQhCar`。
- 第九轮 · `npm test` 94 项通过，工作台 6 项隔离测试包含同时提交、历史防重、排队期间新增发布记录和数据损坏。只读联调本地接口：76 条词条（66 英文、10 双语）、27 款音色、83 个视频、60 个历史防重词；无人工确认的发布与指标，未触发真实上传、导入或推荐。浏览器交互及手机遮挡未实测。渲染字体改为随项目打包 Space Grotesk 500/700，Remotion 打包、类型检查及静态检查通过。
- 第九轮 P0 · 首次 `auto` 的 [anomaly](data/benchmarks/anomaly-rQhCar/output/final/anomaly-woman-09-1p2x-v1.mp4) 和 [arduous](data/benchmarks/anomaly-rQhCar/output/final/arduous-woman-09-1p2x-v1.mp4) 使用 `--render-only` 恢复，无需重配音。两片与首轮 [ambivalence](data/benchmarks/anomaly-rQhCar/output/final/ambivalence-woman-09-1p2x-v1.mp4) 均已通过完整解码。补渲染不计入连续生产基准。
- 第八轮 · 英文 `anomaly` 雅思图文版、双语 `courtesy` 标准图文版均通过 `--align-speech --dry-run`。`lesson-format` 和 `pipeline` 共 20 项测试通过，含两种语言、两套视觉、带或不带互动结尾的 16 种组合及 CLI 独立续跑。隔离测试使用模拟配音与渲染器，实际运行 FFmpeg。独立 Python 测试 3 项、`npm run lint`、`git diff --check`、CI YAML 结构检查通过。新增实片验收脚本 `tests/render-formats.mjs`。
- 第八轮 P0 · [首次 auto 实测](data/benchmarks/anomaly-rQhCar/batch.json)记录 3 次加载、0 次复用，三次配音后系统压力均为 2，均先释放模型。`anomaly` 第 635 帧、`arduous` 第 1638 帧渲染超时，`ambivalence` 成功且全片解码通过。该次只完成 1/3，不能用来比较新词产能。后续渲染单帧超时调至 90 秒，基准保留中断记录，队列未完成或采样间隔超过 30 秒时不报告吞吐量。
- 第七轮 P1 · [anomaly 快速记忆版](output/previews/anomaly-woman-09-1p2x-quick-quiz.mp4) · [十帧预览](output/previews/anomaly-quick-quiz-scenes.png)。英文 woman-09、时长系数 1.2、情境开头、逐词对齐。复用片头和记忆镜头，新配其余三镜。1080×1920、30 fps、997 帧（33.23 秒）。18.80 秒出题，22.70～25.70 秒倒计时，25.70 秒揭晓。混音实测提问、倒计时、答案开头分别为 −23.90、−69.17、−22.49 dBFS。全片解码通过。`courtesy` 快速版完成双语对齐预检，未实际合成。
- 第七轮回归 · `npm test` 60 项、`npm run lint`、`git diff --check` 通过。首次隔离预览遇到渲染器启动超时；保留五镜音频，隔离测试改为仅复制英文对齐依赖后，完整管线和成片音量验收均通过，无残留渲染进程。可用 `node --experimental-strip-types --experimental-default-type=module tests/render-practice.mjs <基准目录> anomaly woman-09 1.2 "Which duck stands out? The yellow one is an anomaly."` 复跑。测试产物留在本机。
- 第七轮 P0 · [三词空缓存记录](data/benchmarks/anomaly-WA19xT/batch.json)。`npm run benchmark:batch -- --cold examples/cold-words.txt woman-09 1.2`，本机 MPS、英文图文版。依次生成 [anomaly](data/benchmarks/anomaly-WA19xT/output/final/anomaly-woman-09-1p2x-v1.mp4)、[arduous](data/benchmarks/anomaly-WA19xT/output/final/arduous-woman-09-1p2x-v1.mp4)、[ambivalence](data/benchmarks/anomaly-WA19xT/output/final/ambivalence-woman-09-1p2x-v1.mp4)，21 个合成请求，模型加载 1 次、复用 2 次。共 2046.38 秒，约 5.28 条新课/小时，配音阶段占 83.0%。三片均为 1080×1920、七镜配图，完整解码通过，音频信号无告警，未遗留生成锁或工作目录。
- 第七轮 P0 · 上述基准强制模型常驻，模型峰值 RSS 6953 MiB，渲染阶段进程树 RSS 采样峰值依次为 3627、3521、2845 MiB。macOS 系统压力由初始 1 升至最高 4（严重），后两课峰值均为 2（警告）。系统压力也受其他进程影响。常规任务现默认在渲染前按压力释放模型，不改用户 `.env`；显式 `1` 强制复用，`0` 每词释放。
- 第六轮 P0 · [五版情境开头对比](output/previews/anomaly-opening-comparison.mp4)（23.5 秒）· [封面](output/previews/anomaly-opening-frames.png) · [队列实测](data/benchmarks/anomaly-vbYeaH/batch.json)。`npm run benchmark:batch -- data/benchmarks/anomaly-aW8BYe examples/anomaly-hooks.txt` 串行生成 5 条 `anomaly` 完整英文图文版，耗时 585.50 秒，模型加载 1 次、复用 4 次。5 个片头摘要不同，其余 6 镜各自一致，五片和合集完整解码通过。折合每小时 30.74 条同课变体，不代表新词产能。
- 第六轮 P0 · 模型进程峰值 RSS 为 6858 MiB。每 2 秒采样的渲染阶段进程树 RSS 峰值依次为 3113、3176、3136、3106、3048 MiB，未逐条上升；macOS 内存压力最高为 2（警告）。两种峰值的时段和统计口径不同，进程树汇总会重复计入共享页，也不反映完整的压缩内存及 GPU 占用。完成后无生成锁和模型工作进程残留。
- 第六轮 P1 · [courtesy 双语原声版](output/previews/courtesy-woman-11-1p2x-v1-illustrated-aligned-2.mp4) · [七镜十帧](output/previews/courtesy-bilingual-balanced.png)。1080×1920、30 fps、2933 帧，完整解码通过，AAC 码流 SHA-256 与原片一致。逐镜对齐 346 个汉字或英文单词，其中 342 个有直接声学依据，不是发音准确率。核验 24 条字幕的词序与时间边界，三条例句在镜头内 0、5.4、10.8 秒换图。复查修正了记忆页单字落行问题。新配音流程通过双语预检，本次实际渲染用的是旧片原声。
- 第六轮回归 · `npm test` 55 项、独立 NumPy 对齐测试 3 项、`npm run lint` 和 `git diff --check` 通过。中英文 README 已补充安装、预检、对齐、变体和批量基准命令。模型、插画及预览仅在本机保存。
- 第五轮 · [anomaly 英文逐词高亮成片](output/previews/anomaly-woman-09-1p2x-aligned.mp4) · [字幕和例句抽帧](output/previews/anomaly-aligned-scenes.png)。用本轮空缓存生成的七镜快照跑 `--render-only --align-speech`，预览复用本轮首次成片 AAC，码流 SHA-256 一致。1080×1920、30 fps、2212 帧，完整解码通过。21 条字幕的词序和有效区间均已检查，三条例句在镜头内 0、4.80、9.44 秒换图。`ambivalence` 另验七镜对齐。`npm test` 51 项、`npm run lint`、`git diff --check` 通过。试听、基准与预览文件仅在本机保存。
- 第五轮 P0 · 发音：Bill 1.1 三个片头离线复核，`advocate`、`profound` 在给定候选中更接近标注，`exacerbate` 两种候选顺序都偏向尾音 D，待人工确认。保持录音不变，故意替换三词的音素提示均能触发复听。另用 `anomaly` 真实七镜检查含复数在内的 12 个标注位置；只有一种候选的词不能判断读音对错。
- 第五轮 P0 · [本机整课基准](data/benchmarks/anomaly-aW8BYe/report.json)：`npm run benchmark:lesson -- anomaly woman-09 1.2`，英文图文版。空缓存 816.94 秒、全命中 56.54 秒、仅重配片头 281.75 秒，分别发起 7、0、1 次推理，模型进程峰值 RSS 分别为 6953 MiB、未加载、6857 MiB。全命中七段、重配后其余六段 MP3 摘要与首次相同。三片分别为 2212、2212、2226 帧，七镜均有插画，完整解码通过，音频信号无告警。为单次本机测量，不替代长队列压力测试。
- 第四轮 P0：[封面](output/previews/anomaly-arduous-covers.png)、[anomaly 成片](output/previews/anomaly-woman-09-1p2x-v1-illustrated.mp4)（[十帧总览](output/previews/anomaly-illustrated-scenes.png)）、[arduous 成片](output/previews/arduous-woman-09-1p2x-v1-illustrated.mp4)（[十帧总览](output/previews/arduous-illustrated-scenes.png)）。英文 woman-09、时长系数 1.2，1080×1920、30 fps，分别为 2238 和 2385 帧。两片完整解码通过，AAC 码流 SHA-256 分别与各自原片一致。实测例句换图帧为 1166 / 1312、1303 / 1443，距所选停顿中点均不足一帧。`npm test` 44 项通过，`npm run lint` 通过。插画与视频仅保存在本机。
- 基线：`npm run lint` 通过。旧批量预演把 20 条都记作成功，但第二批雅思词表只有前 10 个可由本地英文词库生成。`advocate` 的动词被标为名词，`anomalies` 漏标。
- 首轮 P0 回归：`npm run lint`、`git diff --check` 通过，`npm test` 27 项全部通过。
- 第二轮 P0 回归：`npm test` 38 项通过，覆盖新增多音词、模型复用、切换音色、崩溃恢复、静音重试、分镜质检、模型自检和模拟云端稿件续跑。`npm run lint` 通过。
- 第三轮 P0：[图文样片](output/previews/ambivalence-bill-1p1x-illustrated.mp4)、[封面对比](output/previews/ambivalence-cover-comparison.png)、[七镜总览](output/previews/ambivalence-illustrated-scenes.png)。本地素材位于 `public/illustrations/ambivalence/`，媒体不随 Git 同步。样片为英文 Bill 1.1，1080×1920、30 fps、2620 帧，约 87.38 秒。原片 AAC 码流 SHA-256 与样片一致，完整解码通过；例句在镜头内 5.28 和 10.35 秒切换。`npm test` 41 项、`npm run lint`、`git diff --check` 均通过。
- 独立模型自检：`--check-model --voice Bill` 在本机 MPS 上加载耗时 68.6 秒，正常释放，无音视频产物和遗留生成锁。
- 第二轮本机 MPS 实测：`npm run generate:batch -- --file tests/voice-review.txt --voice Bill --speed 1.1 --language en --preview-voice`。`advocate` 复用缓存，`exacerbate` 和 `profound` 共用一次 43.2 秒的模型加载，分别合成 6.14 秒和 7.64 秒的片头。进程峰值 RSS 均为 6858 MiB。这批耗时约 248 秒，三词全命中缓存时约 2.9 秒；三个片头的信号检查均未触发警告，未验收实际读音。
- 本地预检：`data/ielts-advanced-2.txt` 英文版 10 条就绪、10 条缺词条，按预期返回非零；`courtesy` 双语图文版通过并提示 5 个图位缺失。
- 本机 IndexTTS：`advocate` 英文片头，Bill、时长系数 1.1，音频 8.03 秒。首次命令约 423 秒，重复命中缓存约 2.3 秒。仅为单次片头实测，不代表整课速度或发音验收。
- Remotion：`node --experimental-strip-types --experimental-default-type=module tests/render-smoke.mjs` 使用本地 `ambivalence` 英文词条渲染经典封面和 7 个图文场景，各 1080×1920。使用测试图，未调用付费绘图服务。
- 集成测试替代了模型推理与 Remotion 渲染，实际运行 Python、FFmpeg 和 ffprobe，验证了分镜复用、缓存损坏恢复、断点续跑和仅重渲染。使用示例见 [中文操作说明](README.zh-CN.md#预检试听和续跑)。

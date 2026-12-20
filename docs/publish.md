# 本地发布与复盘

在本机管理服务中访问 `/publish.html`。模块不接入抖音、不登录、不上传、不采集、不安排定时任务；“已发布”和授权均来自操作人确认，无法核验平台状态。没有平台返回值时，不会根据文件时间、渲染成功、下载或目录位置构造 ID、发布时间和指标。

参阅[抖音授权范围与真机验收步骤](douyin.md)。在项目根目录运行 `npm run studio` 启动[工作台](studio.md)。

## 操作

1. **选片建稿**：从 `output/final` 或 `output/previews` 选择 MP4，核对识别出的单词、音色和视觉模板。项目文件名按词库最长单词前缀识别；无匹配时退回第一段英文字母。只识别目录直属、英文或数字开头、文件名仅含英文、数字、点、下划线、连字符的常规 MP4。遇到多词、合集、旧命名或缺词条请人工检查，不确定时勿导出。不会读取基准目录或修改成片。
2. **核对文案与封面**：使用当前本地词库（优先双语）生成标题、简介和话题；没有词条时只用单词和通用文案。封面为对应视频的实际首帧 JPEG，按需提取。请核对词义、画面、平台字数和格式要求。音色、模板由人核实填写，未知留空；时长用 `ffprobe` 读取。
3. **导出上传包**：ZIP 内仅有 `video.mp4`、`cover.jpg`、`caption.txt`。解压后在平台手工上传、核对并发布。打包成功即标为 `exported`，不表示下载成功或作品已上线。下载中断时，核实尚未发布后可明确选择重新下载。已发布记录不能再次导出或放弃。
4. **回填**：成功后填写真实作品 ID（字符串，保留前导零，避免数字精度损失）和可选的实际发布时间。未知时间留空。以前已发布的作品可选择“补录历史”，关联 `output/final/posted/` 中的文件，或无文件时手动填写单词和可选实际时长。历史文件本身仅为防重线索。同词有多个版本时先核实目标作品；当前按单词只登记一条，不合并多个作品的统计。
5. **导入及复盘**：粘贴或选择本机 JSON 数组，确认授权与口径一致。导入是最新累计快照整条替换，不是增量。无自动抓取、无默认示例指标。请保留原始授权导出文件。不要录入令牌、Cookie 或个人资料。

## 生产端防重约定

`studio/publish.mjs` 导出以下只读函数，`root` 默认为 `process.cwd()`，应指向项目根目录：

- `await publishedWords(root)` → `Set<string>`，只含人工确认、已绑定作品 ID 的词。
- `await blockedWords(root)` → `Set<string>`，还包含草稿、已打包以及 `posted` 目录可识别的历史词。**生产防重使用此集合**。普通成片和预览不算已发布，制作端如需阻止重做未发布成片，应另核对成片库与队列。
- `normalizeWord(word)` → NFKC、去首尾空格、合并空白并转小写。不同语言、音色、模板和版本都按同词处理。无记录文件时视为空；读取或校验失败会抛错，调用端应停止，不应降级为空集合。

工作台队列在入队及真正开跑前各取一次最新集合，另做批内、排队中去重。若排队期间有词条被登记，整批停止，不会静默跳过某个单词。

这是读取时的快照，不会替调用方加生成锁或拦截直接运行的 CLI。发布模块建稿时还校验已登记视频的 SHA-256；已登记作品 ID 不得复用。导出前复核 `posted` 和源片摘要；源片被替换时需核实后放弃旧草稿再建稿。人工上传、跨机器或未登记的外部作品不在自动防重范围内。

## 本地接口

Node 22，服务入口校验本机 Host、写入 Origin 并将原始 `IncomingMessage`、`ServerResponse`、`URL` 传给 `await handle(req, res, url)`。测试可用 `createPublishHandler(root)` 指定隔离根目录。以下路径均以 `/api/publish` 开头。POST 使用 `application/json`，最多 512 KiB，拒绝多余字段。错误返回非 2xx 和 `{error}`，冲突或写锁占用为 409。

- `GET /api/publish`：`{records,files,words,blockedWords,analysis}`。`files` 含 `{file,word,historical}`；`records` 按建档倒序，`id` 是本地 UUID，`platformId` 是外部作品 ID。
- `GET /words`：`{words:string[],blockedWords:string[]}`，语义分别同上述两个集合。
- `GET /cover?id=<本地 UUID>`：首帧 `image/jpeg`，不落盘。
- `POST /draft`：`{file,voice?,template?}`，必须选清单中非历史文件。`template` 为 `classic`、`classic-pro`、`illustrated` 或 `null`。成功返回 `{record}`，状态 `draft`。
- `POST /export`：`{id,repeat?}` → `application/zip`，状态 `exported`。已打包时必须显式传 `repeat:true`。
- `POST /confirm`：`{id,platformId,confirmed:true,publishedAt?}`，只接受已打包记录，返回 `{record}`，状态 `published`。
- `POST /history`：`{word,platformId,confirmed:true,publishedAt?,voice?,template?,file?,duration?}`，人工补录已发布作品，返回 `{record}`。如选文件，只接受匹配的 `posted` 文件并使用实测时长；无文件的 `duration` 单位为秒。
- `POST /discard`：`{id,confirmed:true}`，仅放弃未发布记录，返回 `{discarded}`。不删除视频或用户下载到别处的副本。
- `POST /metrics`：`{authorized:true,rows:[…]}` → `{imported}`，不超过 500 条；任一错误整批不写。页面选择文件时只需 `rows` 数组本身。

## 数据口径

每行必填 `platformId`（已登记作品的字符串 ID）、`asOf`（累计截止时间）、`views`（播放数）。时间均为带时区的 ISO 8601 格式，不能晚于现在；`asOf` 不能早于已知发布时间，且须严格晚于同作品上次快照。同批 ID 不得重复。

可选字段未提供即未知，请省略，不能用 0 代填。计数为非负安全整数且不超过播放数。仅当源平台口径可对应到同一总播放分母时导入：

- `retained3s` 为看满 3 秒的播放数，或传 `retentionRate`（0–1），不能同时提供。已知不足 3 秒的作品不接收此项。
- `completed` 为完播数，或传 `completionRate`（0–1），不能同时提供。两项都有时，完播不能高于 3 秒留存。
- `likes` 和 `saves` 分别为点赞数和收藏数。播放为 0 时不能填写比率。

`analysis.overall`、`voice`、`template`、`duration` 使用已发布且已导入的作品，每个作品仅计最新快照。时长分为 ≤45、(45,60]、(60,90]、>90 秒，未知另列。总数只加已知计数，全部缺失返回 `null`；每个比率单独使用有该项且播放大于 0 的作品，分子为对应计数之和（或导入比率 × 对应播放数），分母为这些作品的播放量之和。`coverage` 给出每项有效作品数和播放数；不能计算时比率为 `null`，页面显示“—”。不同作品统计周期、样本规模不一，不能据此推断因果。

`analysis.recommendations` 排除已有记录、历史文件、成片及预览，按词库首要词性对照已导入作品。选用存在候选匹配的首个可用指标：完播率、3 秒留存、收藏率、点赞率，按同词性历史加权值、样本数降序，再按词排序，最多 10 个。显示的是历史分组结果，不是新词预测。无可比数据时 `metric:null, items:[]`。

## 存储与验证

运行时只在已忽略的 `data/publish/` 下维护 `records.json`、写锁 `.lock` 和临时打包文件；写锁覆盖检查和原子替换，下载结束清理临时包。进程异常退出若遗留锁或 `.export-*`，应停服务、确认没有写入并备份记录后再人工清理。需要本机 PATH 中有 `ffmpeg`、`ffprobe`、`zip`，测试另需 `unzip`。

```sh
node --experimental-strip-types --experimental-default-type=module --test tests/publish.test.mjs
```

测试使用独立临时根目录、回环 HTTP 和临时生成的音视频片段，自动清理。不调用平台、真实模型或浏览器，不改项目现有数据。

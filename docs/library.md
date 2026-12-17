# 本地词库管理

在项目根目录运行 `npm run studio`，从工作台打开 `/library.html`。本页只读写本机的词库和历史文件，不调用模型、不生成视频。

## 编辑、查找和恢复

1. 搜索单词、释义或分类，可叠加“纯英文 / 中英双语”和分类筛选。搜索不区分大小写，分类按完整标签匹配。
2. 选择词条编辑，或点“新建词条”。同一词可以有 `en` 和 `bilingual` 两个版本。修改现有条目的单词或语言是**改名**，要保留原条目请新建。分类用中英文逗号分隔，留空为未分类；每个语言版本最多 12 个不同的标签，每个最长 32 个 UTF-16 代码单元。
3. 填写音标、词性、释义、记忆联想、开场、至少三条例句、四个章节和结尾。章节按释义、用法、例句、辨析排列，各需小标题、口播和至少三个要点。保存会检查结构，不代表文案质量、读音或时长已通过生成验收。
4. “手动备份”保存磁盘上整份词库，不含未保存的表单。每次实际修改或恢复前也会自动备份。无变化的保存不会新增版本。
5. “版本历史”中选择快照，按**当前 → 备份**查看恢复将新增、移除或修改的词条，展开可看字段变化。确认后整库恢复；选“恢复前”的快照可撤回。改名在差异里显示为移除旧键、新增新键。

## 文件与故障处理

- 词库仍是 `data/words/catalog.json`。分类直接存为每条的可选 `categories: string[]`。复用 [现有 schema](../src/models/vocabulary.ts)，缺省 `style` 按 `en` 处理；生成器忽略分类。管理端额外检查章节顺序，不接受未知字段，避免静默丢失自定义数据。首次无文件时按空数组处理，浏览不创建目录。
- `data/words/history/<毫秒时间戳>-<manual|save|restore>-<SHA-256>.json` 只含已校验的原始词库字节，与任务、媒体和生成缓存分离。不会读取 `.env` 或把请求头、环境配置写进快照。不要在词条文本中粘贴密钥。历史不自动清理，不随 Git 同步；请将整个 `data/words/` 另行离机备份。
- 写入使用 `data/words/.library.lock/` 目录互斥，比较客户端版本，先完成备份，再以同目录临时文件、`fsync`、复核版本和原子重命名替换词库。冲突时页面保留草稿，请先复制，再刷新合并。外部编辑器不遵守锁，不能排除最终复核和重命名之间的竞争，请避免同时写入。进程崩溃如遗留锁，先停止服务并确认无写入，再手动移除空锁目录。
- 历史文件在对比、恢复时校验摘要及结构。若当前词库损坏，页面拒绝覆盖；先停服并把损坏文件移至词库外保留，再启动工作台，从空库状态选择有效快照恢复。摘要用于发现意外损坏，不是签名。

## 服务接口

服务入口校验本机 Host 和 Origin 后，直接 `await handle(req, res, url)`，从 `studio/library.mjs` 导入。`url` 为 `URL`，请求和响应使用 Node 原始 HTTP 对象。默认以工作目录为项目根目录；测试可传第四个参数指定隔离目录。页面资源为 `/library.html`、`/library.js`、`/library.css`。

- `GET /api/library` → `{revision, entries, history}`。`revision` 是整份文件的 SHA-256，前端本地筛选。历史项为 `{id, createdAt, reason, revision}`。
- `GET /api/library/diff?id=…` → `{revision, id, changes}`，每项 `{key, before, after}`，缺失的一侧为 `null`。
- `POST /api/library/save`：`{revision, entry, originalKey?}`。新建省略 `originalKey`，编辑须传原键（如 `harbor:en`，单词小写），不可覆盖已有的其他键。
- `POST /api/library/backup`：`{revision}`。`POST /api/library/restore`：`{revision, id}`。

POST 使用 `application/json`，上限 512 KiB，成功返回 `{revision, backup}`（未变更时 `backup` 为 `null`），失败返回 `{error}`。版本过期、键冲突或锁占用返回 409，结构或摘要错误返回 422。

仅运行隔离测试（Node 22，无监听端口、真实生成或生产词库写入）：

```sh
node --experimental-strip-types --experimental-default-type=module --test tests/library.test.mjs
```

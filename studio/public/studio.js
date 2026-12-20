const $ = (id) => document.getElementById(id);
const pages = {
  create: "制作新课", jobs: "批量任务", movies: "成片与历史版本",
  voices: "音色管理", art: "插画素材", templates: "视频模板",
};
const stages = {
  "validate-input": "准备", script: "文案", storyboard: "分镜", voice: "合成配音",
  "audio-qa": "音频质检", visual: "匹配插画", music: "配乐", captions: "字幕",
  compose: "合成", preview: "预览帧", qa: "成片质检", render: "渲染",
};
const states = {
  running: "运行中", queued: "等待中", completed: "完成", failed: "失败", cancelled: "已撤销", skipped: "已续用",
};
const slots = {
  hero: "主图", "example-1": "例句 1", "example-2": "例句 2", "example-3": "例句 3",
  memory: "联想记忆", definition: "核心释义", usage: "常见搭配", contrast: "易混词",
};
const size = (n) => n < 1048576 ? `${Math.ceil(n / 1024)} KB` : `${(n / 1048576).toFixed(1)} MB`;
const date = (n) => new Date(n).toLocaleString("zh-CN", { hour12: false });
const time = (n) => n < 60000 ? `${Math.ceil(n / 1000)} 秒` : `${Math.ceil(n / 60000)} 分钟`;
const unique = (values) => [...new Set(values)];
const page = () => Object.hasOwn(pages, location.hash.slice(1)) ? location.hash.slice(1) : "create";
let options = { words: { en: [], zh: [] }, voices: [] }, jobs = [], movies = [];
let reserved = new Set();

function node(tag, text, className) {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  if (className) el.className = className;
  return el;
}
function button(text, action, className) {
  const el = node("button", text, className);
  el.type = "button";
  el.onclick = action;
  return el;
}
function row(...children) {
  const el = node("div", undefined, "row");
  el.append(...children);
  return el;
}
const notice = (text = "") => { $("notice").textContent = text; };
function stored(key, fallback) {
  try { return JSON.parse(localStorage.getItem(`studio.${key}`)) ?? fallback; }
  catch { return fallback; }
}
function save(key, value) {
  localStorage.setItem(`studio.${key}`, JSON.stringify(value));
}
async function api(path, init) {
  const res = await fetch(path, init);
  const body = await res.json();
  if (!res.ok) throw new Error(body.error || "本地操作失败");
  return body;
}
window.addEventListener("unhandledrejection", (event) => notice(event.reason?.message || "请检查本地服务"));
window.addEventListener("error", () => notice("操作失败，请检查浏览器存储权限"));

const selected = () => unique($("words").value.toLowerCase().split(/[\s,，、]+/).filter(Boolean));
const available = () => options.words[$("language").value];
const matching = () => available().filter((word) => word.includes($("search").value.trim().toLowerCase()));
const audioUrl = (name) => `/media/voice?name=${encodeURIComponent(name)}`;
const artUrl = (word, slot) => `/media/art?word=${word}&slot=${slot}`;

function setWords(words) {
  $("words").value = unique(words).join(", ");
  update();
}
let artworkRequest = 0;
async function poster(word) {
  const request = ++artworkRequest;
  $("headline").textContent = word || "Vocabulary";
  $("hero").hidden = true;
  $("placeholder").hidden = false;
  $("format").textContent = $("lesson").selectedOptions[0].text;
  const template = $("template").value;
  const pro = template === "classic-pro";
  const note = pro ? "经典大字开场，先读单词。仅例句和记忆提示配图。" : "";
  $("editArt").hidden = template === "classic" || !word;
  $("artNote").textContent = template === "classic" ? "经典文字版不使用插画。" : note || "选择单词，查看手工主图。";
  if (template === "classic" || !word) return;
  const entries = await api(`/api/art?word=${word}`);
  if (artworkRequest !== request) return;
  if (!pro && entries.some((e) => e.slot === "hero" && e.size)) {
    $("hero").src = artUrl(word, "hero");
    $("hero").hidden = false;
    $("placeholder").hidden = true;
  }
  const relevant = pro ? entries.filter(e => e.slot.startsWith("example-") || e.slot === "memory") : entries;
  $("artNote").textContent = `${note}手工插画 ${relevant.filter((e) => e.size).length}/${relevant.length}。缺图时使用本地缓存或经典画面。`;
  $("editArt").onclick = () => { $("artWord").value = word; };
}

function choices() {
  const visible = matching();
  const words = selected();
  $("choices").replaceChildren(...visible.slice(0, 12).map((word) => {
    const chip = button(reserved.has(word) ? `${word} · 已占用` : word,
      () => setWords(words.includes(word) ? words.filter((w) => w !== word) : [...words, word]),
      words.includes(word) ? "selected" : "");
    chip.disabled = reserved.has(word) && !words.includes(word);
    return chip;
  }));
  if (!visible.length) $("choices").append(node("small", "未找到匹配词条，请切换语言或前往词库补充。"));
  $("addAll").textContent = `添加可用词 (${visible.filter((w) => !reserved.has(w)).length})`;
}

function update() {
  choices();
  const words = selected();
  const missing = words.filter((word) => !available().includes(word));
  const conflicts = words.filter((word) => reserved.has(word));
  $("count").textContent = `已选 ${words.length} 词` +
    (missing.length ? ` · 缺少对应词条：${missing.slice(0, 5).join("、")}` : "") +
    (conflicts.length ? ` · 发布记录或历史文件已占用：${conflicts.join("、")}` : "") +
    (words.length > 100 ? " · 超过 100 词" : "");
  $("submit").disabled = !words.length || words.length > 100 || !!missing.length || !!conflicts.length || !$("voice").value;
  const quick = $("lesson").value === "quick";
  $("quiz").disabled = quick;
  if (quick) $("quiz").checked = true;
  const voice = $("voice").value;
  if (voice && $("sample").getAttribute("src") !== audioUrl(voice)) $("sample").src = audioUrl(voice);
  if (!voice) $("sample").removeAttribute("src");
  const first = words.find((word) => available().includes(word));
  void poster(first);
}
$("search").oninput = choices;
$("words").oninput = update;
$("batch").onchange = update;
$("clear").onclick = () => setWords([]);
$("addAll").onclick = () => setWords([...selected(), ...matching().filter((w) => !reserved.has(w))]);

function settings() {
  const { lesson, template, language, voice, speed, quiz, alignSpeech, resume } = $("batch").elements;
  return {
    lesson: lesson.value, template: template.value, language: language.value, voice: voice.value,
    speed: Number(speed.value), quiz: quiz.checked, alignSpeech: alignSpeech.checked, resume: resume.checked,
  };
}
function apply(config) {
  for (const key of Object.keys(settings())) {
    if (!(key in config)) continue;
    if (typeof config[key] === "boolean") $(key).checked = config[key];
    else $(key).value = config[key];
  }
  update();
  location.hash = "create";
}
$("batch").onsubmit = async (event) => {
  event.preventDefault();
  const words = selected();
  if (!confirm(`确认在本机生成 ${words.length} 条视频？将调用 IndexTTS 与渲染器，写入生成记录和成片。`)) return;
  $("submit").disabled = true;
  try {
    await api("/api/jobs", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ words, ...settings() }),
    });
    location.hash = "jobs";
  } finally { update(); }
};

function describe(config) {
  const label = (id) => [...$(id).options].find((o) => o.value === config[id])?.text;
  return [label("lesson"), label("template"), label("language"), config.voice, `${config.speed} 时长系数`,
    config.quiz && "填空", config.alignSpeech && "对齐", config.resume && "续跑"].filter(Boolean).join(" · ");
}
function jobCard(job) {
  const card = node("article");
  const progress = node("progress");
  progress.max = job.items.length;
  progress.value = job.done;
  const label = `${states[job.state]}　${job.done}/${job.items.length}`;
  const top = row(node("h2", label, job.state), node("small", date(job.created)));
  const commands = row(button("复制设置与词单", () => {
    setWords(job.settings.words);
    apply(job.settings);
  }));
  if (job.state === "running") {
    top.append(node("span", job.etaMs ? `预计剩余 ${time(job.etaMs)}` : "耗时样本不足"));
  } else if (job.state === "queued") {
    commands.append(button("撤销排队", async () => {
      await api(`/api/jobs/${job.id}/cancel`, { method: "POST" });
      await poll();
    }));
  } else if (job.state === "failed") {
    commands.append(button("重试失败词 →", () => {
      setWords(job.items.filter((i) => i.result === "failed").map((i) => i.word));
      apply({ ...job.settings, resume: true });
    }));
  }
  card.append(top, node("small", describe(job.settings)), progress);
  const list = node("div", undefined, "chips row");
  for (const item of job.items) {
    const status = states[item.result] || stages[item.stage] || (job.state === "cancelled" ? "已撤销" : "等待");
    const stage = item.result === "failed" && stages[item.stage] ? `（${stages[item.stage]}）` : "";
    const text = `${item.word} · ${status}${stage}`;
    if (item.file) list.append(button(text + " ↗", () => { preview(item.file); location.hash = "movies"; }));
    else list.append(node("span", text, item.result || (item.stage ? "running" : "")));
  }
  if (job.state === "failed") card.append(node("p", job.message || "请检查本地模型、词条质量、渲染依赖及其他生成进程。"));
  card.append(list, commands);
  return card;
}
async function poll() {
  jobs = await api("/api/jobs");
  $("badge").textContent = jobs.filter((job) => ["running", "queued"].includes(job.state)).length || "";
  if (page() === "jobs") {
    $("queue").replaceChildren(...jobs.map(jobCard));
    if (!jobs.length) $("queue").append(node("article", "本次服务还没有批次。已保存的视频可在「成片」查看。"));
  }
}

function preview(file) {
  const path = `/media/movie?file=${encodeURIComponent(file)}`;
  $("filename").textContent = file;
  $("movie").src = path;
  $("download").href = `${path}&download=1`;
  $("player").hidden = false;
}
function historyList() {
  const favorites = stored("favorites", []);
  const query = $("filter").value.trim().toLowerCase();
  const filtered = movies.filter((m) => m.file.toLowerCase().includes(query) &&
    (!$("favorites").checked || favorites.includes(m.file)));
  const groups = Object.groupBy(filtered, (m) => m.stem);
  $("history").replaceChildren();
  for (const [stem, versions] of Object.entries(groups)) {
    const card = node("article");
    card.append(node("h2", stem));
    for (const { file, version, size: bytes, updated } of versions.sort((a, b) => b.version - a.version)) {
      const saved = favorites.includes(file);
      const star = button(saved ? "★ 已收藏" : "☆ 收藏", () => {
        save("favorites", saved ? favorites.filter((f) => f !== file) : [...favorites, file]);
        historyList();
      }, "quiet");
      const source = file.startsWith("posted/") ? "历史发布" : file.startsWith("previews/") ? "样片" : "成片";
      const label = `▶ ${source}${version === null ? "" : ` v${version}`}`;
      card.append(row(button(label, () => preview(file)), node("small", `${date(updated)} · ${size(bytes)}`), star));
    }
    $("history").append(card);
  }
  if (!filtered.length) $("history").append(node("article", "没有匹配的成片。"));
}
$("filter").oninput = historyList;
$("favorites").onchange = historyList;

function speakers() {
  const defaultVoice = stored("voice", "");
  $("speakers").replaceChildren(...options.voices.map(({ name, source, size: bytes }) => {
    const card = node("article");
    const audio = node("audio");
    audio.controls = true;
    audio.preload = "none";
    audio.src = audioUrl(name);
    card.append(row(node("h2", name), node("small", `${source} · ${size(bytes)}`)), audio,
      row(button("使用", () => apply({ voice: name }), "primary"),
        button(name === defaultVoice ? "★ 取消默认" : "设为默认", () => {
          save("voice", name === defaultVoice ? "" : name);
          speakers();
        })));
    return card;
  }));
  if (!options.voices.length) $("speakers").append(node("article", "未找到本地 WAV，请检查 IndexTTS 安装与目录配置。"));
}
document.addEventListener("play", (event) => {
  for (const media of document.querySelectorAll("audio, video")) if (event.target !== media) media.pause();
}, true);

async function gallery() {
  const word = $("artWord").value;
  $("gallery").replaceChildren();
  $("coverage").textContent = "";
  if (!word) return;
  const files = await api(`/api/art?word=${word}`);
  if ($("artWord").value !== word) return;
  $("coverage").textContent = `${files.filter((f) => f.size).length} / ${files.length} 已导入`;
  for (const { slot, size: bytes, updated } of files) {
    const card = node("article");
    const img = node("img");
    img.alt = `${word} ${slots[slot]}`;
    if (bytes) img.src = artUrl(word, slot);
    const input = node("input");
    input.type = "file";
    input.accept = "image/png";
    input.hidden = true;
    input.onchange = async () => {
      const file = input.files[0];
      input.value = "";
      if (!file) return;
      if (file.size > 12 * 1024 ** 2) return notice("文件超过 12 MiB");
      if (!confirm(`确认${bytes ? "替换" : "导入"} ${word} 的「${slots[slot]}」？仅写入本机。`)) return;
      await api(`/api/art?word=${word}&slot=${slot}&revision=${updated ?? 0}`, {
        method: "PUT", headers: { "Content-Type": "image/png" }, body: file,
      });
      notice("已保存本地插画。");
      await gallery();
    };
    card.append(row(node("h2", slots[slot]), node("small", bytes ? size(bytes) : "缺图")),
      bytes ? img : node("div", "＋", "missing"), input, button(bytes ? "替换插画" : "导入 PNG", () => input.click()));
    $("gallery").append(card);
  }
}
$("artWord").onchange = gallery;

const defaults = ["quick", "standard", "ielts", "full"].map((lesson, index) => ({
  name: ["快速跟读", "标准教学", "雅思进阶", "经典完整版"][index],
  config: { lesson, template: index === 3 ? "classic" : "illustrated", quiz: !index,
    language: "en", speed: 1, alignSpeech: false, resume: true },
}));
defaults.push({
  name: "经典增强版",
  config: { lesson: "full", template: "classic-pro", quiz: false,
    language: "en", speed: 1.1, alignSpeech: true, resume: true },
});
$("saveTemplate").onclick = () => {
  if (!$("speed").reportValidity()) return;
  const name = prompt("为当前设置命名，最多 30 字")?.trim();
  if (!name) return;
  if (name.length > 30) return notice("模板名称过长");
  const saved = stored("templates", []);
  if (saved.some((item) => item.name === name) && !confirm("替换同名自定义模板？")) return;
  save("templates", [{ name, config: settings() }, ...saved.filter((item) => item.name !== name)]);
  notice("模板已保存在此浏览器。");
};
function templates() {
  const saved = stored("templates", []);
  $("presets").replaceChildren(...[...saved, ...defaults].map(({ name, config }, i) => {
    const card = node("article");
    const actions = row(button("应用模板", () => apply(config), "primary"));
    if (i < saved.length) actions.append(button("删除", () => {
      if (!confirm(`删除自定义模板「${name}」？`)) return;
      save("templates", saved.filter((item) => item.name !== name));
      templates();
    }));
    card.append(row(node("h2", name), node("small", i < saved.length ? "自定义" : "内置")),
      node("p", describe(config)), actions);
    return card;
  }));
}

async function navigate() {
  const active = page();
  notice();
  document.querySelectorAll("audio,video").forEach((el) => el.pause());
  $("title").textContent = pages[active];
  document.querySelectorAll("main > section").forEach((el) => { el.hidden = el.id !== active; });
  for (const link of document.querySelectorAll("nav a"))
    link.classList.toggle("active", link.hash === `#${active}`);
  if (active === "movies") {
    movies = await api("/api/movies");
    historyList();
    if (!movies.length) $("player").hidden = true;
    else if (!movies.some((m) => m.file === $("filename").textContent)) preview(movies[0].file);
  }
  if (active === "jobs") await poll();
  if (active === "create") {
    $("submit").disabled = true;
    reserved = new Set((await api("/api/publish/words")).blockedWords);
    update();
  }
  if (active === "art") await gallery();
  if (active === "voices") speakers();
  if (active === "templates") templates();
}

async function refresh() {
  options = await api("/api/options");
  const { voices, words } = options;
  const preferred = $("voice").value || stored("voice", "");
  $("voice").replaceChildren(...voices.map((v) => new Option(v.name, v.name)));
  if (voices.some((v) => v.name === preferred)) $("voice").value = preferred;
  if (!voices.length) $("voice").append(new Option("未安装本地音色", ""));
  const current = $("artWord").value;
  const all = unique([...words.en, ...words.zh]).sort();
  $("artWord").replaceChildren(...all.map((word) => new Option(word, word)));
  if (all.includes(current)) $("artWord").value = current;
  $("summary").textContent = `${all.length} 个本地单词 · ${voices.length} 款音色`;
  await navigate();
}
$("refresh").onclick = refresh;
window.addEventListener("hashchange", navigate);
await refresh();
await poll();
setInterval(() => {
  if (!document.hidden && (page() === "jobs" || $("badge").textContent)) void poll();
}, 2000);

const $ = (selector) => document.querySelector(selector);
const form = $("#prepare");
const fields = form.elements;
const statuses = { draft: "草稿", exported: "已打包", published: "已发布" };
const templates = { classic: "经典版", "classic-pro": "经典增强版", illustrated: "图文版" };
const rates = { retentionRate: "3 秒留存", completionRate: "完播率", likeRate: "点赞率", saveRate: "收藏率" };
const percent = (value) => value == null ? "—" : `${(value * 100).toFixed(2)}%`;
const date = (value) => value ? new Date(value).toLocaleString("zh-CN") : "未知";
const iso = (value) => value ? new Date(value).toISOString() : null;
let state;
let busy = false;

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function button(text, action, className) {
  const node = el("button", text, className);
  node.type = "button";
  node.onclick = action;
  return node;
}

async function api(action = "", body) {
  const response = await fetch(`/api/publish${action}`, body && {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  if (!response.ok) {
    const result = await response.json().catch(() => ({}));
    throw new Error(result.error || `请求失败 (${response.status})`);
  }
  return action === "/export" ? response.blob() : response.json();
}

function notify(text, error = false) {
  $("#status").className = error ? "error" : "";
  $("#status").textContent = text;
}

async function run(action, message) {
  if (busy) return;
  busy = true;
  notify("正在处理本地文件…");
  $("main").inert = true;
  try {
    const focus = await action();
    state = await api();
    render(focus);
    notify(message);
  } catch (error) {
    notify(error.message, true);
  } finally {
    busy = false;
    $("main").inert = false;
  }
}

function fileHint() {
  const selected = state?.files.find((f) => f.file === fields.file.value);
  fields.word.readOnly = Boolean(selected);
  fields.word.value = selected?.word ?? "";
  fields.duration.disabled = Boolean(selected);
  fields.duration.value = "";
  $("#hint").textContent = selected
    ? `识别词条：${selected.word}。请核对视频、音色和模板。`
    : fields.mode.value === "history" ? "仅登记已核实的真实作品。" : "暂无可用成片，已排除防重词条。";
  $("#prepareButton").disabled = !selected && fields.mode.value === "draft";
}

function selectFiles() {
  if (!state) return;
  const history = fields.mode.value === "history";
  $("#history").hidden = $("#history").disabled = !history;
  $("#prepareButton").textContent = history ? "补录已发布作品" : "生成文案与封面";
  const excluded = history ? state.records.map((r) => r.word) : state.blockedWords;
  const old = fields.file.value;
  const choices = state.files.filter((f) => f.historical === history && !excluded.includes(f.word));
  fields.file.replaceChildren(...choices.map((f) => new Option(f.file, f.file)));
  if (history) fields.file.prepend(new Option("无本地成片 · 手工填写", "", true, true));
  if (choices.some((f) => f.file === old)) fields.file.value = old;
  fileHint();
}

fields.mode.onchange = selectFiles;
fields.file.onchange = fileHint;
form.onsubmit = (event) => {
  event.preventDefault();
  run(async () => {
    const body = {
      voice: fields.voice.value.trim() || null, template: fields.template.value || null,
      file: fields.file.value || undefined,
    };
    if (fields.mode.value === "history") {
      Object.assign(body, {
        word: fields.word.value, platformId: fields.platformId.value, confirmed: true,
        publishedAt: iso(fields.publishedAt.value),
        duration: fields.duration.value ? Number(fields.duration.value) : undefined,
      });
    }
    const { record } = await api(`/${fields.mode.value}`, body);
    form.reset();
    return record.id;
  }, "记录已保存");
};

function download(record) {
  const repeat = record.status === "exported";
  if (repeat && !confirm("已生成过上传包。确认作品还未发布，仅重新下载？")) return;
  run(async () => {
    const blob = await api("/export", { id: record.id, repeat });
    const link = el("a");
    link.href = URL.createObjectURL(blob);
    link.download = `${record.word}-upload.zip`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    return record.id;
  }, "上传包已生成，手工发布成功后请回填作品 ID");
}

function confirmRecord(record) {
  const dialog = $("#confirmDialog");
  const confirmForm = $("#confirmForm");
  confirmForm.reset();
  $("#confirmTitle").textContent = `${record.word} · 回填作品 ID`;
  $("#cancel").onclick = () => dialog.close();
  confirmForm.onsubmit = (event) => {
    event.preventDefault();
    dialog.close();
    run(async () => {
      const data = confirmForm.elements;
      await api("/confirm", {
        id: record.id, confirmed: true, platformId: data.platformId.value,
        publishedAt: iso(data.publishedAt.value),
      });
      return record.id;
    }, "已登记为人工发布");
  };
  dialog.showModal();
}

function discard(record) {
  if (!confirm(`请核实 ${record.word} 尚未发布，并删除已下载的旧包。放弃此记录并解除占用？`)) return;
  run(async () => {
    await api("/discard", { id: record.id, confirmed: true });
  }, "已放弃记录，原视频保留");
}

function renderRecord(record, focus) {
  const card = el("details");
  const heading = el("summary");
  heading.append(el("strong", record.word), el("span", statuses[record.status], record.status));
  card.append(heading);
  card.append(el("p", [
    record.voice ?? "音色未知", templates[record.template] ?? "模板未知",
    record.duration == null ? "时长未知" : `${record.duration.toFixed(2)} 秒`,
  ].join(" · ")));
  if (record.file) card.append(el("small", record.file));
  if (record.copy) {
    const content = el("div", null, "copy");
    const image = el("img");
    image.alt = "成片首帧封面";
    image.onerror = () => image.replaceWith(el("small", "封面读取失败，请检查原片"));
    card.ontoggle = () => {
      if (card.open && !image.src) image.src = `/api/publish/cover?id=${record.id}`;
    };
    const copy = record.copy;
    content.append(image, el("p", `${copy.title}\n${copy.description}\n${copy.topics.join(" ")}`));
    card.append(content);
  }
  if (record.status === "published") {
    card.append(el("p", `平台作品 ID：${record.platformId} · 实际发布：${date(record.publishedAt)}`));
    const m = record.metrics;
    if (m) {
      const rate = (key, count) => m[key] ?? (m.views && m[count] != null ? m[count] / m.views : null);
      card.append(el("p", `${date(m.asOf)} · 播放 ${m.views} · 点赞 ${m.likes ?? "—"} · 收藏 ${m.saves ?? "—"} · 3 秒留存 ${percent(rate("retentionRate", "retained3s"))} · 完播率 ${percent(rate("completionRate", "completed"))}`));
    } else card.append(el("p", "未导入获授权指标"));
  } else {
    const actions = el("div", null, "actions");
    actions.append(button(record.exportedAt ? "重新下载" : "导出上传包", () => download(record), "primary"));
    if (record.exportedAt) actions.append(button("回填作品 ID", () => confirmRecord(record)));
    actions.append(button("放弃", () => discard(record)));
    card.append(actions);
  }
  card.open = focus === record.id;
  return card;
}

function renderRecords(focus) {
  const filter = $("#filter").value;
  const rows = state.records.filter((r) => !filter || r.status === filter);
  $("#records").replaceChildren(...rows.map((r) => renderRecord(r, focus)));
  if (!rows.length) $("#records").append(el("p", "暂无记录。选择本地成片新建草稿，或补录已发布作品。"));
}

function renderAnalysis(data) {
  const area = $("#analysis");
  area.replaceChildren();
  if (data.overall.samples) {
    const table = el("table");
    const head = table.createTHead().insertRow();
    for (const title of ["分组", "作品", "播放", "点赞", "收藏", ...Object.values(rates)]) {
      head.append(el("th", title));
    }
    const body = table.createTBody();
    for (const [key, title] of Object.entries({ overall: "总体", voice: "音色", template: "模板", duration: "时长" })) {
      for (const group of key === "overall" ? [data.overall] : data[key]) {
        const row = body.insertRow();
        const label = (key === "template" ? templates[group.label] : group.label) ?? "未知";
        row.append(el("th", key === "overall" ? title : `${title} · ${label}`));
        for (const count of [group.samples, group.views, group.likes, group.saves]) {
          row.append(el("td", count ?? "—"));
        }
        for (const rate of Object.keys(rates)) {
          const cell = el("td", percent(group[rate]));
          const coverage = group.coverage[rate];
          if (coverage.samples) cell.append(el("small", `${coverage.samples} 条 / ${coverage.views} 播放`));
          row.append(cell);
        }
      }
    }
    area.append(table);
  } else area.append(el("p", "暂无获授权快照，无法计算表现。"));
  const { items, metric } = data.recommendations;
  const list = $("#recommendations");
  list.replaceChildren();
  if (!items.length) list.append(el("p", "缺少可比较的历史指标或没有符合条件的候选词。"));
  for (const item of items) {
    const card = el("div");
    card.append(el("strong", item.word), el("small", `${item.pos} · 历史${rates[metric]} ${percent(item.historicalRate)}`),
      el("small", `${item.samples} 条 / ${item.views} 播放`));
    list.append(card);
  }
}

function render(focus) {
  const summary = $("#summary");
  summary.replaceChildren();
  for (const [label, count] of [
    ["待上传", state.records.length - state.words.length],
    ["已确认发布", state.words.length],
    ["有指标的作品", state.analysis.overall.samples],
    ["防重词条", state.blockedWords.length],
  ]) {
    const stat = el("div");
    stat.append(el("small", label), el("strong", count));
    summary.append(stat);
  }
  $("#guard").textContent = state.blockedWords.join(" · ") || "暂无防重词条";
  selectFiles();
  if (focus) $("#filter").value = "";
  renderRecords(focus);
  renderAnalysis(state.analysis);
}

$("#picker").onchange = async (event) => {
  const file = event.target.files[0];
  if (!file) return;
  const input = $("#metrics").elements.rows;
  input.value = "";
  if (file.size > 512 * 1024) return notify("文件超过 512 KiB", true);
  try {
    input.value = await file.text();
  } catch {
    notify("无法读取文件", true);
  }
};
$("#metrics").onsubmit = (event) => {
  event.preventDefault();
  run(async () => {
    const input = $("#metrics");
    let rows;
    try {
      rows = JSON.parse(input.elements.rows.value);
    } catch {
      throw new Error("请检查指标 JSON 格式");
    }
    await api("/metrics", { authorized: true, rows });
    input.reset();
  }, "已更新快照与分析");
};
$("#filter").onchange = () => state && renderRecords();
$("#refresh").onclick = () => run(() => {}, "已读取本地记录");
$("#refresh").click();

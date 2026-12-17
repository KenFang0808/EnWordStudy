export function filterEntries(entries, { query, style, category }) {
  const search = query.trim().toLowerCase();
  return entries.filter((entry) => {
    const tags = entry.categories ?? [];
    if (style && entry.style !== style) return false;
    if (category === "-" && tags.length) return false;
    if (category.startsWith("+") && !tags.includes(category.slice(1))) return false;
    return [entry.word, entry.definition, ...tags].some((part) => part.toLowerCase().includes(search));
  });
}

if (typeof document !== "undefined") init();

function init() {
  const $ = (id) => document.getElementById(id);
  const form = $("editor");
  const fields = form.elements;
  const languages = { en: "纯英文", bilingual: "中英双语" };
  const chapters = {
    meaning: "核心释义",
    usage: "常见用法",
    examples: "情景例句",
    contrast: "易混辨析",
  };
  const labels = {
    word: "单词",
    style: "语言",
    pronunciation: "音标",
    partOfSpeech: "词性",
    definition: "释义",
    memoryHook: "记忆联想",
    hook: "开场白",
    closing: "结尾",
    heading: "小标题",
    narration: "口播",
    points: "要点",
    examples: "例句",
    categories: "分类",
  };
  const profile = [
    "word",
    "style",
    "pronunciation",
    "partOfSpeech",
    "definition",
    "memoryHook",
    "hook",
    "closing",
  ];
  const keyOf = (entry) => `${entry.word.toLowerCase()}:${entry.style}`;
  const empty = { style: "en" };
  let catalog;
  let selected;
  let dirty = false;
  let busy = false;

  function element(tag, text) {
    const node = document.createElement(tag);
    node.textContent = text;
    return node;
  }

  async function request(path = "", payload) {
    const response = await fetch(
      `/api/library${path}`,
      payload && {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ revision: catalog.revision, ...payload }),
      },
    );
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "操作失败，请刷新重试。");
    return data;
  }

  function message(text, error = false) {
    const node = $("versions").open ? $("comparison") : $("status");
    node.textContent = text;
    node.classList.toggle("error", error);
  }

  async function run(action) {
    if (busy) return;
    busy = true;
    document.querySelector("main").inert = true;
    $("restore").disabled = true;
    $("snapshots").disabled = true;
    message("处理中…");
    try {
      await action();
    } catch (error) {
      message(error.message, true);
      if (!$("versions").open) $("status").scrollIntoView({ block: "nearest" });
    } finally {
      busy = false;
      document.querySelector("main").inert = false;
      $("snapshots").disabled = false;
    }
  }

  function renderList() {
    if (!catalog) return;
    const matches = filterEntries(catalog.entries, {
      query: $("search").value,
      style: $("style").value,
      category: $("category").value,
    });
    $("count").textContent = `${matches.length} / ${catalog.entries.length} 个词条`;
    $("words").replaceChildren(
      ...matches.map((entry) => {
        const item = element("button", "");
        item.setAttribute("aria-pressed", entry === selected);
        const head = element("span", "");
        head.append(element("strong", entry.word), element("small", languages[entry.style]));
        item.append(
          head,
          element("span", entry.definition),
          element("small", entry.categories?.join(" · ") || "未分类"),
        );
        item.onclick = () => {
          if (entry !== selected && canLeave()) edit(entry);
        };
        return item;
      }),
    );
    if (!matches.length)
      $("words").append(
        element("p", catalog.entries.length ? "没有匹配词条" : "暂无词条，请填写新词。"),
      );
  }

  function canLeave() {
    return !dirty || confirm("有未保存的编辑，确定丢弃吗？");
  }

  function setDirty(value) {
    dirty = value;
    $("dirty").textContent = value ? "尚未保存" : "";
    $("reset").disabled = !value;
  }

  function lessonField(parent, text, name, value, rows = 2) {
    const label = element("label", text);
    const area = element("textarea", "");
    area.name = name;
    area.rows = rows;
    area.required = true;
    area.value = value ?? "";
    label.append(area);
    parent.append(label);
  }

  function items(parent, title, name, values = ["", "", ""]) {
    values.forEach((value, i) => lessonField(parent, `${title} ${i + 1}`, name, value));
    const controls = element("div", "");
    controls.className = "actions";
    const add = element("button", `＋ 添加${title}`);
    const remove = element("button", `移除最后一条${title}`);
    add.type = remove.type = "button";
    remove.disabled = values.length <= 3;
    const rows = () => parent.querySelectorAll(`[name="${name}"]`);
    add.onclick = () => {
      lessonField(parent, `${title} ${rows().length + 1}`, name);
      parent.append(controls);
      remove.disabled = false;
      setDirty(true);
    };
    remove.onclick = () => {
      const inputs = rows();
      const last = inputs[inputs.length - 1];
      if (last.value && !confirm(`确认移除最后一条${title}？`)) return;
      last.parentElement.remove();
      remove.disabled = inputs.length <= 4;
      setDirty(true);
    };
    controls.append(add, remove);
    parent.append(controls);
  }

  function edit(entry) {
    selected = entry;
    const source = entry ?? empty;
    form.hidden = false;
    $("title").textContent = entry ? `${entry.word} · ${languages[entry.style]}` : "新建词条";
    for (const name of profile) fields[name].value = source[name] ?? "";
    fields.categories.value = source.categories?.join("，") ?? "";
    const lesson = $("lesson");
    lesson.replaceChildren();
    items(lesson, "例句", "examples", source.examples);
    for (const [id, title] of Object.entries(chapters)) {
      const section = source.sections?.find((part) => part.id === id);
      const details = element("details", "");
      details.open = !entry;
      details.append(element("summary", title));
      lessonField(details, "小标题", `${id}-heading`, section?.heading, 1);
      lessonField(details, "口播", `${id}-narration`, section?.narration, 5);
      items(details, "要点", `${id}-points`, section?.points);
      lesson.append(details);
    }
    setDirty(false);
    renderList();
    form.scrollTop = 0;
  }

  function draft() {
    const data = new FormData(form);
    const entry = Object.fromEntries(profile.map((name) => [name, data.get(name).trim()]));
    const categories = data
      .get("categories")
      .split(/[,，]/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (categories.length) entry.categories = [...new Set(categories)];
    const values = (name) => data.getAll(name).map((s) => s.trim());
    entry.examples = values("examples");
    entry.sections = Object.keys(chapters).map((id) => ({
      id,
      heading: data.get(`${id}-heading`).trim(),
      narration: data.get(`${id}-narration`).trim(),
      points: values(`${id}-points`),
    }));
    return entry;
  }

  function showHistoryCount() {
    $("history").disabled = !catalog.history.length;
    $("history").textContent = `版本历史 (${catalog.history.length})`;
  }

  async function load(key) {
    catalog = await request();
    const { entries, revision } = catalog;
    const tags = [...new Set(entries.flatMap((entry) => entry.categories ?? []))].sort();
    const words = new Set(entries.map((entry) => entry.word.toLowerCase()));
    $("stats").textContent =
      `${words.size} 个单词 · ${entries.length} 个语言版本 · ${tags.length} 个分类`;
    $("version").textContent = `本地版本  ${revision.slice(0, 10)}`;
    $("category").replaceChildren(
      new Option("全部分类", ""),
      new Option("未分类", "-"),
      ...tags.map((tag) => new Option(tag, `+${tag}`)),
    );
    $("search").value = $("style").value = "";
    $("new").disabled = $("backup").disabled = false;
    showHistoryCount();
    edit(entries.find((entry) => keyOf(entry) === key) ?? entries[0]);
    message("");
  }

  function fieldsOf(entry) {
    if (!entry) return {};
    const values = Object.fromEntries(profile.map((name) => [labels[name], entry[name]]));
    values[labels.categories] = entry.categories?.join("，") || "未分类";
    values[labels.examples] = entry.examples.join("\n");
    for (const part of entry.sections) {
      for (const name of ["heading", "narration", "points"]) {
        values[`${chapters[part.id]} · ${labels[name]}`] =
          name === "points" ? part.points.join("\n") : part[name];
      }
    }
    return values;
  }

  function changeView({ before, after }) {
    const entry = before ?? after;
    const kind = !before ? "新增" : !after ? "移除" : "修改";
    const details = element("details", "");
    details.append(element("summary", `${kind} · ${entry.word} · ${languages[entry.style]}`));
    const left = fieldsOf(before);
    const right = fieldsOf(after);
    for (const field of Object.keys(before ? left : right)) {
      if (left[field] === right[field]) continue;
      details.append(element("small", field));
      if (before) details.append(element("del", left[field]));
      if (after) details.append(element("ins", right[field]));
    }
    return details;
  }

  function compare() {
    run(async () => {
      $("changes").replaceChildren();
      const snapshot = catalog.history[$("snapshots").selectedIndex];
      const { changes, revision } = await request(`/diff?id=${encodeURIComponent(snapshot.id)}`);
      if (revision !== catalog.revision) throw new Error("词库已变化，请刷新页面后重新核对。");
      const identical = snapshot.revision === revision;
      message(
        identical
          ? "与当前版本完全一致。"
          : changes.length
            ? `当前 → 备份，恢复将影响 ${changes.length} 个词条。展开可查看字段差异。`
            : "词条内容相同，仅顺序、默认字段或文件格式不同。",
      );
      $("changes").replaceChildren(...changes.map(changeView));
      $("restore").disabled = identical;
    });
  }

  $("history").onclick = () => {
    const reasons = { save: "编辑前", restore: "恢复前", manual: "手动备份" };
    $("snapshots").replaceChildren(
      ...catalog.history.map(
        ({ id, reason, createdAt, revision }) =>
          new Option(
            `${new Date(createdAt).toLocaleString()} · ${reasons[reason]} · ${revision.slice(0, 10)}`,
            id,
          ),
      ),
    );
    $("versions").showModal();
    compare();
  };
  $("close").onclick = () => $("versions").close();
  $("snapshots").onchange = compare;
  $("restore").onclick = () => {
    if (!confirm(`确定用所选备份替换整份词库？${dirty ? "未保存的编辑将丢失。" : ""}`)) return;
    run(async () => {
      await request("/restore", { id: $("snapshots").value });
      $("versions").close();
      await load(selected && keyOf(selected));
      message("已恢复整份词库，恢复前的内容可在版本历史中找回。");
    });
  };
  $("backup").onclick = () =>
    run(async () => {
      const { backup } = await request("/backup", {});
      catalog.history.unshift(backup);
      showHistoryCount();
      message("已备份磁盘上的词库，不包含未保存的编辑。");
    });
  $("new").onclick = () => {
    if (!canLeave()) return;
    edit();
    fields.word.focus();
  };
  $("reset").onclick = () => {
    if (canLeave()) edit(selected);
  };
  for (const id of ["search", "category", "style"]) $(id).oninput = renderList;
  form.oninput = () => setDirty(true);
  form.addEventListener(
    "invalid",
    (event) => {
      const details = event.target.closest("details");
      if (details) details.open = true;
    },
    true,
  );
  form.onsubmit = (event) => {
    event.preventDefault();
    const entry = draft();
    if (
      selected &&
      keyOf(selected) !== keyOf(entry) &&
      !confirm(`将 ${keyOf(selected)} 改为 ${keyOf(entry)}？如果要保留原版本，请取消并新建词条。`)
    )
      return;
    run(async () => {
      const { backup } = await request("/save", { entry, originalKey: selected && keyOf(selected) });
      await load(keyOf(entry));
      message(backup ? "词条已保存，变更前的版本已备份。" : "词条没有变化。");
    });
  };
  window.addEventListener("beforeunload", (event) => {
    if (dirty) {
      event.preventDefault();
      event.returnValue = true;
    }
  });
  run(() => load());
}

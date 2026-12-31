import { view, paletteState, onView, onUIAction, requestUI, type PaletteEntry } from "./state.mjs";
import { find, reduceMotion, moveEase, settingsOpen } from "./shared.mjs";

const dialog = find<HTMLDialogElement>("#command-dialog");
const search = find<HTMLInputElement>("#command-search");
const list = find("#command-results");
const empty = find("#command-empty");

function available(): PaletteEntry[] {
  const entries: PaletteEntry[] = [];
  const task = view.task;
  const running = task?.phase === "running" || task?.phase === "approval";
  const add = (group: string, label: string, name: string, value?: string, description?: string, root?: string) =>
    entries.push({ group, label, description, action: { name, value, root } });
  if (!running) {
    for (const project of view.projects.filter(item => item.available)) {
      if (project.root !== view.root)
        add("项目", project.name, "palette-project", undefined, "切换项目", project.root);
      for (const entry of project.tasks)
        add("任务", entry.title, "palette-task", entry.id, project.name, project.root);
    }
    add("项目", "新建项目…", "new-project");
    add("项目", "打开项目文件夹…", "project");
  }
  if (task) {
    for (const role of view.roles) add("职位", "@" + role.name, "palette-role", role.id, "填入派活输入框");
    for (const artifact of task.artifacts) add("产物", artifact.name, "palette-artifact", artifact.name);
    add("操作", "导出脱敏诊断记录…", "export-events");
    if (running) add("操作", "停止当前一棒", "stop");
    else add("操作", "重新载入当前任务", "reload");
  }
  add("操作", "打开设置", "settings");
  add("主题", "跟随系统", "theme", "system");
  add("主题", "浅色", "theme", "light");
  add("主题", "深色", "theme", "dark");
  add("视图", "打开项目仪表盘", "dashboard", undefined, "⌘1");
  add("视图", "打开对话", "tasks", undefined, "⌘2");
  add("视图", "查看职位工牌", "roles", undefined, "⌘3");
  return entries;
}

function highlight(index: number, scroll = true) {
  const options = [...list.querySelectorAll<HTMLElement>('[role="option"]')];
  if (!options.length) { search.removeAttribute("aria-activedescendant"); return; }
  paletteState.index = (index + options.length) % options.length;
  options.forEach((option, i) => option.setAttribute("aria-selected", String(i === paletteState.index)));
  const selected = options[paletteState.index];
  search.setAttribute("aria-activedescendant", selected.id);
  if (scroll) selected.scrollIntoView({ block: "nearest" });
}

function choose(index: number) {
  const selected = paletteState.entries[index];
  if (!selected) return;
  dismiss();
  requestUI(selected.action);
}

function refresh() {
  const terms = search.value.trim().toLocaleLowerCase().split(/\s+/);
  paletteState.entries = available().filter(entry => {
    const haystack = [entry.group, entry.label, entry.description].join(" ").toLocaleLowerCase();
    return terms.every(term => haystack.includes(term));
  });
  const groups = new Map<string, PaletteEntry[]>();
  for (const entry of paletteState.entries) {
    const existing = groups.get(entry.group);
    if (existing) existing.push(entry);
    else groups.set(entry.group, [entry]);
  }
  paletteState.entries = [...groups.values()].flat();
  list.replaceChildren();
  let position = 0;
  for (const [group, entries] of groups) {
    const section = document.createElement("section");
    section.setAttribute("role", "group");
    section.setAttribute("aria-label", group);
    const label = document.createElement("p");
    label.className = "command-group";
    label.textContent = group;
    label.setAttribute("aria-hidden", "true");
    section.append(label);
    for (const entry of entries) {
      const index = position++;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "quiet command-item";
      button.id = "command-item-" + index;
      button.setAttribute("role", "option");
      button.tabIndex = -1;
      const title = document.createElement("span");
      title.textContent = entry.label;
      button.append(title);
      if (entry.description) {
        const description = document.createElement("small");
        description.textContent = entry.description;
        button.append(description);
      }
      button.addEventListener("pointerdown", event => event.preventDefault());
      button.addEventListener("click", () => choose(index));
      section.append(button);
    }
    list.append(section);
  }
  empty.hidden = !!paletteState.entries.length;
  highlight(0, false);
  list.scrollTop = 0;
}

function dismiss() {
  if (!dialog.open) return;
  dialog.close();
  if (paletteState.source?.isConnected) paletteState.source.focus({ preventScroll: true });
  paletteState.source = null;
}

function toggle() {
  if (!view || settingsOpen() || find<HTMLDialogElement>("#dialog").open) return;
  if (dialog.open) { dismiss(); return; }
  paletteState.source = document.activeElement as HTMLElement | null;
  search.value = "";
  dialog.showModal();
  refresh();
  search.focus();
  if (reduceMotion()) find(".command-content").animate([{ opacity: .35 }, { opacity: 1 }],
    { duration: 150, easing: moveEase });
}

search.addEventListener("input", refresh);
dialog.addEventListener("cancel", event => { event.preventDefault(); dismiss(); });
dialog.addEventListener("keydown", event => {
  if (event.isComposing || event.keyCode === 229) return;
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    highlight(paletteState.index + (event.key === "ArrowDown" ? 1 : -1));
  } else if (event.key === "Enter") {
    event.preventDefault();
    if (!event.repeat) choose(paletteState.index);
  }
});
document.addEventListener("keydown", event => {
  if (event.metaKey && event.key.toLowerCase() === "k" && !event.altKey && !event.ctrlKey && !event.isComposing && !event.repeat) {
    event.preventDefault();
    toggle();
  }
});
onView(() => { if (dialog.open) refresh(); });
onUIAction(action => { if (action.name === "command-palette") toggle(); });

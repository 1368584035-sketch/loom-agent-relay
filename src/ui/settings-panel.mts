import { view, update, bridgeApi } from "./state.mjs";
import { find, moveSelection, moveEase, expandEase, reduceMotion, animationTime, escapeText, engineLabels, connectionLabels } from "./shared.mjs";

type SettingGroup = "appearance" | "connection" | "general";
export const settingsBox = document.querySelector<HTMLDialogElement>("#settings-dialog")!;
const settingControls = new Map<string, HTMLInputElement | HTMLSelectElement>();
const pendingSettings = new Map<string, symbol>();
const pendingConnection = new Set<string>();
let settingsReturnFocus: HTMLElement | null = null;
let settingsAnchor: HTMLElement | null = null;
let settingsPointer = false;
let settingsMotion: Animation[] = [];
let settingsRevision = 0;

export function initSettings() {
  type SettingOption = readonly [string, string];
  const field = (name: string, label: string, choices: readonly SettingOption[] | boolean, note = "") => {
    const id = "pref-" + name;
    const flags = ' id="' + id + '" aria-describedby="' + id + '-error' + (note ? " " + id + "-hint" : "") + '"';
    const control = typeof choices === "boolean" ? '<input type="checkbox" role="switch" class="switch"' + flags + ">" :
      "<select" + flags + ">" + choices.map(([value, title]) =>
        '<option value="' + value + '">' + title + "</option>").join("") + "</select>";
    return '<div class="setting-row"><div><label for="' + id + '">' + label + "</label>" +
      (note ? '<p id="' + id + '-hint" class="setting-hint">' + note + "</p>" : "") +
      '<p id="' + id + '-error" class="setting-error" aria-live="polite"></p></div>' + control + "</div>";
  };
  const appearance = [
    field("theme", "主题", [["system", "跟随系统"], ["light", "浅色"], ["dark", "深色"]]),
    field("density", "阅读密度", [["standard", "标准"], ["compact", "紧凑"]]),
    field("fontSize", "阅读字体", [["small", "小"], ["standard", "标准"], ["large", "大"]]),
    field("reduceMotion", "减弱动效", [["system", "跟随系统"], ["reduce", "减弱"]]),
  ];
  const general = [
    field("sendOnEnter", "派活快捷键", [["false", "⌘ Return"], ["true", "Return"]],
      "用 Return 派活时，按 ⇧ Return 换行。"),
    field("openOnLaunch", "启动时打开", [["last", "上次项目"], ["demo", "示例项目"]],
      "下次启动时生效。"),
    field("notifications", "系统通知", true, "棒完成、待拍板或需要审批时提醒。"),
  ];
  const folder = (kind: string, label: string) =>
    '<button type="button" class="quiet" data-settings-action="settingsFolder" data-key="' + kind + '">' + label + "</button>";
  const actions = [
    ["detectConnection", "检测连接"], ["refreshModels", "刷新模型列表"], ["binary", "选择程序…"],
    ["automaticBinary", "恢复自动检测"], ["openApp", "打开官方应用"],
  ];
  const cards = (["agy", "codex"] as const).map(engine =>
    '<section class="program" data-program="' + engine + '"><div class="program-heading"><h3>' + engineLabels[engine] +
    '</h3><span class="program-status" aria-live="polite"></span></div><p class="program-path path"></p>' +
    '<p class="program-meta setting-hint"></p><p class="program-error setting-error" aria-live="polite"></p>' +
    '<div class="program-actions">' +
    actions.map(([action, label], index) => '<button type="button" class="' + (index < 2 ? "" : "quiet") +
      '" data-settings-action="' + action + '" data-key="' + engine + '">' + label + "</button>").join("") + "</div></section>");
  const panel = (id: SettingGroup, title: string, body: string) =>
    '<section id="settings-' + id + '" data-panel="' + id + '" class="settings-section" aria-labelledby="settings-heading-' + id +
    '" tabIndex="0"' + (id === "appearance" ? "" : " hidden") + '><h3 id="settings-heading-' + id + '">' + title + "</h3>" + body + "</section>";
  find("#settings-panels").innerHTML =
    panel("appearance", "外观", '<div class="setting-fields">' + appearance.join("") + "</div>") +
    panel("connection", "连接", cards.join("") + '<div class="setting-fields">' +
      field("shareCodexHistory", "在 Codex 客户端保留新会话", true,
        "关闭后使用临时会话，任务记录和交接文件仍在 Loom 里。") + "</div>") +
    panel("general", "通用与关于", '<div class="setting-fields">' + general.join("") +
      '</div><section class="settings-about" aria-label="关于"><div><strong>Loom</strong><span id="settings-version"></span></div>' +
      '<div class="program-actions">' + folder("config", "在 Finder 中打开配置") +
      folder("demo", "在 Finder 中打开示例") +
      '<button type="button" class="quiet" data-settings-action="diagnostics">复制诊断信息</button></div>' +
      '<p class="setting-hint" id="settings-command-status" aria-live="polite"></p></section>');

  for (const control of settingsBox.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[id^="pref-"]:is(input, select)'))
    settingControls.set(control.id.slice("pref-".length), control);
}

export function renderSettings() {
  if (!view) return;
  const values = { ...view.settings, shareCodexHistory: view.shareCodexHistory };
  for (const [name, control] of settingControls) {
    if (pendingSettings.has(name)) continue;
    const value = values[name as keyof typeof values];
    if (control instanceof HTMLInputElement) control.checked = value === true;
    else control.value = String(value);
  }
  find("#settings-warning").textContent = view.settingsWarning || "";
  find("#settings-version").textContent = view.version;
  for (const engine of ["agy", "codex"] as const) {
    const card = find('[data-program="' + engine + '"]');
    const data = view.connections[engine];
    const status = card.querySelector<HTMLElement>(".program-status")!;
    const busy = pendingConnection.has(engine) || data.state === "checking";
    const statusLabel = busy ? "正在检查…" : connectionLabels[data.state];
    if (status.textContent !== statusLabel) status.textContent = statusLabel;
    status.dataset.state = busy ? "checking" : data.state;
    const programPath = card.querySelector<HTMLElement>(".program-path")!;
    programPath.textContent = data.path || "未找到程序路径";
    programPath.title = data.path || "";
    const date = data.updatedAt && new Date(data.updatedAt).toLocaleString("zh-CN");
    card.querySelector<HTMLElement>(".program-meta")!.textContent =
      (data.version ? "版本 " + data.version : "版本未检测") + " · " + (date ? (data.state === "live" ? "实时目录 · " : "上次读取目录 · ") + date : "内置模型参考");
    for (const action of ["detectConnection", "refreshModels", "automaticBinary"]) {
      const button = card.querySelector<HTMLButtonElement>('[data-settings-action="' + action + '"]')!;
      button.disabled = action === "automaticBinary" ? !data.custom : busy;
    }
  }
}

export function refreshSettingsSelection() {
  const current = settingsBox.querySelector<HTMLElement>('[data-settings-group][aria-current="true"]');
  if (settingsBox.open && current) moveSelection(find(".settings-groups .selection-pill"), current);
}

let settingsPageExit: HTMLElement | null = null;

function selectSettings(group: SettingGroup, duration = 0) {
  const panels = find("#settings-panels");
  const scroller = find("#settings-content");
  const next = panels.querySelector<HTMLElement>(`[data-panel="${group}"]`)!;
  const current = panels.querySelector<HTMLElement>(".settings-section:not([hidden]):not(.settings-exit)");
  const activeButton = settingsBox.querySelector<HTMLButtonElement>(`[data-settings-group="${group}"]`)!;
  if (next === current) return;
  if (duration && current && settingsBox.open) {
    const previous = settingsPageExit;
    const liveOpacity = Number(getComputedStyle(current).opacity);
    const chosen = previous && Number(getComputedStyle(previous).opacity) > liveOpacity ? previous : current;
    const visibleOpacity = Number(getComputedStyle(chosen).opacity);
    const exit = chosen === previous ? chosen : chosen.cloneNode(true) as HTMLElement;
    previous?.remove();
    exit.querySelectorAll("[id]").forEach(node => node.removeAttribute("id"));
    exit.removeAttribute("id");
    exit.removeAttribute("data-panel");
    exit.classList.add("settings-exit");
    exit.inert = true;
    exit.setAttribute("aria-hidden", "true");
    if (chosen === current) exit.style.top = -scroller.scrollTop + "px";
    panels.append(exit);
    for (const animation of exit.getAnimations()) animation.cancel();
    settingsPageExit = exit;
    const fading = exit.animate([{ opacity: visibleOpacity }, { opacity: 0 }],
      { duration: duration * .3, easing: moveEase, fill: "both" });
    fading.finished.then(() => {
      exit.remove();
      if (settingsPageExit === exit) settingsPageExit = null;
    }, () => {});
  } else if (settingsPageExit) {
    settingsPageExit.remove();
    settingsPageExit = null;
  }

  current?.getAnimations().forEach(animation => animation.cancel());
  if (current) current.hidden = true;
  next.hidden = false;
  for (const button of settingsBox.querySelectorAll<HTMLButtonElement>("[data-settings-group]")) {
    if (button === activeButton) button.setAttribute("aria-current", "true");
    else button.removeAttribute("aria-current");
  }
  scroller.scrollTop = 0;
  if (!settingsBox.open) return;
  moveSelection(find(".settings-groups .selection-pill"), activeButton, duration);
  if (duration) next.animate([{ opacity: 0 }, { opacity: 0, offset: .5 }, { opacity: 1 }],
    { duration, easing: moveEase });
}

function settingsOrigin() {
  const from = (settingsAnchor?.isConnected ? settingsAnchor : find('[data-action="settings"]')).getBoundingClientRect();
  const to = settingsBox.getBoundingClientRect();
  return `translate(${from.x + from.width / 2 - (to.x + to.width / 2)}px, ${from.y + from.height / 2 - (to.y + to.height / 2)}px) scale(.22)`;
}

export function finishSettingsMotion() {
  for (const animation of settingsMotion) if (animation.playState === "running") animation.finish();
}

function animateSettings(opening: boolean, pointer: boolean, immediate = false) {
  const prior = settingsBox.dataset.phase;
  const fresh = opening && prior !== "closing";
  const duration = immediate ? 0 : animationTime(pointer, 280, 200);
  const reduce = reduceMotion();
  const revision = ++settingsRevision;
  const content = [...settingsBox.querySelectorAll<HTMLElement>(".settings-header, .settings-body")];
  const transform = fresh ? settingsOrigin() : getComputedStyle(settingsBox).transform;
  const opacity = content.map(node => fresh ? 0 : Number(getComputedStyle(node).opacity));
  for (const animation of settingsMotion) animation.cancel();
  settingsMotion = [];
  delete settingsBox.dataset.phase;
  settingsBox.style.setProperty("--settings-speed", duration + "ms");
  settingsBox.dataset.phase = opening ? "opening" : "closing";
  if (duration && !reduce) {
    settingsMotion.push(settingsBox.animate(
      [{ transform }, { transform: opening ? "none" : settingsOrigin() }],
      { duration, easing: expandEase, fill: "both" },
    ));
  }
  if (duration) content.forEach((node, index) => {
    const start = { opacity: opacity[index], offset: 0 };
    const hold = { opacity: opening ? opacity[index] : 0, offset: opening ? .5 : .3 };
    settingsMotion.push(node.animate([start, hold, { opacity: opening ? 1 : 0, offset: 1 }],
      { duration, easing: moveEase, fill: "both" }));
  });

  const complete = () => {
    if (settingsRevision !== revision) return;
    if (!opening && settingsBox.open) settingsBox.close();
    for (const animation of settingsMotion) animation.cancel();
    settingsMotion = [];
    settingsBox.dataset.phase = opening ? "open" : "closed";
  };
  if (settingsMotion.length) Promise.all(settingsMotion.map(animation => animation.finished)).then(complete, () => {});
  else complete();
}

export function openSettings(group: SettingGroup = "appearance", source?: HTMLElement, pointer = false) {
  renderSettings();
  if (!settingsBox.open || group === "connection") selectSettings(group);
  if (settingsBox.open) {
    if (settingsBox.dataset.phase === "closing") animateSettings(true, pointer);
    return;
  }
  settingsReturnFocus = source || (document.activeElement instanceof HTMLElement ? document.activeElement : null);
  settingsAnchor = source ?? null;
  settingsPointer = pointer;
  settingsBox.showModal();
  refreshSettingsSelection();
  settingsBox.querySelector<HTMLElement>('[data-settings-group][aria-current="true"]')?.focus();
  animateSettings(true, pointer);
}

export function closeSettings(immediate = false, pointer = settingsPointer) {
  if (settingsBox.open && (settingsBox.dataset.phase !== "closing" || immediate)) animateSettings(false, pointer, immediate);
}

settingsBox.addEventListener("keydown", event => {
  if (event.key !== "Escape" || event.isComposing || event.defaultPrevented) return;
  event.preventDefault();
  closeSettings(false, false);
});

settingsBox.addEventListener("cancel", event => {
  event.preventDefault();
  closeSettings(false, false);
});

settingsBox.addEventListener("close", () => {
  if (settingsBox.open) return;
  const source = settingsReturnFocus;
  settingsReturnFocus = null;
  settingsAnchor = null;
  const active = document.activeElement;
  if (active && active !== document.body && active !== source && !settingsBox.contains(active)) return;
  const next = source?.isConnected && source !== document.body ? source : find('[data-action="settings"]');
  next?.focus({ preventScroll: true });
});

settingsBox.addEventListener("click", async event => {
  const target = (event.target as Element).closest<HTMLButtonElement>("button");
  if (!target) return;
  if (target.hasAttribute("data-settings-close")) { closeSettings(false, event.detail > 0); return; }
  const group = target.dataset.settingsGroup as SettingGroup;
  if (group) {
    selectSettings(group, animationTime(event.detail > 0, 240, 200));
    target.focus({ preventScroll: true });
    return;
  }
  const action = target.dataset.settingsAction;
  if (!action) return;
  const key = target.dataset.key;
  const program = target.closest<HTMLElement>("[data-program]");
  const error = program?.querySelector<HTMLElement>(".program-error") || find("#settings-command-status");
  const probing = action === "detectConnection" || action === "refreshModels";
  const enabled = !target.disabled;
  if (!enabled) return;
  if (probing && key) pendingConnection.add(key);
  error.textContent = "";
  renderSettings();
  try {
    const result = await bridgeApi.call(action, ...(key ? [key] : []));
    if (!result.ok) error.textContent = result.error;
    else {
      update(result.view);
      if (action === "diagnostics") error.textContent = "诊断信息已复制。";
    }
  } catch { error.textContent = "操作未完成，请重试。"; }
  finally {
    if (probing && key) pendingConnection.delete(key);
    renderSettings();
    if (probing && settingsBox.open && document.activeElement === document.body && !target.disabled) target.focus();
  }
});

settingsBox.addEventListener("change", async event => {
  const control = event.target as HTMLInputElement | HTMLSelectElement;
  if (!control.id.startsWith("pref-")) return;
  const key = control.id.slice("pref-".length);
  const value = control instanceof HTMLInputElement ? control.checked :
    key === "sendOnEnter" ? control.value === "true" : control.value;
  const action = key === "shareCodexHistory" ? "codexHistory" : "preference";
  const args = action === "preference" ? [key, value] : [value];
  const revision = Symbol();
  const error = find("#" + control.id + "-error");
  pendingSettings.set(key, revision);
  error.textContent = "";
  try {
    const result = await bridgeApi.call(action, ...args);
    if (result.ok) update(result.view);
    else if (pendingSettings.get(key) === revision) error.textContent = result.error;
  } catch {
    if (pendingSettings.get(key) === revision) error.textContent = "未能保存设置，请重试。";
  } finally {
    if (pendingSettings.get(key) === revision) pendingSettings.delete(key);
    renderSettings();
  }
});

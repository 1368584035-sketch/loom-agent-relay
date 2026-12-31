import { isConsultant, relayOrder } from "../relay-policy.mjs";
import { resolveRoleAvatar, roleAvatarCatalog } from "../avatars.mjs";
import type { View, Role, Engine, ModelChoice } from "../types.js";
import { type RelayReply, type PageName, type TaskFilter, bridgeApi, view, update, onView, onUIAction, requestUI,
  navigation, viewState, pageNames, dashboardFilters, conversationKey, expandedProjects, composerState } from "./state.mjs";
import { find, escapeText, engineLabels, renderModel, renderEffort, roleBinding, avatar, avatarMarkup,
  toast, call, actionButton, iconMarkup, motionPreference, contrastPreference, resizing, markResized, reduceMotion, animationTime, moveSelection, moveEase } from "./shared.mjs";
import { settingsBox, initSettings, openSettings, closeSettings, renderSettings, finishSettingsMotion, refreshSettingsSelection } from "./settings-panel.mjs";
import { renderComposer, growComposer, positionMentions, finishMentionMotion, addRole, restoreDraft } from "./composer.mjs";
import { updateList, inspect, taskButton } from "./sidebar.mjs";
import { renderDashboard } from "./dashboard.mjs";
import { updateTranscript } from "./transcript.mjs";
import { initStream } from "./stream.mjs";
import { finishPanelMotion, syncPanels, resizePanels, togglePanel } from "./panels.mjs";
import "./drawer.mjs";
import "./palette.mjs";

const scrollView = find("#history");
const transcript = find("#transcript");
const request = find<HTMLTextAreaElement>("#request");
const mentions = find("#mentions");
const dialogBox = find<HTMLDialogElement>("#dialog");

document.addEventListener("error", event => {
  const image = event.target;
  if (image instanceof HTMLImageElement && image.classList.contains("avatar-img") && image.parentElement)
    image.parentElement.dataset.broken = "true";
}, true);

const pages: Record<PageName, HTMLElement> = {
  dashboard: find("#dashboard-view"), tasks: find("#task-view"), roles: find("#role-view"),
};
let pageMotion: Animation | undefined;
let pageExitAnimation: Animation | undefined;
let titleTransition: ViewTransition | undefined;
let titleAnimation: Animation | undefined;

function uiMotionChange() {
  finishPanelMotion();
  finishSettingsMotion();
  refreshSettingsSelection();
  finishMentionMotion();
  endPageMotion();
  refreshNavigationSelection();
  stopTitleMotion();
}
motionPreference.addEventListener("change", uiMotionChange);


onView((next, previous) => {
  const priorWarning = previous?.settingsWarning;
  const previousKey = previous && conversationKey(previous.root, previous.task?.id);
  const nextKey = conversationKey(next.root, next.task?.id);
  if (previousKey !== nextKey) restoreDraft(previousKey, nextKey);
  if (previous?.root !== next.root) {
    expandedProjects.set(next.root, true);
    viewState.dashboardFilter = "all";
    if (!next.task) viewState.page = "dashboard";
  } else if (previous?.task && !next.task) viewState.page = "dashboard";
  const options = view.settings;
  const root = document.documentElement;
  root.dataset.density = options.density;
  root.dataset.fontSize = options.fontSize;
  const priorMotion = root.dataset.reduceMotion;
  root.dataset.reduceMotion = options.reduceMotion;
  if (priorMotion && priorMotion !== options.reduceMotion) uiMotionChange();
  root.dataset.highContrast = String(contrastPreference.matches);
  root.dataset.reducedTransparency = String(next.reducedTransparency);
  const send = find<HTMLButtonElement>("#send");
  send.title = options.sendOnEnter ? "派活 (Return)" : "派活 (⌘ Return)";
  send.setAttribute("aria-keyshortcuts", options.sendOnEnter ? "Enter" : "Meta+Enter");
  render();
  renderSettings();
  if (view.settingsWarning && view.settingsWarning !== priorWarning) toast(view.settingsWarning);
});

function renderRoles() {
  const grid = find("#role-grid");
  const filter = viewState.roleFilter;
  for (const button of find("#role-filters").querySelectorAll<HTMLButtonElement>("button"))
    button.setAttribute("aria-pressed", String(button.dataset.value === filter));
  const html = view.roles.filter(role => filter === "all" || role.engine === filter).map(role => {
    const permission = isConsultant(role) ? "独立咨询" : role.readOnly ? "只读" : "可处理临时文件";
    return '<article class="role-card"><header>' + avatar(role) + '<div><h2>' + escapeText(role.name) +
      '</h2><p class="permission-badge">' + engineLabels[role.engine] + " · " + permission + '</p></div></header><dl>' +
      "<dt>职责</dt><dd>" + escapeText(role.duty) + "</dd>" +
      "<dt>风格</dt><dd>" + escapeText(role.voice) + "</dd>" +
      "<dt>禁令</dt><dd>" + escapeText(role.forbidden) + "</dd>" +
      '</dl><footer class="role-card-foot"><span class="model-badge">' + escapeText(renderModel(role.model) +
        (role.effort ? " · " + renderEffort(role.effort) : "")) + '</span>' +
      '<button type="button" class="icon-button primary role-edit-fab" data-action="edit-role" data-value="' + escapeText(role.id) +
      '" aria-label="编辑 ' + escapeText(role.name) + '" title="编辑 ' + escapeText(role.name) + '">' +
      iconMarkup("pencil") + "</button></footer></article>";
  }).join("") || '<p class="muted">这个引擎下还没有职位</p>';
  if (grid.dataset.html !== html) {
    const focused = document.activeElement instanceof HTMLButtonElement && grid.contains(document.activeElement) ?
      document.activeElement.dataset.value : undefined;
    grid.innerHTML = html;
    grid.dataset.html = html;
    if (focused) [...grid.querySelectorAll("button")].find(button =>
      button.dataset.value === focused)?.focus({ preventScroll: true });
  }
}

function refreshNavigationSelection(duration = 0) {
  const selected = find(`.navigation [data-action="${viewState.page}"]`);
  moveSelection(find(".navigation .selection-pill"), selected, duration);
}

function endPageMotion() {
  pageExitAnimation?.cancel();
  pageMotion?.cancel();
  navigation.pageExit?.remove();
  navigation.pageExit = null;
}

function copyPageForMotion(page: HTMLElement) {
  const copy = page.cloneNode(true) as HTMLElement;
  copy.removeAttribute("id");
  copy.setAttribute("aria-hidden", "true");
  copy.inert = true;
  copy.classList.add("page-exit");
  copy.querySelectorAll("[id]").forEach(node => node.removeAttribute("id"));
  copy.querySelectorAll(".mentions").forEach(node => node.remove());
  copy.style.width = page.getBoundingClientRect().width + "px";
  return copy;
}

function showPage(page: PageName, pointer: boolean) {
  if (viewState.page === page && !navigation.pendingTask) return;
  if (navigation.pendingTask) {
    cancelTaskSelection();
    void call("snapshot");
  } else stopTitleMotion();
  if (viewState.page === page) return;
  if (page !== "tasks") requestUI({ name: "close-artifact" });
  const duration = animationTime(pointer, 260, 200);
  const current = pages[viewState.page];
  const leavingFocus = current.contains(document.activeElement);
  const currentOpacity = Number(getComputedStyle(current).opacity);
  const previousOpacity = navigation.pageExit ? Number(getComputedStyle(navigation.pageExit).opacity) : 0;
  const reuse = navigation.pageExit && previousOpacity > currentOpacity;
  const outgoing = duration ? reuse ? navigation.pageExit : copyPageForMotion(current) : null;
  const scroll = current.querySelector(".history")?.scrollTop;
  const roleScroll = current.scrollTop;
  endPageMotion();
  if (outgoing) {
    find(".main").append(outgoing);
    if (!reuse) {
      outgoing.scrollTop = roleScroll;
      const history = outgoing.querySelector(".history");
      if (scroll !== undefined && history) history.scrollTop = scroll;
    }
    navigation.pageExit = outgoing;
    pageExitAnimation = outgoing.animate([{ opacity: reuse ? previousOpacity : currentOpacity }, { opacity: 0 }],
      { duration: duration * .3, easing: moveEase, fill: "both" });
    pageExitAnimation.finished.then(() => {
      outgoing.remove();
      if (navigation.pageExit === outgoing) navigation.pageExit = null;
    }, () => {});
  }
  viewState.page = page;
  viewState.picker = false;
  render(duration);
  if (leavingFocus) find(`.navigation [data-action="${page}"]`).focus({ preventScroll: true });
  const incoming = pages[page];
  if (duration) pageMotion = incoming.animate([{ opacity: 0 }, { opacity: 0, offset: .5 }, { opacity: 1 }],
    { duration, easing: moveEase, fill: "backwards" });
}

function render(navigationDuration?: number) {
  const tasks = viewState.page === "tasks";
  find(".workspace").dataset.page = viewState.page;
  find("#mode").hidden = !view.simulated;
  find("#mode").textContent = view.simulated ? "模拟验收" : "";
  syncPanels();
  for (const page of Object.keys(pageNames) as PageName[]) {
    const active = page === viewState.page;
    pages[page].hidden = !active;
    const button = find(`.navigation [data-action="${page}"]`);
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  }
  if (navigationDuration !== undefined || !find(".navigation .selection-pill").style.width)
    refreshNavigationSelection(navigationDuration);
  find("#composer").hidden = !view.task;
  updateList();
  if (tasks) {
    updateTranscript();
    inspect();
    renderComposer();
  } else {
    finishMentionMotion();
    mentions.hidden = true;
    if (viewState.page === "roles") renderRoles();
    else renderDashboard();
  }
  syncToolbarTitle();
}

function syncToolbarTitle(animate = false) {
  if (!view) return;
  const label = find("#window-title");
  label.hidden = viewState.page !== "tasks";
  const task = viewState.page === "tasks" ? view.task : undefined;
  const heading = task && transcript.querySelector(".task-page-title");
  const concealed = Boolean(heading && heading.getBoundingClientRect().bottom > scrollView.getBoundingClientRect().top + 12);
  const text = task?.title || pageNames[viewState.page];
  const changed = label.dataset.concealed !== String(concealed);
  const replaced = label.textContent !== text;
  if (!changed && !replaced) return;
  const current = getComputedStyle(label);
  const start = { opacity: Number(current.opacity), transform: current.transform };
  titleAnimation?.cancel();
  label.textContent = text;
  label.dataset.concealed = String(concealed);
  const duration = animate && changed && !replaced ? animationTime(false, 220, 180) : 0;
  if (!duration) return;
  const end = { opacity: concealed ? 0 : 1, transform: "none" };
  if (!reduceMotion()) {
    if (!start.opacity) start.transform = "translateY(4px)";
    if (concealed) end.transform = "translateY(4px)";
  } else start.transform = "none";
  titleAnimation = label.animate([start, end], { duration, easing: moveEase });
}

scrollView.addEventListener("scroll", () => syncToolbarTitle(true), { passive: true });

function stopTitleMotion() {
  titleTransition?.skipTransition();
  titleTransition = undefined;
  titleAnimation?.cancel();
  titleAnimation = undefined;
}

function cancelTaskSelection() {
  navigation.requestSequence++;
  navigation.pendingTask = undefined;
  stopTitleMotion();
}

function commitSelection(next: View, id?: string, focus = false) {
  if (dialogBox.open) dialogBox.close();
  endPageMotion();
  viewState.page = next.task ? "tasks" : "dashboard";
  viewState.picker = false;
  if (next.revision > view.revision) update(next);
  else render();
  refreshNavigationSelection();
  if (focus && id) (taskButton(id, next.root) || scrollView).focus({ preventScroll: true });
}

async function selectProject(action: "project" | "demo" | "createProject", root?: string) {
  cancelTaskSelection();
  const sequence = navigation.requestSequence;
  const result = await call(action, ...(root === undefined ? [] : [root]));
  if (result?.ok && result.value !== false && sequence === navigation.requestSequence) commitSelection(result.view);
}

async function selectTask(id: string, pointer: boolean, root = view.root) {
  const sequence = ++navigation.requestSequence;
  stopTitleMotion();
  const intent = { id, root, push: undefined as View | undefined };
  navigation.pendingTask = intent;
  let reply: RelayReply;
  try { reply = await bridgeApi.call("task", id, root); }
  catch {
    if (sequence === navigation.requestSequence) {
      navigation.pendingTask = undefined;
      toast("无法完成操作，请重开应用后再试。");
    }
    return;
  }
  if (sequence !== navigation.requestSequence) return;
  if (!reply.ok) {
    navigation.pendingTask = undefined;
    toast(reply.error);
    return;
  }
  const oldTitle = taskButton(id, root)?.querySelector<HTMLElement>(".task-title");
  const different = view.task?.id !== id || view.root !== root;
  const duration = animationTime(pointer, 260, 200);
  const focus = find("#task-list").contains(document.activeElement) || pages.dashboard.contains(document.activeElement);
  const commit = () => {
    if (sequence !== navigation.requestSequence) return;
    navigation.pendingTask = undefined;
    commitSelection(intent.push || reply.view, id, focus);
  };

  const fadeTitle = () => {
    if (sequence !== navigation.requestSequence || !duration || resizing()) return;
    transcript.querySelector(".task-page-title")?.animate([{ opacity: .35 }, { opacity: 1 }],
      { duration: 150, easing: moveEase });
  };
  if (!different || !duration || reduceMotion() || !oldTitle || !document.startViewTransition || settingsBox.open || dialogBox.open) {
    commit();
    if (different && !dialogBox.open && !settingsBox.open) fadeTitle();
    return;
  }

  const documentRoot = document.documentElement;
  documentRoot.style.setProperty("--title-speed", duration + "ms");
  const nameTitle = (node: HTMLElement) => {
    navigation.titleNames.set(node, sequence);
    node.style.viewTransitionName = "relay-title";
  };
  const clearTitle = (node: HTMLElement) => {
    if (navigation.titleNames.get(node) !== sequence) return;
    navigation.titleNames.delete(node);
    node.style.viewTransitionName = "";
  };
  nameTitle(oldTitle);
  let nextTitle: HTMLElement | null = null;
  const transition = document.startViewTransition(() => {
    clearTitle(oldTitle);
    if (sequence !== navigation.requestSequence) return;
    commit();
    nextTitle = transcript.querySelector<HTMLElement>(".task-page-title");
    if (nextTitle) nameTitle(nextTitle);
  });
  titleTransition = transition;
  transition.ready.catch(() => {
    if (titleTransition === transition) fadeTitle();
  });
  const clean = () => {
    clearTitle(oldTitle);
    if (nextTitle) clearTitle(nextTitle);
    if (titleTransition === transition) titleTransition = undefined;
  };
  transition.finished.then(clean, clean);
}

function showDialog(type: string, title: string, content: string) {
  if (dialogBox.open && navigation.openDialog !== type) dialogBox.close();
  navigation.openDialog = type;
  dialogBox.innerHTML = '<h2 id="dialog-title">' + escapeText(title) + "</h2>" + content;
  if (!dialogBox.open) dialogBox.showModal();
}

function dialogFooter(submitLabel = "保存") {
  return "<footer>" + actionButton("close-dialog", "取消") + '<button class="primary" type="submit">' +
    escapeText(submitLabel) + "</button></footer>";
}

const customModel = "!custom";
function modelOptions(engine: Engine, choices: ModelChoice[], selected: string) {
  const groups = new Map<string, string[]>();
  const option = (model: ModelChoice) =>
    '<option value="' + escapeText(model.id) + '"' + (model.id === selected ? " selected" : "") +
    ">" + escapeText(model.name) + "</option>";
  for (const model of choices) {
    const group = engine === "codex" ? "" : model.id.startsWith("gemini-") ? "Gemini" :
      model.id.startsWith("claude-") ? "Claude" : "其他模型";
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group)!.push(option(model));
  }
  const previous = selected && selected !== customModel && !choices.some(model => model.id === selected)
    ? option({ id: selected, name: renderModel(selected) + "（当前选择）" }) : "";
  return previous + [...groups].map(([group, options]) => group ?
    '<optgroup label="' + group + '">' + options.join("") + "</optgroup>" : options.join("")).join("") +
    option({ id: customModel, name: "手动填写模型编号…" });
}

function toggleCustomModel(form: HTMLFormElement) {
  const manual = form.querySelector<HTMLInputElement>('input[name="customModel"]')!;
  const selected = form.querySelector<HTMLSelectElement>('select[name="model"]')!.value === customModel;
  manual.closest("label")!.hidden = !selected;
  manual.disabled = !selected;
}


function selectedFormModel(form: HTMLFormElement) {
  const selected = form.querySelector<HTMLSelectElement>('select[name="model"]')!.value;
  return selected === customModel ? form.querySelector<HTMLInputElement>('input[name="customModel"]')!.value.trim() : selected;
}

function updateEffortOptions(form: HTMLFormElement, engine: Engine) {
  const model = selectedFormModel(form);
  const saved = navigation.formEfforts.get(form)?.get(engine + ":" + model) || "";
  const options = view.models[engine].find(choice => choice.id === model)?.efforts;
  const select = form.querySelector<HTMLSelectElement>('select[name="effort"]')!;
  const status = form.querySelector<HTMLElement>("[data-effort-status]")!;
  const values = options || [];
  const option = (id: string, name: string) =>
    '<option value="' + escapeText(id) + '"' + (id === saved ? " selected" : "") + ">" + escapeText(name) + "</option>";
  select.innerHTML = option("", "程序默认") + values.map(value => option(value, renderEffort(value))).join("") +
    (saved && !values.includes(saved) ? option(saved, renderEffort(saved) + "（当前保存）") : "");
  status.textContent = saved && options && !values.includes(saved) ? "当前保存的档位已不可选，请重新选择。" :
    options && !values.length ? "当前模型使用程序默认档位。" : "";
}

async function refreshModelChoices(form: HTMLFormElement, engine: Engine) {
  const select = form.querySelector<HTMLSelectElement>('select[name="model"]')!;
  const status = form.querySelector<HTMLElement>("[data-model-status]")!;
  const refresh = Symbol();
  navigation.latestModelRefresh.set(form, refresh);
  const model = selectedFormModel(form);
  updateEffortOptions(form, engine);
  status.textContent = view.simulated ? "" : "正在读取模型和思考强度选项…";
  try {
    const result = await bridgeApi.call("models", engine, /^[A-Za-z0-9_.:-]{1,100}$/.test(model) ? model : undefined);
    if (!form.isConnected || refresh !== navigation.latestModelRefresh.get(form)) return;
    if (result.ok) {
      const choices = result.value as ModelChoice[];
      view.models[engine] = choices;
      select.innerHTML = modelOptions(engine, choices, select.value);
      updateEffortOptions(form, engine);
      status.textContent = "";
      return;
    }
  } catch {
    if (!form.isConnected || refresh !== navigation.latestModelRefresh.get(form)) return;
  }
  status.textContent = "模型列表暂时无法更新，可以使用已显示的选项。";
}

function roleForm(role?: Role) {
  const values = role || { id: "", name: "", duty: "", voice: "", forbidden: "", engine: "agy",
    model: "gemini-4-neon", readOnly: true };
  const selectedAvatar = resolveRoleAvatar(values);
  const avatarChoices = roleAvatarCatalog.map(({ id, label, letter }) =>
    '<label class="avatar-choice"><input type="radio" class="sr-only" name="avatar" value="' + id + '"' +
    (id === selectedAvatar ? " checked" : "") + '>' + avatarMarkup(id, letter) +
    '<span class="avatar-choice-label">' + escapeText(label) + '</span></label>').join("");
  showDialog("role", role ? "编辑职位" : "新建职位",
    '<form data-form="role" data-id="' + escapeText(values.id) + '" data-model-engine="' + values.engine +
    '" data-initial-avatar="' + selectedAvatar + '" data-is-new="' + !role + '">' +
    '<label class="field">职位名称<input name="name" maxlength="20" required value="' + escapeText(values.name) + '"></label>' +
    '<fieldset><legend>职位头像</legend><div class="avatar-grid">' + avatarChoices + '</div></fieldset>' +
    '<label class="field">一句话职责<textarea name="duty" maxlength="340" required>' + escapeText(values.duty) + "</textarea></label>" +
    '<label class="field">说话风格<textarea name="voice" maxlength="340" required>' + escapeText(values.voice) + "</textarea></label>" +
    '<label class="field">绝对不能做<textarea name="forbidden" maxlength="340" required>' + escapeText(values.forbidden) + "</textarea></label>" +
    '<fieldset><legend>权限与绑定</legend><label class="field">程序<select name="engine"><option value="agy"' +
    (values.engine === "agy" ? " selected" : "") + '>Antigravity</option><option value="codex"' +
    (values.engine === "codex" ? " selected" : "") + ">Codex</option></select></label>" +
    '<div class="model-row"><label class="field">模型<select name="model">' + modelOptions(values.engine as Engine, view.models[values.engine as Engine], values.model) +
    '</select></label><label class="field">思考强度<select name="effort"><option value="">程序默认</option></select></label></div>' +
    '<div class="caption" data-model-status role="status"></div><div class="caption" data-effort-status role="status"></div>' +
    '<label class="field" hidden>模型编号<input name="customModel" required disabled maxlength="100"></label>' +
    '<label><input type="checkbox" name="readOnly"' + (values.readOnly ? " checked" : "") +
    ">只读，由 Loom 保存结果</label></fieldset>" + dialogFooter() + "</form>");
  const form = dialogBox.querySelector<HTMLFormElement>('form[data-form="role"]')!;
  navigation.formEfforts.set(form, new Map(role?.effort ? [[role.engine + ":" + role.model, role.effort]] : []));
  void refreshModelChoices(form, values.engine as Engine);
}

function projectOptions(root = view.root, deleting = false) {
  const project = view.projects.find(item => item.root === root);
  if (!project) return;
  const controls = project.removable ?
    '<div class="card-actions">' + actionButton("project-remove", "从 Loom 移除", "", root) +
    (project.canTrash ? actionButton("project-trash", "将项目移到废纸篓…", "danger", root) : "") + "</div>" +
    '<p class="caption">从 Loom 移除后，原文件夹和报告都保留。</p>' : "";
  showDialog("project-options", deleting ? "删除项目" : "管理当前项目", "<h3>" + escapeText(project.name) +
    '</h3><p class="path project-location">' + escapeText(root) + "</p>" + controls + "<footer>" +
    actionButton("close-dialog", deleting ? "取消" : "完成") +
    (deleting ? "" : actionButton("project", "打开项目…", "primary")) + "</footer>");
  if (deleting) dialogBox.querySelector<HTMLButtonElement>('[data-action="close-dialog"]')?.focus();
}

function confirmTrash(path: string, name: string, target: "project" | "task", value: string) {
  const label = target === "project" ? "项目" : "对话";
  showDialog("trash", "将" + label + "移到废纸篓？",
    "<h3>" + escapeText(name) + "</h3><p>整个" + label + '文件夹及其内容将移到 macOS 废纸篓。</p><p class="path project-location">' + escapeText(path) +
    "</p><footer>" + actionButton("close-dialog", "取消") +
    actionButton("confirm-" + target + "-trash", "移到废纸篓", "danger", value) + "</footer>");
}

function requestChecked() { return !!document.querySelector<HTMLInputElement>("#checked-run")?.checked; }

async function onAction(action: string, value?: string, source?: HTMLButtonElement, pointer = false) {
  if (!view) return;
  if (action === "command-palette") { requestUI({ name: action }); return; }
  if (action === "notification-task") {
    if (settingsBox.open) closeSettings(true);
    cancelTaskSelection();
    viewState.page = "tasks";
    render();
    return;
  }
  if (Object.hasOwn(pageNames, action)) {
    if (!document.querySelector("dialog[open]")) showPage(action as PageName, pointer);
    return;
  }
  if (action === "dashboard-filter" || action === "jump-attention") {
    const filter = action === "jump-attention" ? "attention" : value;
    if (!filter || !Object.hasOwn(dashboardFilters, filter)) return;
    viewState.dashboardFilter = filter as TaskFilter;
    if (viewState.page === "dashboard") render();
    else showPage("dashboard", pointer);
    if (action === "jump-attention" || filter !== "all" && source?.closest(".sidebar")) {
      const heading = find("#workflows-heading");
      heading.scrollIntoView({ block: "start" });
      heading.focus({ preventScroll: true });
    }
    return;
  }
  if (action === "role-filter" && (value === "all" || value === "agy" || value === "codex")) {
    viewState.roleFilter = value;
    renderRoles();
    return;
  }
  if (action === "toggle-sidebar" || action === "toggle-inspector") {
    if (!document.querySelector("dialog[open]")) togglePanel(action === "toggle-sidebar" ? "sidebar" : "inspector");
    return;
  }
  if (action === "toggle-project" && source?.dataset.root) {
    const root = source.dataset.root;
    expandedProjects.set(root, source.getAttribute("aria-expanded") !== "true");
    updateList();
    return;
  }
  if (action === "new-task") {
    const project = view.projects.find(item => item.root === (source?.dataset.root ?? view.root));
    if (!project?.available) return;
    showDialog("task", "新建对话", '<form data-form="task" data-root="' + escapeText(project.root) + '"><p class="muted">' +
      escapeText(project.name) + '</p><p class="path project-location">' + escapeText(project.root) +
      '</p><label class="field">对话名称<input name="title" maxlength="65" required placeholder="例如：优化 1"></label>' +
      '<label class="field">任务说明（可选）<textarea name="description" rows="4"></textarea></label>' + dialogFooter("创建") + "</form>");
    return;
  }
  if (action === "edit-stages" && view.task) {
    showDialog("stages", "编辑阶段", '<form data-form="stages" data-root="' + escapeText(view.root) +
      '" data-task="' + escapeText(view.task.id) + '"><label class="field">一行一个阶段<textarea name="stages" rows="6" maxlength="1800" placeholder="阶段 1 · 整理材料&#10;阶段 2 · 提交验收">' +
      escapeText(view.stages?.names.join("\n")) + "</textarea></label>" + dialogFooter() + "</form>");
    return;
  }
  if (action === "select-stage" && view.task && value) {
    const result = await call("selectStage", view.root, view.task.id, value);
    if (result) [...find("#inspector").querySelectorAll<HTMLButtonElement>(".stage-choice")]
      .find(button => button.dataset.value === value)?.focus({ preventScroll: true });
    return;
  }
  if (action === "choose-attachments" && view.task && !composerState.attachmentPending && !viewState.loading) {
    composerState.attachmentPending = true;
    renderComposer();
    try { await call("chooseAttachments", view.root, view.task.id); }
    finally { composerState.attachmentPending = false; renderComposer(); }
    return;
  }
  if ((action === "detach-attachment" || action === "reveal-attachment") && view.task && value) {
    await call(action === "detach-attachment" ? "detachAttachment" : "revealAttachment", view.root, view.task.id, value);
    return;
  }
  if (action === "new-role" || action === "edit-role") {
    roleForm(action === "edit-role" ? view.roles.find(role => role.id === value) : undefined);
    return;
  }
  if (action === "settings") { openSettings(value === "connection" ? "connection" : "appearance", source, pointer); return; }
  if (action === "copy-code") {
    const code = source?.closest(".markdown-code")?.querySelector("pre code")?.textContent;
    if (code !== undefined && await call("copyCode", code)) toast("代码已复制。");
    return;
  }
  if (action === "project-options" || action === "delete-project") {
    projectOptions(source?.dataset.root, action === "delete-project"); return;
  }
  if (action === "project-trash" && value) {
    const project = view.projects.find(item => item.root === value && item.canTrash);
    if (project) confirmTrash(project.root, project.name, "project", project.root);
    return;
  }
  if (action === "task-trash") {
    const root = source?.dataset.root ?? view.root;
    const id = value ?? view.task?.id;
    const task = view.projects.find(item => item.root === root)?.tasks.find(item => item.id === id);
    if (task) confirmTrash(root + "/tasks/" + task.id, task.title, "task", JSON.stringify({ root, id: task.id }));
    return;
  }
  if (action === "project-remove" || action === "confirm-project-trash" || action === "confirm-task-trash") {
    const method = action === "project-remove" ? "removeProject" : action === "confirm-project-trash" ? "trashProject" : "trashTask";
    const task = method === "trashTask" ? JSON.parse(value || "{}") as { root: string; id: string } : undefined;
    cancelTaskSelection();
    if (source) source.disabled = true;
    let result: RelayReply | undefined;
    try { result = await call(method, ...(task ? [task.root, task.id] : [value])); }
    finally { if (source) source.disabled = false; }
    if (result) {
      dialogBox.close();
      toast(method === "removeProject" ? "已从 Loom 移除项目。" : "已移到废纸篓。");
    }
    return;
  }
  if (action === "close-dialog") { dialogBox.close(); return; }
  if (action === "mention") {
    if (!viewState.picker) {
      const end = request.selectionStart;
      if (!request.value.slice(0, end).match(/@([^\s@]*)$/u)) request.setRangeText("@", end, end, "end");
    }
    viewState.picker = !viewState.picker;
    request.focus();
    renderComposer(pointer);
    return;
  }
  if (action === "add-role") { addRole(value!); return; }
  if (action === "plan") {
    request.value = relayOrder.flatMap(id => view.roles.filter(role => role.id === id))
      .map(role => "@" + role.name).join(" ") + " 按职位完成调研、方案初稿、核对、定稿或执行验证，并把结果交给下一棒。" +
      (view.demo ? " 示例报告限 350 字，正式开放时间列为后续事项。" : "");
    request.focus();
    renderComposer();
    return;
  }
  if (action === "decision-option") {
    const option = view.task?.decision?.options?.[Number(value)];
    const input = document.querySelector<HTMLTextAreaElement>("#decision-note");
    if (input && option) {
      input.value = option.title + "：" + option.detail;
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    }
    return;
  }
  if (action === "remove-queued") { requestUI({ name: action, value, source }); return; }
  if (["decision-continue", "decision-stop", "decision-accept"].includes(action)) {
    await call("decision", action === "decision-continue" ? "continue" : action === "decision-accept" ? "accept-output" : "stop",
      document.querySelector<HTMLTextAreaElement>("#decision-note")?.value || "");
    return;
  }
  if (action === "allow" || action === "reject") { await call("approval", value, action === "allow"); return; }
  if (action === "retry") { await call("retry", requestChecked()); return; }
  if (action === "retry-model") { await call("change", value, requestChecked()); return; }
  if (action === "change") {
    if (view.task?.runs.at(-1)?.sent && !requestChecked()) { toast("先确认已检查上次操作和产物。"); return; }
    showDialog("change", "改派职位", '<form data-form="change"><label class="field">职位<select name="role">' +
      view.roles.filter(role => isConsultant(role) === Boolean(view.task?.consultation)).map(role => '<option value="' + escapeText(role.id) + '">' + escapeText(role.name + " · " + roleBinding(role)) +
        "</option>").join("") + "</select></label>" + dialogFooter("改派") + "</form>");
    return;
  }
  if (action === "official") { await call("openApp", value); return; }
  if (action === "task" && value) {
    await selectTask(value, pointer, source?.dataset.root);
    return;
  }
  if (action === "project" || action === "demo" || action === "new-project") {
    await selectProject(action === "new-project" ? "createProject" : action, source?.dataset.root);
    return;
  }
  if (action === "artifact" && value) { requestUI({ name: "artifact", value, source }); return; }
  if (["next", "stop", "reload", "folder"].includes(action)) {
    await call(action, value);
  }
}

document.addEventListener("click", event => {
  const button = (event.target as HTMLElement).closest<HTMLButtonElement>("button[data-action]");
  if (button) void onAction(button.dataset.action!, button.dataset.value, button, event.detail > 0);
  else if (view && viewState.picker && !(event.target as HTMLElement).closest("#composer")) {
    viewState.picker = false;
    renderComposer();
  }
});

dialogBox.addEventListener("change", event => {
  const input = event.target as HTMLInputElement | HTMLSelectElement;
  if (input.name === "engine") {
    const form = input.form!;
    const engine = input.value as Engine;
    const previous = form.dataset.modelEngine!;
    const select = form.querySelector<HTMLSelectElement>('select[name="model"]')!;
    const manual = form.querySelector<HTMLInputElement>('input[name="customModel"]')!;
    form.dataset[previous + "Model"] = select.value === customModel ? manual.value : select.value;
    const selected = form.dataset[engine + "Model"] || view.models[engine][0]?.id || customModel;
    select.innerHTML = modelOptions(engine, view.models[engine], selected);
    form.dataset.modelEngine = engine;
    toggleCustomModel(form);
    void refreshModelChoices(form, engine);
  }
  if (input.name === "model") {
    const form = input.form!;
    toggleCustomModel(form);
    if (input.value === customModel) form.querySelector<HTMLInputElement>('input[name="customModel"]')!.focus();
    void refreshModelChoices(form, form.dataset.modelEngine as Engine);
  }
  if (input.name === "customModel") void refreshModelChoices(input.form!, input.form!.dataset.modelEngine as Engine);
  if (input.name === "effort") {
    const form = input.form!;
    navigation.formEfforts.get(form)?.set(form.dataset.modelEngine + ":" + selectedFormModel(form), input.value);
  }
});

dialogBox.addEventListener("submit", async event => {
  event.preventDefault();
  const form = event.target as HTMLFormElement;
  const data = new FormData(form);
  let result: RelayReply | undefined;
  if (form.dataset.form === "task") {
    const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    if (submit.disabled) return;
    submit.disabled = true;
    try { result = await call("create", data.get("title"), data.get("description"), form.dataset.root); }
    finally { submit.disabled = false; }
    if (result) viewState.page = "tasks";
  }
  if (form.dataset.form === "stages") result = await call("saveStages", form.dataset.root, form.dataset.task, data.get("stages"));
  if (form.dataset.form === "role") {
    const chosen = data.get("avatar");
    const changedAvatar = form.dataset.isNew === "true" || chosen !== form.dataset.initialAvatar;
    result = await call("role", { id: form.dataset.id, name: data.get("name"), duty: data.get("duty"),
      voice: data.get("voice"), forbidden: data.get("forbidden"), engine: data.get("engine"),
      model: data.get("model") === customModel ? data.get("customModel") : data.get("model"),
      effort: data.get("effort"), readOnly: data.has("readOnly"), ...(changedAvatar ? { avatar: chosen } : {}) });
  }
  if (form.dataset.form === "change") result = await call("change", data.get("role"), requestChecked());
  if (result) { dialogBox.close(); render(); }
});

find<HTMLInputElement>("#search").addEventListener("input", () => view && updateList());
document.addEventListener("keydown", event => {
  if (!event.metaKey || event.isComposing || !view || event.ctrlKey || event.altKey || event.shiftKey) return;
  if (event.key === ",") {
    event.preventDefault();
    openSettings();
  }
  const page = { "1": "dashboard", "2": "tasks", "3": "roles" }[event.key];
  if (page && !document.querySelector("dialog[open]")) {
    event.preventDefault();
    void onAction(page);
  }
});
contrastPreference.addEventListener("change", () => {
  document.documentElement.dataset.highContrast = String(contrastPreference.matches);
});
window.addEventListener("resize", () => {
  markResized();
  resizePanels();
  finishSettingsMotion();
  refreshSettingsSelection();
  finishMentionMotion();
  endPageMotion();
  refreshNavigationSelection();
  stopTitleMotion();
  if (view) syncToolbarTitle();
});
new ResizeObserver(() => {
  if (view && viewState.page === "tasks" && view.task) {
    growComposer();
    positionMentions();
    syncToolbarTitle();
  }
}).observe(find(".main"));
onUIAction(action => {
  if (action.name === "palette-project" && action.root) {
    void selectProject("project", action.root);
    return;
  }
  if (action.name === "palette-task" && action.value) { void selectTask(action.value, false, action.root); return; }
  if (action.name === "palette-role" || action.name === "palette-artifact") {
    if (viewState.page !== "tasks") showPage("tasks", false);
    if (action.name === "palette-role") requestUI({ name: "prefill-role", value: action.value });
    else requestUI({ name: "artifact", value: action.value });
    return;
  }
  if (action.name === "theme") { void call("preference", "theme", action.value); return; }
  if (action.name === "export-events" && view.task) {
    void call("exportEvents", view.task.id).then(result => { if (result?.ok && result.value) toast("已导出脱敏诊断记录。"); });
    return;
  }
  if (Object.hasOwn(pageNames, action.name) || ["project", "new-project", "settings", "reload", "stop"].includes(action.name))
    void onAction(action.name, action.value);
});

bridgeApi.on("update", payload => {
  const next = payload as View;
  if (navigation.pendingTask && next.root === navigation.pendingTask.root) {
    if (next.task?.id === navigation.pendingTask.id) navigation.pendingTask.push = next;
    return;
  }
  update(next);
});
bridgeApi.on("menu", payload => void onAction(String(payload)));
bridgeApi.on("error", payload => toast(String(payload)));
initSettings();
initStream();
void call("snapshot");

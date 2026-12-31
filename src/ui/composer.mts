import { isConsultant } from "../relay-policy.mjs";
import { composerState, draftText, conversationKey, view, viewState, onUIAction } from "./state.mjs";
import { find, escapeText, actionButton, attachmentLabel, iconMarkup, roleBinding, avatar, call, toast,
  moveSelection, animationTime, reduceMotion, expandEase, moveEase, settingsOpen } from "./shared.mjs";

const request = find<HTMLTextAreaElement>("#request");
const composer = find<HTMLFormElement>("#composer");
const attachmentBox = find("#draft-attachments");
const mentions = find("#mentions");
const mentionSurface = find(".mentions-surface");
const mentionItems = find("#mention-items");
const mentionHighlight = find(".mention-highlight");
let mentionMotion: Animation | undefined;

function draftAttachments() {
  const attachments = view.attachments ?? [];
  const html = attachments.map(item => '<div class="attachment-chip">' +
    actionButton("reveal-attachment", attachmentLabel(item), "quiet attachment-name", item.id) +
    '<button type="button" class="quiet icon-button attachment-remove" data-action="detach-attachment" data-value="' + escapeText(item.id) +
    '" aria-label="移除 ' + escapeText(item.name) + '">' + iconMarkup("x") + "</button></div>").join("");
  if (attachmentBox.dataset.html !== html) {
    attachmentBox.innerHTML = html;
    attachmentBox.dataset.html = html;
  }
  attachmentBox.hidden = !html;
}

async function importAttachments(incoming: File[]) {
  if (!view?.task || viewState.page !== "tasks") { toast("先打开一条对话，再添加附件。"); return; }
  if (composerState.attachmentPending || viewState.loading) return;
  if (!incoming.length) { toast("没收到可用文件。可以先保存截图，再拖入或粘贴。"); return; }
  if ((view.attachments?.length ?? 0) + incoming.length > 5) { toast("一次最多添加 5 个附件。"); return; }
  if (incoming.reduce((sum, file) => sum + file.size, (view.attachments ?? []).reduce((sum, file) => sum + file.size, 0)) > 30 * 1024 * 1024) {
    toast("附件总大小不能超过 30 MB。");
    return;
  }
  if (incoming.some(file => !file.size || file.size > 12 * 1024 * 1024)) {
    toast("附件不能为空，每个文件最多 12 MB。");
    return;
  }
  const { root, task } = view;
  composerState.attachmentPending = true;
  renderComposer();
  try {
    const data = await Promise.all(incoming.map(async file => ({
      name: file.name || "截图.png", bytes: new Uint8Array(await file.arrayBuffer()),
    })));
    await call("attachBytes", root, task.id, data);
  } catch { toast("文件暂时无法读取，请重新添加。"); }
  finally { composerState.attachmentPending = false; renderComposer(); }
}

function droppingFiles(event: DragEvent) {
  return Array.from(event.dataTransfer?.types ?? []).includes("Files");
}

function showDropZone(on: boolean) {
  find("#drop-label").hidden = !on;
  composer.classList.toggle("drop-ready", on);
}

window.addEventListener("dragover", event => {
  if (!droppingFiles(event)) return;
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = view?.task && viewState.page === "tasks" ? "copy" : "none";
  showDropZone(Boolean(view?.task && viewState.page === "tasks"));
});

window.addEventListener("dragleave", event => {
  if (!event.relatedTarget) showDropZone(false);
});

window.addEventListener("drop", event => {
  if (!droppingFiles(event)) return;
  event.preventDefault();
  showDropZone(false);
  void importAttachments(Array.from(event.dataTransfer?.files ?? []));
});

composer.addEventListener("paste", event => {
  const files = Array.from(event.clipboardData?.files ?? []);
  if (!files.length) return;
  event.preventDefault();
  void importAttachments(files);
});

function detectedRoles(text: string) {
  const mentions = [...text.matchAll(/@([^\s@，。；、:：]+)/gu)];
  const leading = mentions[0];
  const consultant = leading?.index === text.search(/\S/) &&
    view.roles.find(role => role.name === leading[1] && isConsultant(role));
  if (consultant) return [consultant];
  return mentions.flatMap(match => {
    const role = view.roles.find(item => item.name === match[1] && !isConsultant(item));
    return role ? [role] : [];
  }).filter((role, index, all) => all.findIndex(other => other.id === role.id) === index);
}

export function growComposer() {
  if (find("#composer").hidden || find("#task-view").hidden) return;
  request.style.height = "0px";
  request.style.height = Math.min(request.scrollHeight, Math.round(window.innerHeight * .34)) + "px";
}

export function positionMentions() {
  if (mentions.hidden) return;
  const anchor = find('[data-action="mention"]').getBoundingClientRect();
  const { height, width } = mentions.getBoundingClientRect();
  const above = anchor.top >= height + 16 || (anchor.top > window.innerHeight - anchor.bottom);
  const x = Math.max(8, Math.min(window.innerWidth - width - 8, anchor.left));
  const y = Math.max(8, Math.min(window.innerHeight - height - 8,
    above ? anchor.top - height - 8 : anchor.bottom + 8));
  mentions.dataset.placement = above ? "above" : "below";
  mentions.style.left = x + "px";
  mentions.style.top = y + "px";
  const originX = Math.min(width, Math.max(0, anchor.x + anchor.width / 2 - x));
  mentionSurface.style.transformOrigin = `${originX}px ${above ? "100%" : "0"}`;
}

export function finishMentionMotion() {
  mentionMotion?.cancel();
  mentionMotion = undefined;
  for (const animation of mentionItems.getAnimations({ subtree: true })) animation.cancel();
  if (composerState.mentionClosing) mentions.hidden = true;
  composerState.mentionClosing = false;
}

function animateMentions(open: boolean, pointer: boolean, fresh: boolean) {
  const duration = animationTime(pointer, 220, 190);
  const reduce = reduceMotion();
  const before = fresh ? "scale(.96)" : getComputedStyle(mentionSurface).transform;
  mentionMotion?.cancel();
  mentionMotion = undefined;
  composerState.mentionClosing = !open;
  for (const animation of mentionItems.getAnimations({ subtree: true })) animation.cancel();
  if (open) {
    if (duration) [...mentionItems.querySelectorAll("button")].forEach((row, index) => {
      const stagger = reduce ? 0 : Math.min(index * 25, 75, duration * .33);
      row.animate([{ opacity: 0 }, { opacity: 1 }], {
        duration: reduce ? duration : duration * .35, delay: reduce ? 0 : duration * .28 + stagger, easing: moveEase,
        fill: "backwards",
      });
    });
  }
  if (!duration || (reduce && open)) {
    if (!open) mentions.hidden = true;
    composerState.mentionClosing = false;
    return;
  }
  const animation = reduce
    ? mentionItems.animate([{ opacity: 1 }, { opacity: 0 }], { duration, easing: moveEase, fill: "both" })
    : mentionSurface.animate([{ transform: before }, { transform: open ? "none" : "scale(.96)" }],
      { duration, easing: expandEase, fill: "both" });
  mentionMotion = animation;
  animation.finished.then(() => {
    if (mentionMotion !== animation) return;
    if (!open) mentions.hidden = true;
    composerState.mentionClosing = false;
    mentionMotion = undefined;
    animation.cancel();
  }, () => {});
}

function trackMention(target: Element | null) {
  const option = target?.closest<HTMLElement>(".mention-option");
  mentionHighlight.hidden = !option;
  if (option) moveSelection(mentionHighlight, option, animationTime(true, 220, 180));
}

mentions.addEventListener("pointerover", event => trackMention(event.target as Element));
mentions.addEventListener("pointerleave", () => trackMention(document.activeElement));
mentions.addEventListener("focusin", event => trackMention(event.target as Element));
mentions.addEventListener("focusout", event => trackMention(event.relatedTarget as HTMLElement | null));

export function renderComposer(pointer = false) {
  const picks = detectedRoles(request.value);
  const current = picks[0];
  const consulting = picks.some(isConsultant);
  const running = view.task?.runs.at(-1);
  const data = current && view.quotas[current.engine]?.[0];
  find("#binding").textContent = consulting ? "独立咨询 · 只发送本次文字" : current ?
    current.name + " · " + roleBinding(current) +
    (data ? " · " + data.label + "剩余 " + Math.max(0, 100 - data.used) + "%" : "") +
    (picks.length > 1 ? " · 共 " + picks.length + " 棒" : "") :
    running ? roleBinding(running.job.role, running.actualModel, running.effort || running.job.role.effort) :
    "选择职位";
  find<HTMLButtonElement>("#send").disabled = !view.task || !picks.length || viewState.loading || composerState.attachmentPending;
  find<HTMLButtonElement>('[data-action="choose-attachments"]').disabled = !view.task || consulting || Boolean(view.task.consultation) || viewState.loading || composerState.attachmentPending;
  draftAttachments();
  renderQueue();
  const open = Boolean(viewState.picker && view.task);
  find('[data-action="mention"]').setAttribute("aria-expanded", String(open));
  growComposer();
  if (!open) {
    mentions.inert = true;
    if (!mentions.hidden && !composerState.mentionClosing) animateMentions(false, pointer, false);
    return;
  }

  const fresh = mentions.hidden;
  const reopen = fresh || composerState.mentionClosing;
  mentions.hidden = false;
  mentions.inert = false;
  const fragment = request.value.slice(0, request.selectionStart).match(/@([^\s@]*)$/u)?.[1]?.toLowerCase() || "";
  const candidates = view.roles.filter(item => item.name.toLowerCase().includes(fragment));
  const html = candidates.map(role => '<button type="button" class="mention-option" data-action="add-role" data-value="' +
    escapeText(role.id) + '">' + avatar(role) + "<span><strong>" + escapeText(role.name) + "</strong><small>" +
    escapeText(roleBinding(role)) + "</small></span></button>").join("") || '<p class="task-group">没有匹配的职位</p>';
  if (mentionItems.dataset.html !== html) {
    const focused = document.activeElement;
    const activeId = focused instanceof HTMLButtonElement && mentionItems.contains(focused) ? focused.dataset.value : undefined;
    mentionItems.innerHTML = html;
    mentionItems.dataset.html = html;
    if (activeId) {
      const next = [...mentionItems.querySelectorAll("button")].find(button => button.dataset.value === activeId);
      (next || request).focus({ preventScroll: true });
    }
    trackMention(document.activeElement);
  }
  positionMentions();
  if (reopen) animateMentions(true, pointer, fresh);
}

export function addRole(id: string) {
  const role = view.roles.find(item => item.id === id);
  if (!role) return;
  const end = request.selectionStart;
  const before = request.value.slice(0, end);
  const fragment = before.match(/@([^\s@]*)$/u)?.[0];
  if (isConsultant(role) && before.trim() !== fragment) {
    if (fragment) request.setRangeText("", end - fragment.length, end, "end");
    request.setRangeText("@" + role.name + " ", 0, 0, "end");
  } else request.setRangeText("@" + role.name + " ", fragment ? end - fragment.length : end, end, "end");
  viewState.picker = false;
  request.focus();
  renderComposer();
}

request.addEventListener("input", () => {
  viewState.picker = /@([^\s@]*)$/u.test(request.value.slice(0, request.selectionStart));
  renderComposer();
});
request.addEventListener("keydown", event => {
  if (event.isComposing || event.keyCode === 229) return;
  if (event.key === "Escape" && viewState.picker) { viewState.picker = false; renderComposer(); return; }
  if (event.key === "ArrowDown" && viewState.picker) {
    mentions.querySelector("button")?.focus();
    event.preventDefault();
    return;
  }
  if (event.key !== "Enter" || event.shiftKey || event.altKey || event.ctrlKey) return;
  if (viewState.picker && !event.metaKey) {
    const first = mentions.querySelector("button");
    if (first) { first.click(); event.preventDefault(); return; }
  }
  const shortcutMatches = view.settings.sendOnEnter ? !event.metaKey : event.metaKey;
  if (!shortcutMatches) return;
  if (event.repeat) { event.preventDefault(); return; }
  event.preventDefault();
  find<HTMLFormElement>("#composer").requestSubmit();
});
mentions.addEventListener("keydown", event => {
  if (event.isComposing || event.keyCode === 229) { event.preventDefault(); return; }
  if (event.key === "Enter" && event.target instanceof HTMLButtonElement) {
    event.preventDefault();
    if (!event.repeat) event.target.click();
    return;
  }
  if (event.key === "Escape") {
    viewState.picker = false;
    request.focus();
    renderComposer();
    event.preventDefault();
    return;
  }
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
  const buttons = [...mentions.querySelectorAll("button")];
  const index = buttons.findIndex(button => button === document.activeElement);
  const next = index + (event.key === "ArrowDown" ? 1 : -1);
  if (next < 0) request.focus();
  else buttons[next]?.focus();
  event.preventDefault();
});
find<HTMLFormElement>("#composer").addEventListener("submit", async event => {
  event.preventDefault();
  if (!view.task || viewState.loading || composerState.attachmentPending || settingsOpen()) return;
  const target = { root: view.root, id: view.task.id };
  const selections = detectedRoles(request.value);
  if (!selections.length) { toast("输入 @ 并选择一个职位。"); return; }
  viewState.loading = true;
  const consulting = selections.some(isConsultant);
  const text = consulting ? request.value.trimStart().slice(selections[0].name.length + 1).trim() :
    request.value.replace(/@([^\s@，。；、:：]+)/gu, (match, name) =>
      selections.some(role => role.name === name) ? "" : match).trim();
  const payload = text || (consulting ? "" : "按照任务文件完成本棒。");
  const result = await call("dispatch", selections.map(role => role.id), payload, target);
  if (result) {
    const key = conversationKey(target.root, target.id);
    draftText.delete(key);
    if (conversationKey(view.root, view.task?.id) === key) { request.value = ""; viewState.picker = false; }
  }
  viewState.loading = false;
  renderComposer();
});

export function restoreDraft(prior: string | undefined, next: string) {
  if (prior) draftText.set(prior, request.value);
  request.value = draftText.get(next) ?? "";
  viewState.picker = false;
}

function renderQueue() {
  const queue = view.task?.queue ?? [];
  const box = find("#queued-jobs");
  const markup = queue.map((entry, index) => '<span class="queued-job">' + escapeText(entry.role.name) +
    '<button type="button" class="quiet icon-button" data-action="remove-queued" data-value="' + index +
    '" data-length="' + queue.length + '" data-role="' + escapeText(entry.role.id) +
    '" aria-label="移除待发的 ' + escapeText(entry.role.name) + '" title="移除这棒">' + iconMarkup("x") +
    "</button></span>").join("");
  if (box.dataset.markup !== markup) { box.innerHTML = markup; box.dataset.markup = markup; }
  box.hidden = !queue.length;
}

onUIAction(action => {
  if (action.name === "quote-artifact" && action.text) {
    request.value += (request.value ? "\n\n" : "") + action.text;
    viewState.picker = false;
    request.focus();
    request.setSelectionRange(request.value.length, request.value.length);
    renderComposer();
  }
  if (action.name === "prefill-role" && action.value) addRole(action.value);
  if (action.name === "remove-queued" && view.task && action.source) {
    void call("removeQueued", view.root, view.task.id, Number(action.value), Number(action.source.dataset.length),
      action.source.dataset.role).then(result => {
      if (!result) return;
      const next = find("#queued-jobs").querySelectorAll("button");
      (next[Math.min(Number(action.value), next.length - 1)] || request).focus({ preventScroll: true });
    });
  }
});

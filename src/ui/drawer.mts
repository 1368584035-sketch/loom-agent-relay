import type { ArtifactDocument } from "../types.js";
import { renderRelayMarkdown } from "../markdown.mjs";
import { diffLines, foldUnchanged, type DiffLine } from "../line-diff.mjs";
import { view, drawerState, onView, onUIAction, requestUI, conversationKey } from "./state.mjs";
import { call, find, expandEase, moveEase, reduceMotion, resizing } from "./shared.mjs";

const drawer = find(".artifact-drawer");
const title = find("#artifact-title");
const body = find("#artifact-body");
const changes = find("#artifact-changes");
const outline = find("#artifact-outline");
const notice = find("#artifact-notice");
const close = find<HTMLButtonElement>("#artifact-close");
const read = find<HTMLButtonElement>("#artifact-read");
const compare = find<HTMLButtonElement>("#artifact-diff");
const finder = find<HTMLButtonElement>("#artifact-finder");
const quoteButton = find<HTMLButtonElement>("#artifact-quote");

function clearQuote() {
  drawerState.quote = "";
  quoteButton.hidden = true;
}

function closeDrawer(restore = true) {
  drawerState.sequence++;
  clearQuote();
  drawer.hidden = true;
  drawerState.document = undefined;
  if (restore && drawerState.source?.isConnected) drawerState.source.focus({ preventScroll: true });
  drawerState.source = undefined;
}

function showMode(diff: boolean) {
  body.hidden = diff;
  changes.hidden = !diff;
  outline.hidden = diff || outline.childElementCount < 2;
  read.setAttribute("aria-pressed", String(!diff));
  compare.setAttribute("aria-pressed", String(diff));
  clearQuote();
}

function drawOutline(document: ArtifactDocument) {
  const headings = [...body.querySelectorAll<HTMLElement>(":scope > h1, :scope > h2, :scope > h3")];
  outline.replaceChildren(...document.outline.map((item, index) => {
    const heading = headings[index];
    const button = window.document.createElement("button");
    button.type = "button";
    button.className = "quiet outline-entry";
    button.dataset.level = String(item.level);
    button.textContent = heading?.textContent || item.text;
    button.addEventListener("click", () => {
      if (!heading) return;
      body.scrollTo({ top: body.scrollTop + heading.getBoundingClientRect().top - body.getBoundingClientRect().top - 8,
        behavior: reduceMotion() ? "instant" : "smooth" });
    });
    return button;
  }));
}

function lineNode(line: DiffLine) {
  const row = document.createElement("div");
  row.className = "diff-line " + line.type;
  const columns = [line.before ?? "", line.after ?? "", line.type === "added" ? "+" : line.type === "removed" ? "−" : " ", line.text];
  for (const value of columns) {
    const span = document.createElement("span");
    span.textContent = String(value);
    row.append(span);
  }
  return row;
}

function showDiff() {
  const entry = drawerState.document;
  if (!entry || entry.previous?.markdown === undefined) return;
  showMode(true);
  const data = diffLines(entry.previous.markdown, entry.markdown);
  changes.replaceChildren();
  if (!data) { changes.textContent = "文件较长，建议在外部工具对比。"; return; }
  for (const group of foldUnchanged(data)) {
    if (!group.folded) { changes.append(...group.lines.map(lineNode)); continue; }
    const detail = document.createElement("details");
    const summary = document.createElement("summary");
    summary.textContent = "展开 " + group.lines.length + " 行未改动内容";
    detail.append(summary, ...group.lines.map(lineNode));
    changes.append(detail);
  }
  changes.scrollTop = 0;
}

async function openDrawer(name: string, source?: HTMLElement) {
  if (!view.task) return;
  const identity = conversationKey(view.root, view.task.id);
  const sequence = ++drawerState.sequence;
  const taskId = view.task.id;
  const result = await call("readArtifact", taskId, name);
  if (!result?.ok || sequence !== drawerState.sequence || identity !== conversationKey(view.root, view.task?.id)) return;
  const entry = result.value as ArtifactDocument;
  drawerState.identity = identity;
  drawerState.document = entry;
  drawerState.source = (source?.isConnected ? source : undefined) || [...document.querySelectorAll<HTMLButtonElement>(".file-button")]
    .find(button => button.dataset.value === name && button.getClientRects().length);
  title.textContent = entry.name;
  find("#artifact-meta").textContent = entry.roleName + " · " + entry.characters.toLocaleString("zh-CN") + " 字";
  const messages: string[] = [];
  if (entry.changed) messages.push("文件已在外部修改 · 可在任务卡重新载入");
  if (entry.previous?.changed) messages.push("前版文件已在外部修改，正在比较磁盘上的内容。");
  if (!entry.previous) messages.push("暂无同职位的前版产物。");
  else if (entry.previous.markdown === undefined) messages.push("前版文件已移走或无法读取。");
  notice.hidden = !messages.length;
  notice.textContent = messages.join(" ");
  compare.disabled = entry.previous?.markdown === undefined;
  compare.title = compare.disabled ? messages.at(-1) || "" : "对比 " + entry.previous?.name;
  compare.setAttribute("aria-label", compare.disabled ? "版本对比" : compare.title);
  renderRelayMarkdown(entry.markdown, body, 0);
  drawOutline(entry);
  showMode(false);
  const opening = drawer.hidden;
  drawer.hidden = false;
  body.scrollTop = 0;
  close.focus({ preventScroll: true });
  if (opening && !resizing()) {
    if (reduceMotion()) find(".artifact-drawer-content").animate([{ opacity: .35 }, { opacity: 1 }],
      { duration: 150, easing: moveEase });
    else drawer.animate([{ transform: "translateX(100%)" }, { transform: "translateX(0)" }],
      { duration: 220, easing: expandEase });
  }
}

function revealQuote() {
  const selection = document.getSelection();
  const text = selection?.toString().trim() || "";
  if (drawer.hidden || body.hidden || !selection?.rangeCount || [...text].length < 2 ||
      !body.contains(selection.anchorNode) || !body.contains(selection.focusNode)) { clearQuote(); return; }
  drawerState.quote = text;
  const box = drawer.getBoundingClientRect();
  const reading = body.getBoundingClientRect();
  const range = selection.getRangeAt(0).getBoundingClientRect();
  if (range.bottom < reading.top || range.top > reading.bottom) { clearQuote(); return; }
  quoteButton.hidden = false;
  const clamp = (desired: number, min: number, max: number) => Math.max(min, Math.min(max, desired));
  const width = quoteButton.offsetWidth;
  const height = quoteButton.offsetHeight;
  const x = clamp(range.left - box.left, 8, box.width - width - 8);
  const y = clamp(range.top >= box.top + height + 8 ? range.top - box.top - height - 8 : range.bottom - box.top + 8,
    8, box.height - height - 8);
  quoteButton.style.transform = `translate(${Math.round(x / 4) * 4}px, ${Math.round(y / 4) * 4}px)`;
}

close.addEventListener("click", () => closeDrawer());
read.addEventListener("click", () => showMode(false));
compare.addEventListener("click", showDiff);
finder.addEventListener("click", () => {
  if (drawerState.document && view.task) void call("artifact", drawerState.document.name, view.task.id);
});
for (const name of ["selectionchange", "pointerup"]) document.addEventListener(name, revealQuote);
body.addEventListener("scroll", revealQuote, { passive: true });
window.addEventListener("resize", revealQuote);
quoteButton.addEventListener("pointerdown", event => event.preventDefault());
quoteButton.addEventListener("click", () => {
  const { document: entry, quote } = drawerState;
  if (!entry || !quote) return;
  const points = [...quote];
  requestUI({ name: "quote-artifact",
    text: "针对「" + entry.name + "」片段：“" + points.slice(0, 200).join("") + (points.length > 200 ? "…" : "") + "” → 请修改：" });
  document.getSelection()?.removeAllRanges();
  closeDrawer(false);
});
document.addEventListener("keydown", event => {
  if (event.key !== "Escape" || drawer.hidden || event.isComposing || document.querySelector("dialog[open]")) return;
  event.preventDefault();
  closeDrawer();
});
onView(next => {
  if (!drawer.hidden && drawerState.identity !== conversationKey(next.root, next.task?.id)) closeDrawer(false);
});
onUIAction(action => {
  if (action.name === "artifact" && action.value) void openDrawer(action.value, action.source);
  if (action.name === "close-artifact" && !drawer.hidden) closeDrawer(false);
});

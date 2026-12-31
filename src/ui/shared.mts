import type { Attachment, Role, Engine, Phase, Connection, TaskSummary } from "../types.js";
import { resolveRoleAvatar, roleAvatarCatalog, type RoleAvatarId } from "../avatars.mjs";
import { bridgeApi, view, update, navigation, toastState } from "./state.mjs";

export const labels: Record<Phase, string> = {
  ready: "待派活", running: "进行中", handoff: "待接力", approval: "待审批",
  decision: "待拍板", interrupted: "已中断", stopped: "已停止", done: "已完成",
  install: "未安装", login: "未登录", connection: "无法连接", model: "模型受限",
  limit: "已达上限", manual: "待交接", conflict: "文件冲突",
};
export const engineLabels: Record<Engine, string> = { agy: "Antigravity", codex: "Codex" };
export const connectionLabels: Record<Connection["state"], string> = {
  unchecked: "尚未检测", checking: "正在检测…", missing: "找不到程序",
  version: "程序可运行", live: "已读取实时模型", timeout: "检测超时",
  login: "请在官方应用登录", "invalid-version": "版本检测失败", protocol: "程序或协议未能响应",
};
export const formatNumber = (value: number) => value.toLocaleString("zh-CN");
export const remainingQuota = (used: number) => Number((100 - used).toFixed(2));
export const summaryPhase = (task: TaskSummary): Phase => task.phase === "done" && task.bucket === "attention" ? "handoff" : task.phase;
export function tickMeter(percent?: number, warning = false) {
  const position = percent === undefined ? undefined : 2 + 1.96 * Math.min(100, Math.max(0, percent));
  const ticks = Array.from({ length: 50 }, (_, i) => {
    const x = 2 + i * 4;
    return `<line x1="${x}" x2="${x}" y1="${i % 5 === 0 ? 3 : 6}" y2="12"/>`;
  }).join("");
  return '<svg class="meter-track" viewBox="0 0 200 16" preserveAspectRatio="none" aria-hidden="true">' +
    '<g class="instrument-ticks">' + ticks + "</g>" +
    (position === undefined ? "" : `<line x1="${position}" x2="${position}" y1="1" y2="15" class="meter-thumb${warning ? " low" : ""}"/>`) +
    "</svg>";
}
export const renderModel = (id?: string) => id ?
  [...view.models.agy, ...view.models.codex].find(model => model.id === id)?.name || id : "待确认";
const effortNames: Record<string, string> = {
  none: "关闭", minimal: "最低", low: "低", medium: "中", high: "高", xhigh: "超高", max: "最高", ultra: "极限",
};
export const renderEffort = (id: string) => Object.hasOwn(effortNames, id) ? effortNames[id] : id;
export const find = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
export const escapeText = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, letter =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[letter]!);
export const motionPreference = matchMedia("(prefers-reduced-motion: reduce)");
export const contrastPreference = matchMedia("(prefers-contrast: more)");
export const expandEase = "cubic-bezier(.32,.72,0,1)";
export const moveEase = "ease-in-out";
export function markResized() { navigation.resizedAt = performance.now(); }

export function reduceMotion() {
  return motionPreference.matches || document.documentElement.dataset.reduceMotion === "reduce";
}

export function resizing() {
  return performance.now() - navigation.resizedAt < 160;
}

export function animationTime(pointer: boolean, mouse: number, keyboard: number) {
  return resizing() ? 0 : reduceMotion() ? 150 : pointer ? mouse : keyboard;
}

export function moveSelection(marker: HTMLElement, target: HTMLElement, duration = 0) {
  const before = marker.getBoundingClientRect();
  for (const animation of marker.getAnimations()) animation.cancel();
  marker.style.width = target.offsetWidth + "px";
  marker.style.height = target.offsetHeight + "px";
  const x = target.offsetLeft;
  const y = target.offsetTop;
  marker.style.transform = `translate(${x}px, ${y}px)`;
  if (!duration || !before.width || reduceMotion() || resizing()) return;
  const after = marker.getBoundingClientRect();
  if (before.x === after.x && before.y === after.y) return;
  const scale = marker.offsetWidth && after.width ? after.width / marker.offsetWidth : 1;
  marker.animate([
    { transform: `translate(${x + (before.x - after.x) / scale}px, ${y + (before.y - after.y) / scale}px)` },
    { transform: marker.style.transform },
  ], { duration, easing: moveEase });
}

const toastNode = find("#toast");
let toastTimer: number | undefined;

function resumeToast() {
  toastState.deadline = performance.now() + toastState.remaining;
  toastTimer = window.setTimeout(() => { toastNode.dataset.visible = "false"; }, toastState.remaining);
}

export function toast(message: string) {
  toastNode.textContent = message;
  toastNode.dataset.visible = "true";
  window.clearTimeout(toastTimer);
  toastState.remaining = 3900;
  if (!toastNode.matches(":hover")) resumeToast();
}

toastNode.addEventListener("mouseenter", () => {
  if (toastNode.dataset.visible !== "true") return;
  window.clearTimeout(toastTimer);
  toastState.remaining = Math.max(0, toastState.deadline - performance.now());
});
toastNode.addEventListener("mouseleave", () => { if (toastNode.dataset.visible === "true") resumeToast(); });

export async function call(action: string, ...args: unknown[]) {
  try {
    const result = await bridgeApi.call(action, ...args);
    if (!result.ok) { toast(result.error); return; }
    update(result.view);
    return result;
  } catch {
    toast("无法完成操作，请重开应用后再试。");
  }
}

export function actionButton(action: string, label: string, type = "", value?: string) {
  return '<button type="button" class="' + type + '" data-action="' + action + '"' +
    (value === undefined ? "" : ' data-value="' + escapeText(value) + '"') + ">" + escapeText(label) + "</button>";
}

export function iconMarkup(name: string) {
  return '<svg class="icon" aria-hidden="true"><use href="#icon-' + name + '"></use></svg>';
}

export function avatarMarkup(id: RoleAvatarId, fallbackText: string) {
  const letter = escapeText(fallbackText);
  return '<span aria-hidden="true" class="avatar" data-avatar="' + id + '" data-fallback="' + letter + '">' +
    '<img class="avatar-img" src="avatars/' + id + '.png" alt="" width="40" height="40" decoding="async">' +
    '<span class="avatar-fallback">' + letter + '</span></span>';
}

export function avatar(role: Pick<Role, "id" | "name" | "avatar">) {
  const builtin = roleAvatarCatalog.find(item => item.id !== "custom" && item.id === role.id);
  return avatarMarkup(resolveRoleAvatar(role), builtin?.letter ?? Array.from(role.name ?? "")[0] ?? "·");
}

export function chip(phase: Phase) {
  return '<span class="phase-chip ' + phase + '">' + labels[phase] + "</span>";
}

export function visibleBrief() {
  return (view.brief || "").replace(/^# [^\n]+\n\s*/, "").trim();
}

export function roleBinding(role: Role, actual?: string, effort = role.effort) {
  return engineLabels[role.engine] + " · " + renderModel(actual || role.model) +
    (effort ? " · 思考 " + renderEffort(effort) : "") + " · " + (role.readOnly ? "只读" : "可处理临时文件");
}

export function attachmentLabel(item: Attachment) {
  return (item.image ? "图片" : "文件") + " · " + item.name;
}


export function settingsOpen() { return find<HTMLDialogElement>("#settings-dialog").open; }

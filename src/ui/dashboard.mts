import type { DashboardPulse, Engine } from "../types.js";
import { dashboardFilters, view, viewState } from "./state.mjs";
import { actionButton, chip, connectionLabels, escapeText, find, formatNumber, iconMarkup, labels, remainingQuota,
  summaryPhase, tickMeter } from "./shared.mjs";

function outputChart(pulses: DashboardPulse[]) {
  const max = Math.max(0, ...pulses.map(pulse => pulse.characters ?? 0));
  const ticks = Array.from({ length: 24 }, (_, index) => {
    const x = 8 + index * 15;
    return '<line x1="' + x + '" x2="' + x + '" y1="12" y2="76"/>';
  }).join("");
  const bars = pulses.map((pulse, index) => {
    const x = 8 + (index + 12 - pulses.length) * 30;
    const size = pulse.characters === null ? "字数未记录" : formatNumber(pulse.characters) + " 字";
    const caption = [pulse.taskTitle, pulse.roleName, labels[pulse.phase], size].join(" · ");
    if (pulse.characters === null)
      return '<circle class="pulse-missing" cx="' + x + '" cy="76" r="3"><title>' + escapeText(caption) + "</title></circle>";
    const height = max ? pulse.characters * 60 / max : 0;
    const active = pulse.phase === "running" || pulse.phase === "approval" || pulse.phase === "decision";
    return '<line class="pulse-bar' + (active ? " active" : "") + '" x1="' + x + '" x2="' + x +
      '" y1="' + (76 - height) + '" y2="76"><title>' + escapeText(caption) + "</title></line>";
  }).join("");
  const description = pulses.map(pulse => pulse.roleName + " " +
    (pulse.characters === null ? "字数未记录" : formatNumber(pulse.characters) + " 字")).join("，");
  return '<div class="pulse-chart"><div class="pulse-axis" aria-hidden="true"><span>' +
    (max ? formatNumber(max) : "") + '</span><span>0</span></div>' +
    '<svg class="pulse-svg" viewBox="0 0 360 88" preserveAspectRatio="none" role="img" aria-labelledby="pulse-title pulse-desc">' +
    '<title id="pulse-title">最近执行棒的输出字数，从早到晚</title><desc id="pulse-desc">' +
    escapeText(description || "暂无执行记录") + '</desc><g class="instrument-ticks">' + ticks +
    '<line x1="4" x2="356" y1="76" y2="76"/></g>' + bars + '</svg></div>';
}

function completionGauge(done: number, total: number, attention: number) {
  const ratio = total ? done / total : 0;
  const ticks = Array.from({ length: 25 }, (_, index) => {
    const angle = Math.PI * (1 - index / 24);
    const point = (radius: number) => [100 + radius * Math.cos(angle), 96 - radius * Math.sin(angle)];
    const [x1, y1] = point(index % 6 ? 80 : 76);
    const [x2, y2] = point(86);
    return '<line x1="' + x1 + '" y1="' + y1 + '" x2="' + x2 + '" y2="' + y2 + '"/>';
  }).join("");
  const arc = '<path d="M29 96a71 71 0 0 1 142 0" pathLength="100"';
  return '<div class="gauge-reading"><svg viewBox="0 0 200 104" aria-hidden="true"><g class="instrument-ticks">' +
    ticks + '</g>' + arc + ' class="gauge-track"/>' + (ratio > 0 ? arc +
      ' class="gauge-fill' + (attention ? " attention" : "") + '" stroke-dasharray="' + ratio * 100 + ' 100"/>' : "") +
    '</svg><div class="gauge-center"><strong class="metric-number' + (total ? "" : " metric-empty") + '">' +
    (total ? Math.round(ratio * 100) + "%" : "暂无任务") + '</strong><span class="caption">' +
    (total ? formatNumber(done) + " / " + formatNumber(total) + " 项已完成" : "创建对话后统计") + "</span></div></div>";
}

function engineMeter(engine: Engine, title: string) {
  const connection = view.connections[engine];
  const quotas = view.quotas[engine] ?? [];
  const reading = quotas.length ? quotas.map(quota => {
    const remaining = remainingQuota(quota.used);
    const reset = Number.isFinite(quota.reset) && quota.reset! > 0 ? new Date(quota.reset! * 1000) : undefined;
    const time = reset && Number.isFinite(reset.getTime()) ? '，刷新于 ' + reset.toLocaleString("zh-CN") : "";
    return '<div class="quota-reading" title="' + escapeText(quota.label + "额度" + time) + '"><span class="caption">' +
      escapeText(quota.label) + '剩余 <span class="number">' + remaining + "%</span></span>" +
      tickMeter(remaining, remaining <= 20) + "</div>";
  }).join("") : '<div class="quota-reading"><span class="caption">额度未回报</span>' + tickMeter() + "</div>";
  return '<div class="engine-meter"><div class="engine-heading"><strong>' + title + '</strong>' +
    '<span class="caption program-status" data-state="' + connection.state + '">' +
    connectionLabels[connection.state] + "</span></div>" + reading + "</div>";
}

export function renderDashboard() {
  const dashboard = view.dashboard;
  const project = view.projects.find(item => item.root === view.root);
  const filter = viewState.dashboardFilter;
  const run = view.task?.runs.at(-1);
  const running = run?.phase === "running" || run?.phase === "approval";
  const newAction = (label: string) => '<button type="button" data-action="new-task" class="primary pill-button"' +
    (running ? ' disabled title="当前一棒结束后可新建对话"' : "") + ">" + iconMarkup("plus") + label + "</button>";
  const counts = { all: dashboard.totalTasks, attention: dashboard.attentionTasks, active: dashboard.activeTasks, done: dashboard.doneTasks };
  const buttons = Object.entries(dashboardFilters).map(([id, label]) =>
    '<button type="button" data-action="dashboard-filter" data-value="' + id + '" aria-pressed="' +
    (id === filter) + '">' + label + ' <span class="number">' + formatNumber(counts[id as keyof typeof counts]) + "</span></button>").join("");
  const rows = dashboard.tasks.filter(task => filter === "all" || filter === task.bucket).map(task => {
    const disabled = running && task.id !== view.task?.id;
    return '<article class="workflow-row"><div class="workflow-task"><h3>' + escapeText(task.title) + "</h3>" +
      (task.detail ? '<p class="caption">' + escapeText(task.detail) + "</p>" : "") + '</div><div class="workflow-stats">' +
      chip(summaryPhase(task)) + '<span class="caption">' +
      escapeText(task.activeRole ? task.activeRole + " · " : "") + formatNumber(task.runCount) + " 棒 · " +
      formatNumber(task.artifactCount) + ' 份</span></div><button type="button" class="quiet pill-button workflow-open"' +
      ' data-action="task" data-root="' + escapeText(view.root) + '" data-value="' + escapeText(task.id) + '"' +
      ' aria-label="进入对话 ' + escapeText(task.title) + '"' +
      (disabled ? ' disabled title="请先完成或停止正在执行的一棒"' : "") +
      ">进入对话" + iconMarkup("arrow-right") + "</button></article>";
  }).join("");
  const unknown = dashboard.unknownArtifactCount;
  const html = '<div class="dashboard-content"><header class="dashboard-header"><div><h1>仪表盘</h1>' +
    '<p class="caption">' + escapeText(project?.name) + ' · 接力与交付总览</p></div><div class="header-actions">' +
    '<button type="button" class="quiet icon-button project-open" data-action="project" title="打开项目文件夹 (⌘O)" aria-label="打开项目文件夹">' +
    iconMarkup("folder") + "</button>" + newAction("新建对话") + '</div></header>' +
    '<div class="bento-grid"><section class="bento-card bento-runs" aria-labelledby="runs-heading">' +
    '<h2 id="runs-heading">总执行棒数</h2><div class="metric-line"><strong class="metric-number">' +
    formatNumber(dashboard.totalRuns) + '</strong><span class="metric-badge complete">' +
    formatNumber(dashboard.doneTasks) + " 项已完成</span>" + (dashboard.attentionTasks ?
      '<span class="metric-badge attention">' + formatNumber(dashboard.attentionTasks) + " 项待处理</span>" : "") +
    "</div>" + outputChart(dashboard.pulses) +
    '<p class="chart-caption caption"><span>' + (dashboard.pulses.length ? "最近 " + dashboard.pulses.length + " 棒输出 · 字" : "暂无执行记录") +
    '</span>' + (dashboard.pulses.some(p => ["running", "approval", "decision"].includes(p.phase)) ?
      '<span class="chart-legend">活跃 / 待确认</span>' : "") + '</p></section>' +
    '<section class="bento-card bento-gauge" aria-labelledby="gauge-heading"><h2 id="gauge-heading">接力任务完成率</h2>' +
    completionGauge(dashboard.doneTasks, dashboard.totalTasks, dashboard.attentionTasks) +
    '<div class="gauge-action">' + (dashboard.attentionTasks ?
      actionButton("jump-attention", "查看待处理", "signal-button pill-button") : newAction("发起新一轮")) + "</div></section>" +
    '<section class="bento-card bento-split" aria-labelledby="artifacts-heading"><h2 id="artifacts-heading">交接产物</h2>' +
    '<div class="artifact-metrics"><div><p class="caption">累计交付</p><div class="reading">' +
    '<strong class="metric-number">' + formatNumber(dashboard.totalArtifacts) +
    '</strong><span class="caption">份</span></div></div><div><p class="caption">已统计字数</p><div class="reading">' +
    '<strong class="metric-number">' + formatNumber(dashboard.knownArtifactCharacters) +
    '</strong><span class="caption">字</span></div></div></div>' +
    '<p class="caption">' + (unknown ? formatNumber(unknown) + " 份旧产物缺少可匹配的归档正文" : "按已提交的归档正文统计") +
    '</p></section><section class="bento-card bento-meters" aria-labelledby="meters-heading"><div class="meters-header">' +
    '<h2 id="meters-heading">引擎与额度</h2><button type="button" class="quiet dashboard-link" data-action="settings" data-value="connection">' +
    "连接检测" + iconMarkup("arrow-right") + "</button></div>" +
    engineMeter("agy", "Antigravity · Gemini") + engineMeter("codex", "Codex") + "</section></div>" +
    '<section class="dashboard-workflows" aria-labelledby="workflows-heading"><h2 id="workflows-heading" tabindex="-1">工作流与任务</h2>' +
    '<div class="workflow-filters" role="group" aria-label="筛选工作流任务">' + buttons + '</div><div class="workflow-list">' +
    (rows || '<p class="workflow-empty caption">' + (dashboard.totalTasks ? "此状态下暂无任务" : "项目中暂无接力任务") + "</p>") +
    "</div></section></div>";
  const page = find("#dashboard-view");
  if (page.dataset.html === html) return;
  const focused = document.activeElement instanceof HTMLButtonElement && page.contains(document.activeElement) ?
    document.activeElement.dataset : undefined;
  page.innerHTML = html;
  page.dataset.html = html;
  if (focused) [...page.querySelectorAll("button")].find(button =>
    button.dataset.action === focused.action && button.dataset.value === focused.value && button.dataset.root === focused.root
  )?.focus({ preventScroll: true });
}

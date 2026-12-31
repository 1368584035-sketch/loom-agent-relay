import { view, expandedProjects, viewState } from "./state.mjs";
import { find, escapeText, iconMarkup, labels, chip, actionButton, engineLabels, renderModel, renderEffort,
  formatNumber, remainingQuota, summaryPhase, tickMeter } from "./shared.mjs";

export function updateList() {
  const filter = find<HTMLInputElement>("#search").value.trim().toLowerCase();
  const list = find("#task-list");
  const project = view.projects.find(item => item.root === view.root);
  const name = find("#project-name");
  name.textContent = project?.name || "项目";
  name.title = project?.root || name.textContent;
  find("#project-subtitle").textContent = "共 " + formatNumber(view.tasks.length) + " 条对话";
  const dashboard = view.dashboard;
  find("#sidebar-total").textContent = formatNumber(dashboard.totalTasks);
  find("#sidebar-attention").textContent = formatNumber(dashboard.attentionTasks);
  find("#sidebar-done").textContent = formatNumber(dashboard.doneTasks);
  for (const button of document.querySelectorAll<HTMLButtonElement>(".sidebar-overview button"))
    button.setAttribute("aria-pressed", String(viewState.page === "dashboard" && button.dataset.value === viewState.dashboardFilter));
  const currentPhases = new Map(dashboard.tasks.map(task => [task.id, summaryPhase(task)]));
  const html = view.projects.map(project => {
    const root = escapeText(project.root);
    const name = escapeText(project.name);
    const titleMatches = project.name.toLowerCase().includes(filter);
    const tasks = project.tasks.filter(task => titleMatches || task.title.toLowerCase().includes(filter));
    if (filter && !titleMatches && !tasks.length) return "";
    const active = project.root === view.root;
    const open = Boolean(filter || (expandedProjects.get(project.root) ?? active));
    return '<section class="project-group"><div class="project-row">' +
      '<button class="quiet project-toggle" type="button" data-action="toggle-project" data-root="' + root + '"' +
      ' aria-expanded="' + open + '" aria-label="' + (open ? "收起 " : "展开 ") + name + '">' +
      iconMarkup("chevron-down") + '</button><button class="quiet project-name-button" type="button" data-action="project" data-root="' +
      root + '" title="' + root + '" aria-label="打开项目 ' + name + '"' +
      (active ? ' aria-current="true"' : "") + (project.available ? "" : " disabled") + '>' +
      iconMarkup("folder") + '<span>' + name + '</span><span class="count-badge">' +
      formatNumber(project.tasks.length) + "</span></button>" +
      (project.available ? '<button class="quiet project-add icon-button" type="button" data-action="new-task" data-root="' +
        root + '" aria-label="在 ' + name + ' 新建对话" title="在 ' + name + ' 新建对话">' + iconMarkup("plus") + "</button>" : "") +
      '<button class="quiet danger row-trash icon-button" type="button" data-action="delete-project" data-root="' + root +
      '" aria-label="删除项目 ' + name + '" title="' + (project.removable ? "删除项目 " + name : "示例项目可以删除其中的对话") + '"' +
      (project.removable ? "" : " disabled") + '>' + iconMarkup("trash") + "</button>" +
      '</div><div class="project-threads"' + (open ? "" : " hidden") + ">" + (tasks.length ? tasks.map(task => {
        const phase = active ? currentPhases.get(task.id) ?? task.phase : task.phase;
        const name = escapeText(task.title);
        const target = ' data-root="' + root + '" data-value="' + escapeText(task.id) + '"';
        return '<div class="task-row"><button class="task-item" type="button" data-action="task"' + target +
          (active && task.id === view.task?.id ? ' aria-current="page"' : "") + ' title="' + name + '">' +
          '<span class="task-symbol" aria-hidden="true">' + iconMarkup("file-text") + "</span>" +
          '<span><strong class="task-title">' + name + "</strong>" +
          (phase === "ready" ? "" : "<small>" + (labels[phase] || "状态待核对") + "</small>") + "</span></button>" +
          '<button class="quiet danger row-trash icon-button" type="button" data-action="task-trash"' + target +
          ' aria-label="删除对话 ' + name + '" title="删除对话 ' + name + '">' + iconMarkup("trash") + "</button></div>";
      }).join("") : '<p class="task-group">' + (project.available ? "还没有对话" : "项目文件夹暂不可用") + "</p>") + "</div></section>";
  }).join("") || '<p class="task-group">没有匹配的对话</p>';
  if (list.dataset.html === html) return;
  const active = document.activeElement as HTMLElement | null;
  const focus = active && list.contains(active) ? { ...active.dataset } : undefined;
  list.innerHTML = html;
  list.dataset.html = html;
  if (focus) [...list.querySelectorAll<HTMLButtonElement>("button")].find(button =>
    button.dataset.action === focus.action && button.dataset.root === focus.root && button.dataset.value === focus.value
  )?.focus({ preventScroll: true });
}

export function taskButton(id: string, root = view.root) {
  return [...find("#task-list").querySelectorAll<HTMLButtonElement>("[data-action=task]")]
    .find(button => button.dataset.value === id && button.dataset.root === root);
}

export function inspect() {
  const task = view.task;
  if (!task) { delete find("#inspector").dataset.html; find("#inspector").innerHTML = "<h2>任务详情</h2><p>选择任务后查看交接进度。</p>"; return; }
  const run = task.runs.at(-1);
  const phases = task.consultation ? [["claude", "独立咨询"]] :
    [["research", "调研"], ["lead", "方案初稿"], ["review", "核对"], ["final", "定稿"], ["build", "执行与验证"]];
  const quota = run && view.quotas[run.job.role.engine];
  const context = run?.context;
  const stages = view.stages;
  const stageNames = stages?.names ?? [];
  const completed = new Set(task.runs.filter(item => item.phase === "done").map(item => item.job.role.id));
  const stageCurrent = stageNames.indexOf(stages?.current ?? "");
  const steps = stageNames.length ? stageNames.map((_, index) => index < stageCurrent ? "complete" :
    index === stageCurrent ? "current" : "") : phases.map(([id]) => completed.has(id) ? "complete" :
    run?.job.role.id === id ? "current" : "");
  const progress = '<div class="stage-meter" aria-hidden="true">' +
    steps.map(state => '<span class="' + state + '"></span>').join("") + '</div>';
  const phaseList = stages?.names.length ? stages.names.map(name =>
    '<li><button type="button" class="quiet stage-choice" data-action="select-stage" data-value="' + escapeText(name) + '"' +
    (stages.current === name ? ' aria-current="step"' : "") + '><span class="step-dot" aria-hidden="true"></span><span>' +
    escapeText(name) + "</span></button></li>"
  ).join("") : phases.map(([, title], i) => {
    return '<li><span class="step-dot ' + steps[i] +
      '" aria-hidden="true"></span><span>' + title + '</span><span class="step-caption">' +
      (steps[i] === "complete" ? "已交付" : steps[i] === "current" ? "当前" : "待开始") + "</span></li>";
  }).join("");
  const html =
    '<h2>任务详情</h2><section class="inspector-card"><div class="stage-heading"><h3>当前阶段</h3>' +
    actionButton("edit-stages", "编辑阶段", "quiet") + "</div>" +
    (stages?.current ? '<p class="current-stage">' + escapeText(stages.current) + "</p>" : "") + chip(task.phase) +
    (task.runs.length && task.detail ? "<p>" + escapeText(task.detail) + "</p>" : "") +
    progress + '<ol class="steps">' + phaseList + "</ol><div class=\"inspector-next\"><h3>下一步</h3><p>" +
    escapeText(task.queue[0]?.role.name || (task.phase === "ready" ? "选择职位并派活" :
      task.phase === "done" ? "可查看产物或另派一棒" : "查看当前步骤")) +
    "</p>" + (task.notes.length ? "<p>用户决定 · " + escapeText(task.notes.at(-1)) + "</p>" : "") +
    '</div></section><section class="inspector-card"><h3>交接产物</h3>' +
    (task.artifacts.length ? task.artifacts.map(a => actionButton("artifact", a.name, "file-button", a.name)).join("") :
      "<p>尚无产物</p>") +
    '</section><section class="inspector-card"><h3>运行环境</h3><dl>' +
    '<div class="row"><dt>位置</dt><dd>本机 Mac</dd></div>' +
    '<div class="row"><dt>程序</dt><dd>' + escapeText(run ? engineLabels[run.job.role.engine] : "待选择") + "</dd></div>" +
    '<div class="row"><dt>模型</dt><dd>' + escapeText(renderModel(run?.actualModel)) + "</dd></div>" +
    (run?.effort ? '<div class="row"><dt>思考强度</dt><dd>' + escapeText(renderEffort(run.effort)) + "</dd></div>" : "") +
    '<div class="row"><dt>上下文</dt><dd>' + (context ? '<span class="number">' + formatNumber(context.used) +
      (context.size ? " / " + formatNumber(context.size) : "") + "</span> tokens" : "待回报") +
    (context?.size && context.size > 0 ? tickMeter(context.used * 100 / context.size) : "") + "</dd></div>" +
    '<div class="row"><dt>额度</dt><dd>' + (quota?.length ? quota.map(entry => {
      const remaining = remainingQuota(entry.used);
      return '<div class="inspector-quota">' + escapeText(entry.label) + "剩余 " + remaining + "%" +
        (entry.reset ? '<span class="caption"> · ' + new Date(entry.reset * 1000).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" }) + " 刷新</span>" : "") +
        tickMeter(remaining, remaining <= 20) + "</div>";
    }).join("") : "额度未回报") + "</dd></div></dl>" +
    '<p class="path">' + escapeText(view.root) + "</p>" + actionButton("folder", "打开任务文件夹", "quiet") +
    actionButton("task-trash", "将任务移到废纸篓…", "quiet danger") + "</section>" +
    (view.externalStatus && (task.phase === "conflict" || !view.demo) ?
      '<section class="inspector-card"><details><summary>项目状态文件</summary><p class="text">' + escapeText(view.externalStatus) +
      "</p></details></section>" : "");
  const inspector = find("#inspector");
  if (inspector.dataset.html !== html) {
    const focused = document.activeElement as HTMLButtonElement | null;
    const restore = focused && inspector.contains(focused)
      ? { action: focused.dataset.action, value: focused.dataset.value } : undefined;
    inspector.innerHTML = html;
    inspector.dataset.html = html;
    if (restore) [...inspector.querySelectorAll("button")].find(button =>
      button.dataset.action === restore.action && button.dataset.value === restore.value)?.focus({ preventScroll: true });
  }
}


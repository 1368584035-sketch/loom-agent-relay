import { isConsultant } from "../relay-policy.mjs";
import type { Run, Task, StepCategory } from "../types.js";
import { view, onFrame, viewState, conversationKey, transcriptState } from "./state.mjs";
import { renderRelayMarkdown, streamRelayMarkdown } from "../markdown.mjs";
import { find, avatar, chip, roleBinding, attachmentLabel, actionButton, escapeText, visibleBrief,
  renderModel, renderEffort, labels, settingsOpen } from "./shared.mjs";

const transcript = find("#transcript");
const scrollView = find("#history");

const stepLabels: Record<StepCategory, string> = {
  think: "思考", read: "读取", edit: "文件", exec: "命令", search: "检索", system: "系统",
};

function seconds(ms: number) { return (ms / 1000).toFixed(1) + "s"; }

function renderTimeline(run: Run) {
  const steps = view.timelines?.[run.id]?.steps;
  const active = run.phase === "running" || run.phase === "approval";
  const summary = steps?.length ? steps.at(-1)!.text : run.activity.at(-1);
  if (!summary) return "";
  const count = steps?.length || run.activity.length;
  const elapsed = steps?.length ? " · " + seconds(steps.at(-1)!.ms) : "";
  return '<details class="activity" data-run="' + escapeText(run.id) + '" data-phase="' + (active ? "active" : "complete") +
    '"' + (active ? " open" : "") + '><summary>' + escapeText(summary) + elapsed + " · " + count + " 步</summary><ul>" +
    (steps?.length ? steps.map(step => '<li><span class="step-kind">' + escapeText(stepLabels[step.category]) +
      "</span><span>" + escapeText(step.text) + '</span><span class="number">' + seconds(step.ms) + "</span></li>").join("") :
      run.activity.map(item => "<li>" + escapeText(item) + "</li>").join("")) + "</ul></details>";
}

function evidence(run: Run) {
  const timeline = view.timelines?.[run.id];
  if (run.phase !== "done" || !run.artifact || !timeline?.artifact) return "";
  const status = timeline.check ? timeline.check.passed ? "交接检查通过" : "交接检查未通过" : "无检查记录";
  return '<p class="evidence-bar"><span>' + escapeText(timeline.artifact.name) + "</span><span>" +
    timeline.artifact.characters.toLocaleString("zh-CN") + " 字</span><span>" + status + "</span>" +
    (timeline.totalMs === undefined ? "" : "<span>总耗时 " + seconds(timeline.totalMs) + "</span>") + "</p>";
}

function runAvatarRole(run: Run) {
  const saved = view.roles.find(role => role.id === run.job.role.id);
  return saved ? { id: saved.id, name: run.job.role.name, avatar: saved.avatar } : run.job.role;
}

function renderRun(run: Run) {
  const role = run.job.role;
  const activity = renderTimeline(run);
  return '<article class="run" data-run-key="' + escapeText(run.id) + '">' + avatar(runAvatarRole(run)) + '<div><header class="run-head"><h2>' + escapeText(role.name) +
    "</h2>" + chip(run.phase) + (run.job.stage ? '<span class="caption">' + escapeText(run.job.stage) + "</span>" : "") + (run.reviewRound ? '<span class="caption">第 ' + run.reviewRound + " 轮</span>" : "") +
    '</header><div class="run-model">' + escapeText(roleBinding(role, run.actualModel, run.effort || role.effort)) +
    (run.actualModel || run.job.manual ? "" : " · 待确认") + "</div>" +
    '<p class="user-request text">' + escapeText(run.job.text) + "</p>" +
    (run.job.attachments?.length ? '<div class="run-attachments">' + run.job.attachments.map(item =>
      actionButton("reveal-attachment", attachmentLabel(item), "quiet attachment-name", item.id)).join("") + "</div>" : "") +  activity +
    '<div class="output markdown" tabindex="-1"' + (run.output ? "" : " hidden") + "></div>" +
    (run.artifact && run.phase === "done" ? actionButton("artifact", run.artifact, "file-button", run.artifact) : "") +
    evidence(run) + "</div></article>";
}

function taskCard(task: Task) {
  const run = task.runs.at(-1);
  const note = '<p class="text">' + escapeText(task.detail) + "</p>";
  const contextWarning = run && view.timelines?.[run.id]?.nearContextLimit ?
    '<p class="handoff-warning">需留意 · 交接材料超过 120,000 字，继续前可检查材料范围。</p>' : "";
  if (task.phase === "decision" && task.decision) {
    const decision = task.decision;
    return '<section class="card warning" aria-label="需要拍板"><h2>' + escapeText(decision.title) + "</h2><p>" +
      escapeText(decision.detail) + "</p><p>建议 · " + escapeText(decision.recommend) + "</p>" +
      (decision.options?.length ? '<div class="decision-options" aria-label="拍板选项">' +
        decision.options.map((option, index) => '<button type="button" data-action="decision-option" data-value="' + index +
          '" class="decision-option"><strong>' + escapeText(option.title) + '</strong><span>' +
          escapeText(option.detail) + "</span></button>").join("") + "</div>" : "") +
      '<textarea id="decision-note" placeholder="补充你的决定" aria-label="补充你的决定"></textarea>' +
      '<div class="card-actions">' + actionButton("decision-continue", "按意见修订", "primary") +
      (decision.kind === "scope" && task.queue.length ? actionButton("decision-accept", "保留稿件并准备交接") : "") +
      actionButton("decision-stop", "结束接力", "danger") + "</div></section>";
  }
  if (task.phase === "approval" && view.approval) {
    const approval = view.approval;
    const attention = approval.risk !== "routine";
    return '<section class="card warning" aria-label="工具审批"><div class="approval-heading"><h2>工具审批 · ' +
      escapeText(approval.title) + '</h2><span class="risk-label' + (attention ? " attention" : "") + '">' +
      (attention ? "需留意" : "常规") + '</span></div><dl class="approval-fields">' +
      '<div><dt>操作类型</dt><dd>' + escapeText(approval.kindLabel ?? "权限请求") + '</dd></div>' +
      '<div><dt>目标</dt><dd>' + escapeText(approval.target ?? approval.detail) + '</dd></div>' +
      '<div><dt>作用范围</dt><dd>' + escapeText(approval.scope ?? "需要核对操作范围") + '</dd></div></dl>' +
      '<div class="card-actions">' + actionButton("reject", "拒绝", "", approval.key) +
      (approval.allow ? actionButton("allow", "允许一次", "primary", approval.key) :
        actionButton("official", "打开官方应用", "", run?.job.role.engine)) +
      actionButton("stop", "停止这一步", "quiet") + "</div></section>";
  }
  if (task.phase === "running") return contextWarning + '<div class="card-actions">' + actionButton("stop", "停止这一步") + "</div>";
  if (task.phase === "handoff" || (task.phase === "done" && task.queue.length)) {
    return '<section class="card"><h2>待接力 · ' + escapeText(task.queue[0]?.role.name || "") + "</h2>" + note + contextWarning +
      '<div class="card-actions">' + actionButton("next", "交给下一棒", "primary") + "</div></section>";
  }
  if (task.phase === "conflict") return '<section class="card warning"><h2>文件冲突</h2>' + note +
    '<div class="card-actions">' + actionButton("reload", "重新载入", "primary") + actionButton("folder", "打开任务文件夹") + "</div></section>";
  if (["install", "login", "model", "connection", "limit", "stopped", "interrupted"].includes(task.phase)) {
    const saved = run && view.roles.find(role => role.id === run.job.role.id);
    const bound = saved && (!isConsultant(saved) || task.consultation) ? saved : undefined;
    const newBinding = run && bound && (run.job.role.model !== bound.model || run.job.role.engine !== bound.engine);
    const newEffort = run && bound && run.job.role.effort !== bound.effort;
    const retry = newBinding ? actionButton("retry-model", "用 " + renderModel(bound.model) + " 继续", "primary", bound.id) :
      newEffort ? actionButton("retry-model", bound.effort ? "用" + renderEffort(bound.effort) + "思考强度继续" : "用默认思考强度继续",
        "primary", bound.id) : actionButton("retry", "继续这一步", "primary");
    return '<section class="card"><h2>' + labels[task.phase] + "</h2>" + note + contextWarning +
      (run?.sent ? '<label class="input-row"><input type="checkbox" id="checked-run">我已检查上次操作和产物</label>' : "") +
      '<div class="card-actions">' + retry +
      actionButton("change", "改派职位") + actionButton("folder", "查看任务文件") +
      (["install", "model", "connection", "login"].includes(task.phase) ? actionButton("settings", "去设置", "", "connection") : "") +
      (task.phase === "login" ? actionButton("official", "打开官方应用", "", run?.job.role.engine) : "") + "</div></section>";
  }
  return "";
}

function template(html: string) {
  const holder = document.createElement("template");
  holder.innerHTML = html;
  return holder.content;
}

function reconcileRun(article: HTMLElement, html: string) {
  if (article.dataset.markup === html) return;
  const next = template(html).firstElementChild as HTMLElement;
  const currentAvatar = article.firstElementChild as HTMLElement;
  const nextAvatar = next.firstElementChild as HTMLElement;
  if (currentAvatar.dataset.avatar !== nextAvatar.dataset.avatar || currentAvatar.dataset.fallback !== nextAvatar.dataset.fallback)
    currentAvatar.replaceWith(nextAvatar);
  const content = article.lastElementChild!;
  const nextContent = next.lastElementChild!;
  const byClass = (element: Element) => {
    if (element.matches("details.activity")) return "activity";
    return element.className;
  };
  const existing = new Map([...content.children].map(element => [byClass(element), element]));
  let cursor = content.firstElementChild;
  for (const element of [...nextContent.children]) {
    const previous = existing.get(byClass(element));
    let keep = !!previous && previous.isEqualNode(element);
    if (previous instanceof HTMLElement && previous.matches(".output")) {
      previous.hidden = (element as HTMLElement).hidden;
      keep = true;
    }
    if (previous instanceof HTMLDetailsElement && element instanceof HTMLDetailsElement) {
      const phase = element.dataset.phase;
      if (previous.dataset.phase !== phase) previous.open = element.open;
      if (phase) previous.dataset.phase = phase;
      if (previous.innerHTML !== element.innerHTML) {
        previous.querySelector("summary")!.textContent = element.querySelector("summary")!.textContent;
        previous.querySelector("ul")!.replaceWith(element.querySelector("ul")!);
      }
      keep = true;
    }
    const node = keep ? previous! : element;
    if (!keep && previous === cursor && previous) {
      const following = previous.nextElementSibling;
      previous.replaceWith(node);
      cursor = following;
    } else {
      if (node !== cursor) content.insertBefore(node, cursor);
      cursor = node.nextElementSibling;
      if (!keep) previous?.remove();
    }
    existing.delete(byClass(element));
  }
  for (const stale of existing.values()) stale.remove();
  article.dataset.markup = html;
}

function updateRuns(runs: Run[], only?: Set<string>) {
  const host = transcript.querySelector<HTMLElement>("[data-runs]")!;
  const existing = new Map([...host.querySelectorAll<HTMLElement>("article[data-run-key]")].map(node => [node.dataset.runKey, node]));
  for (const run of runs) {
    const present = existing.get(run.id);
    existing.delete(run.id);
    if (only && !only.has(run.id)) continue;
    const html = renderRun(run);
    const article = present || template(html).firstElementChild as HTMLElement;
    if (present) reconcileRun(article, html);
    else {
      article.dataset.markup = html;
      host.append(article);
    }
    const output = article.querySelector<HTMLElement>(".output")!;
    if (run.output) streamRelayMarkdown(run.output, output);
  }
  if (!only) for (const stale of existing.values()) stale.remove();
}

function preserveScroll(changedTask: boolean, renderContent: () => void) {
  const scroll = scrollView.scrollTop;
  const nearEnd = scrollView.scrollHeight - scroll - scrollView.clientHeight < 85;
  const active = document.activeElement;
  const selection = document.getSelection();
  const reading = (active && transcript.contains(active)) ||
    (selection?.type === "Range" && selection.anchorNode && transcript.contains(selection.anchorNode));
  renderContent();
  scrollView.scrollTop = changedTask ? 0 : nearEnd && !reading && !settingsOpen() ? scrollView.scrollHeight : scroll;
}

function updateCard(task: Task, changedTask: boolean) {
  const host = transcript.querySelector<HTMLElement>("[data-task-card]")!;
  const html = taskCard(task);
  if (host.dataset.markup === html) return;
  const input = host.querySelector<HTMLTextAreaElement>("#decision-note");
  const checked = host.querySelector<HTMLInputElement>("#checked-run")?.checked;
  const active = document.activeElement as HTMLElement | null;
  const hadFocus = active && host.contains(active);
  const start = input?.selectionStart;
  const end = input?.selectionEnd;
  host.replaceChildren(template(html));
  host.dataset.markup = html;
  if (changedTask) return;
  const nextInput = host.querySelector<HTMLTextAreaElement>("#decision-note");
  if (input && nextInput) nextInput.value = input.value;
  const nextCheck = host.querySelector<HTMLInputElement>("#checked-run");
  if (nextCheck) nextCheck.checked = !!checked;
  if (hadFocus) {
    const control = active.id ? document.getElementById(active.id) :
      [...host.querySelectorAll<HTMLButtonElement>("button[data-action]")].find(button =>
        button.dataset.action === active.dataset.action && button.dataset.value === active.dataset.value);
    (control || scrollView).focus({ preventScroll: true });
    if (control === nextInput && start !== undefined && end !== undefined) nextInput?.setSelectionRange(start, end);
  }
}

export function updateTranscript() {
  const task = view.task;
  const identity = conversationKey(view.root, task?.id);
  const changedTask = identity !== transcriptState.identity;
  transcriptState.identity = identity;
  preserveScroll(changedTask, () => {
    if (changedTask) {
      const html = !task ? '<h1>选择一个任务</h1><p class="output">打开含任务的项目文件夹，或新建任务。</p>' +
        actionButton("new-task", "新建任务", "primary") : '<header class="task-heading"><h1 class="task-page-title">' +
        escapeText(task.title) + '</h1></header><div data-task-brief></div><div data-runs></div><div data-task-card></div>';
      transcript.replaceChildren(template(html));
    }
    if (!task) return;
    const brief = transcript.querySelector<HTMLElement>("[data-task-brief]")!;
    if (!task.runs.length) {
      if (!brief.firstElementChild) brief.append(template(
        '<section class="brief" aria-label="原始任务"><div id="brief-document" class="markdown" tabindex="-1"></div>' +
        '</section><div class="initial-actions">' + (task.consultation ? "" : actionButton("plan", "填入 Gemini → Codex 接力", "primary")) +
        actionButton("folder", "打开任务文件夹") + "</div>",
      ));
      renderRelayMarkdown(visibleBrief(), brief.querySelector<HTMLElement>("#brief-document")!);
    } else if (brief.firstElementChild) brief.replaceChildren();
    updateRuns(task.runs);
    updateCard(task, changedTask);
  });
}

onFrame(runs => {
  if (viewState.page !== "tasks" || !view?.task || !transcript.querySelector("[data-runs]")) return;
  preserveScroll(false, () => updateRuns(view.task!.runs, runs));
});

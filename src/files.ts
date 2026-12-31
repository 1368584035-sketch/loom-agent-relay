import fs from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { phaseLabels, type Artifact, type ConversationStages, type DashboardPulse, type DashboardSummary,
  type Phase, type Run, type Task, type TaskEntry, type TaskSummary } from "./types";

const json = (value: unknown) => JSON.stringify(value, null, 2) + "\n";
export const hash = (text: string) => createHash("sha256").update(text).digest("hex");
const absent = "missing";

export function readText(file: string, maxBytes = 1024 * 1024): string | undefined {
  let meta: fs.Stats;
  try { meta = fs.lstatSync(file); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
  if (!meta.isFile() || meta.size > maxBytes) throw new Error("只能打开大小合适的本地普通文件。");
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try { return fs.readFileSync(fd, "utf8"); }
  finally { fs.closeSync(fd); }
}

export function writeAtomic(file: string, text: string, exclusive = false) {
  const temporary = path.join(path.dirname(file), ".write-" + randomUUID());
  try {
    fs.writeFileSync(temporary, text, { flag: "wx", mode: 0o600 });
    if (exclusive) fs.linkSync(temporary, file);
    else fs.renameSync(temporary, file);
  } finally {
    fs.rmSync(temporary, { force: true });
  }
}

export function readJson<T>(file: string): T | undefined {
  const text = readText(file, 8 * 1024 * 1024);
  return text === undefined ? undefined : JSON.parse(text) as T;
}

export function writeJson(file: string, value: unknown) {
  writeAtomic(file, json(value));
}

export function createProjectFolder(destination: string, open: (root: string) => void) {
  const root = path.join(fs.realpathSync(path.dirname(destination)), path.basename(destination));
  try {
    fs.mkdirSync(root, { mode: 0o700 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST")
      throw new Error("这个位置已有同名文件或文件夹。请换个名称，或用「打开项目」导入已有文件夹。");
    throw error;
  }
  try {
    open(root);
  } catch (error) {
    // Remove only empty directories created for this request. Preserve anything added in Finder.
    for (const directory of [path.join(root, "tasks"), root]) {
      try { fs.rmdirSync(directory); } catch { /* Leave non-empty or unavailable directories in place. */ }
    }
    throw error;
  }
}

function ordinaryDir(directory: string, create = false): string {
  if (create) fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  if (!fs.lstatSync(directory).isDirectory()) throw new Error("请选择普通目录。");
  return directory;
}

const identifier = /^[\p{L}\p{N}_-]{1,88}$/u;
const artifactName = /^\d{2,3}[a-z]?-[\p{L}\p{N}_-]+\.md$/u;
const currentHash = (content: string | undefined) => content === undefined ? absent : hash(content);

export function nextArtifact(run: Run, index: number) {
  const labels: Record<string, string> = {
    lead: run.job.manual ? "claude-交接" : "初稿", research: "调研", ideas: "独立方案",
    review: "核对", final: "定稿", build: "执行", claude: "咨询",
  };
  return String(index).padStart(2, "0") + "-" + (labels[run.job.role.id] || "交接") + ".md";
}

export function renderStatus(task: Task) {
  const run = task.runs.at(-1);
  return [
    "# " + task.title, "",
    "- **当前阶段** " + phaseLabels[task.phase],
    "- **当前职位** " + (run?.job.role.name || "待选择") + (run?.actualModel ? " · " + run.actualModel : ""),
    "- **说明** " + task.detail.replaceAll("\n", " "),
    "- **下一步** " + (task.queue[0]?.role.name || (task.phase === "done" ? "已交付" : "见当前阶段")),
    "- **核对轮次** " + task.reviewRounds,
    ...task.notes.map(note => "- **用户决定** " + note.replaceAll("\n", " ")),
    "- **产物**", ...task.artifacts.map(item => "  - [" + item.name + "](" + item.name + ")"), "",
    ...(task.handoff?.length ? ["## Handoff / 当前交接摘要", "", ...task.handoff, ""] : []),
  ].join("\n");
}

type MeasuredRun = { time: number; pulse: DashboardPulse };
type TaskProjection = {
  entry: TaskEntry;
  relay?: { summary: TaskSummary; pulses: MeasuredRun[]; known: number; unknown: number };
};

function taskEntry(task: Task): TaskEntry {
  return { id: task.id, title: task.title, phase: task.phase };
}

export function inactivePhase(phase: Phase): Phase {
  return phase === "running" || phase === "approval" ? "interrupted" : phase;
}

function sortTasks(first: TaskEntry, second: TaskEntry) {
  return first.title.localeCompare(second.title, "zh-CN") || first.id.localeCompare(second.id);
}

function characters(text: string) {
  let count = 0;
  for (const _ of text) count++;
  return count;
}

function projectTask(task: Task, active = false): TaskProjection {
  const entry = taskEntry(task);
  if (!active) entry.phase = inactivePhase(entry.phase);
  if (task.consultation) return { entry };
  const phase = entry.phase;
  const bucket = phase === "running" ? "active" : phase === "ready" ? "ready" :
    phase === "done" && !task.queue?.length ? "done" : "attention";
  const runs = new Map<string, { run: Run; body: string | undefined }>();
  const pulses: MeasuredRun[] = [];
  for (const run of task.runs) {
    if (!run || typeof run !== "object") continue;
    const body = typeof run.output === "string" ? run.output.trim() : undefined;
    runs.set(run.id, { run, body });
    const time = Date.parse(run.started);
    if (!Number.isFinite(time)) continue;
    const pulsePhase = active ? run.phase : inactivePhase(run.phase);
    pulses.push({ time, pulse: {
      taskId: task.id, taskTitle: task.title, roleName: run.job?.role?.name || "职位未记录",
      started: run.started, phase: pulsePhase, characters: body === undefined ? null : characters(body),
    } });
  }
  pulses.sort((first, second) => first.time - second.time);
  let known = 0;
  let unknown = 0;
  const artifacts = Array.isArray(task.artifacts) ? task.artifacts.filter(Boolean) : [];
  for (const artifact of artifacts) {
    const record = runs.get(artifact.run);
    if (record?.body && record.run.phase === "done" && record.run.artifact === artifact.name &&
      record.run.job?.role?.id === artifact.role && hash(record.body + "\n") === artifact.hash) {
      known += characters(record.body);
      runs.delete(artifact.run);
    }
    else unknown++;
  }
  return { entry, relay: { known, unknown, pulses: pulses.slice(-12), summary: {
    ...entry, bucket, runCount: task.runs.filter(Boolean).length, artifactCount: artifacts.length,
    reviewRounds: task.reviewRounds ?? 0, activeRole: task.runs.at(-1)?.job?.role?.name,
    detail: phase !== task.phase ? "上次执行中断，打开对话可检查恢复。" :
      phase === "done" && bucket === "attention" ? "还有待发队列，打开对话可继续。" : task.detail,
  } } };
}

export function dashboardSnapshot(cached: TaskProjection[], liveTask?: Task, active = false) {
  const rows = liveTask ? [...cached.filter(item => item.entry.id !== liveTask.id), projectTask(liveTask, active)] : cached.slice();
  rows.sort((first, second) => sortTasks(first.entry, second.entry));
  const dashboard: DashboardSummary = {
    totalTasks: 0, doneTasks: 0, attentionTasks: 0, activeTasks: 0, totalRuns: 0,
    totalArtifacts: 0, knownArtifactCharacters: 0, unknownArtifactCount: 0, pulses: [], tasks: [],
  };
  const pulses: MeasuredRun[] = [];
  for (const { relay } of rows) {
    if (!relay) continue;
    const { summary, known, unknown } = relay;
    dashboard.tasks.push(summary);
    if (summary.bucket === "done") dashboard.doneTasks++;
    if (summary.bucket === "attention") dashboard.attentionTasks++;
    if (summary.bucket === "active") dashboard.activeTasks++;
    dashboard.totalRuns += summary.runCount;
    dashboard.totalArtifacts += summary.artifactCount;
    dashboard.knownArtifactCharacters += known;
    dashboard.unknownArtifactCount += unknown;
    pulses.push(...relay.pulses);
  }
  dashboard.totalTasks = dashboard.tasks.length;
  pulses.sort((first, second) => first.time - second.time);
  dashboard.pulses = pulses.slice(-12).map(item => item.pulse);
  return { tasks: rows.map(row => row.entry), dashboard };
}

export class TaskFiles {
  readonly tasks: string;
  constructor(readonly root: string, create = true) {
    this.tasks = ordinaryDir(path.join(root, "tasks"), create);
  }

  private scan<T>(project: (task: Task) => T, skipId?: string): T[] {
    return fs.readdirSync(this.tasks, { withFileTypes: true })
      .filter(entry => entry.name !== skipId && entry.isDirectory() && identifier.test(entry.name) &&
        fs.existsSync(path.join(this.tasks, entry.name, "00-brief.md")))
      .flatMap(entry => {
        try {
          const task = this.read(entry.name);
          return typeof task.title === "string" ? [project(task)] : [];
        } catch {
          return [];
        }
      });
  }

  list() {
    return this.scan(taskEntry).sort(sortTasks);
  }

  summarize(currentId?: string) {
    return this.scan(task => projectTask(task), currentId);
  }

  directory(id: string) {
    if (!identifier.test(id)) throw new Error("任务名称无效。");
    return ordinaryDir(path.join(this.tasks, id));
  }

  private journal(id: string, create = false) {
    const directory = path.join(this.directory(id), ".client");
    if (!create && !fs.existsSync(directory)) return;
    return path.join(ordinaryDir(directory, create), "state.json");
  }

  stages(id: string): ConversationStages {
    const directory = path.join(this.directory(id), ".client");
    if (!fs.existsSync(directory)) return { names: [] };
    return readJson<ConversationStages>(path.join(ordinaryDir(directory), "stages.json")) ?? { names: [] };
  }

  saveStages(id: string, stages: ConversationStages) {
    const directory = ordinaryDir(path.join(this.directory(id), ".client"), true);
    writeJson(path.join(directory, "stages.json"), stages);
  }

  brief(id: string) {
    return readText(path.join(this.directory(id), "00-brief.md")) || "";
  }

  status(id: string) {
    return readText(path.join(this.directory(id), "status.md"));
  }

  create(id: string, title: string, text: string, consultation = false) {
    if (!identifier.test(id)) throw new Error("任务名称无效。");
    const directory = path.join(this.tasks, id);
    fs.mkdirSync(directory, { mode: 0o700 });
    writeAtomic(path.join(directory, "00-brief.md"), "# " + title + "\n\n" + text.trim() + "\n", true);
    const task = this.read(id);
    if (consultation) task.consultation = true;
    this.save(task);
    return task;
  }

  read(id: string): Task {
    const file = this.journal(id);
    const data = file && readJson<Task>(file);
    if (data) {
      if (data.version !== 1 || data.id !== id || !Array.isArray(data.runs)) throw new Error("任务状态无法读取。");
      return data;
    }
    const brief = this.brief(id);
    const status = this.status(id);
    const declared = [...(status || "").matchAll(/\[[^\]]+\]\(([^)]+)\)/g)]
      .map(match => match[1]).filter(name => artifactName.test(name) && name !== "00-brief.md");
    const artifacts = [...new Set(declared)].flatMap(name => {
      try {
        const text = readText(this.artifactPath(id, name));
        return text?.trim() ? [{ name, hash: hash(text), run: "existing", role: "existing" }] : [];
      } catch { return []; }
    });
    return {
      version: 1, id, title: brief.match(/^#\s+(.+)$/m)?.[1] || id, phase: "ready",
      detail: "在输入框输入 @ 选择职位", artifacts, runs: [], queue: [], reviewRounds: 0, notes: [],
      statusHash: currentHash(status),
    };
  }

  verifyStatus(task: Task) {
    const disk = currentHash(this.status(task.id));
    if (disk === task.statusHash || task.statusHash === undefined) return;
    if (disk === task.statusBefore && hash(renderStatus(task)) === task.statusHash) {
      writeAtomic(path.join(this.directory(task.id), "status.md"), renderStatus(task));
      return;
    }
    throw new Error("status.md 已在应用外编辑。请先重新载入。");
  }

  reloadStatus(task: Task) {
    task.statusHash = currentHash(this.status(task.id));
    task.statusBefore = undefined;
  }

  refreshArtifacts(task: Task) {
    const refreshed = task.artifacts.map(item => {
      const text = readText(this.artifactPath(task.id, item.name));
      if (!text?.trim()) throw new Error(item.name + " 已移走或为空，请检查文件后再载入。");
      return { ...item, hash: hash(text) };
    });
    task.artifacts = refreshed;
  }

  saveJournal(task: Task) {
    writeJson(this.journal(task.id, true)!, task);
  }

  save(task: Task) {
    this.verifyStatusForWrite(task);
    const status = renderStatus(task);
    task.statusBefore = currentHash(this.status(task.id));
    task.statusHash = hash(status);
    this.saveJournal(task);
    writeAtomic(path.join(this.directory(task.id), "status.md"), status);
  }

  private verifyStatusForWrite(task: Task) {
    const disk = currentHash(this.status(task.id));
    if (task.statusHash !== undefined && disk !== task.statusHash) {
      throw new Error("status.md 已在应用外编辑。请先重新载入。");
    }
  }

  artifactPath(id: string, name: string) {
    if (!artifactName.test(name)) throw new Error("产物名称无效。");
    return path.join(this.directory(id), name);
  }

  inspectArtifact(id: string, item: Artifact) {
    const markdown = readText(this.artifactPath(id, item.name));
    return markdown === undefined ? undefined : { markdown, changed: hash(markdown) !== item.hash };
  }

  readArtifact(id: string, item: Artifact) {
    const result = this.inspectArtifact(id, item);
    if (!result || result.changed) {
      throw new Error(item.name + " 已被移动或修改。请重新载入或检查文件。");
    }
    return result.markdown;
  }

  openArtifact(id: string, item: Artifact) {
    this.readArtifact(id, item);
    return this.artifactPath(id, item.name);
  }

  reserve(task: Task, run: Run) {
    for (let index = task.artifacts.length + 1; index < 999; index++) {
      const name = nextArtifact(run, index);
      if (!fs.existsSync(this.artifactPath(task.id, name))) return name;
    }
    throw new Error("此任务没有可用的产物编号。");
  }

  commitArtifact(task: Task) {
    const pending = task.pending;
    if (!pending) return;
    const target = this.artifactPath(task.id, pending.artifact.name);
    const current = readText(target);
    if (current === undefined) writeAtomic(target, pending.markdown, true);
    this.readArtifact(task.id, pending.artifact);
    if (!task.artifacts.some(item => item.name === pending.artifact.name)) task.artifacts.push(pending.artifact);
  }
}

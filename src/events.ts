import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Phase, RunTimeline, TimelineStep } from "./types";

export type Evidence = {
  "run.started": { phase: Phase; role: string };
  "model.confirmed": { model: string };
  "run.step": TimelineStep;
  "tool.requested": { kind: string; risk: string };
  "tool.resolved": { allowed: boolean };
  "check.reported": { check: string; passed: boolean; characters: number; nearContextLimit?: boolean; reason?: string };
  "artifact.committed": { name: string; characters: number };
  "decision.requested": { kind: string };
  "decision.recorded": { choice: string; phase: Phase };
  "run.finished": { phase: Phase };
  "run.failed": { phase: Phase };
  "run.stopped": { phase: Phase };
};

export type RelayEvent = { [K in keyof Evidence]: {
  v: 1; seq: number; ts: string; taskId: string; runId?: string; type: K; data: Evidence[K];
} }[keyof Evidence];

const maxBytes = 2 * 1024 * 1024;
const activeName = "events.jsonl";
const archiveName = "events.1.jsonl";

function readLog(file: string): string {
  try {
    const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    try {
      const stat = fs.fstatSync(fd);
      if (!stat.isFile() || stat.size > maxBytes + 8192) throw new Error("诊断记录无法读取。");
      return fs.readFileSync(fd, "utf8");
    } finally { fs.closeSync(fd); }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "";
    throw error;
  }
}

function parseLog(text: string, taskId: string): RelayEvent[] {
  return text.split("\n").flatMap(line => {
    try {
      const item = JSON.parse(line);
      return item?.v === 1 && item.taskId === taskId && Number.isSafeInteger(item.seq) &&
        typeof item.type === "string" && typeof item.ts === "string" && item.data ? [item as RelayEvent] : [];
    } catch { return []; }
  });
}

function diagnosticString(value: string) {
  return value.replace(/\bBearer\s+[^\s"'，；]+/gi, "Bearer [已隐藏]")
    .replace(/\bsk-[a-z0-9_-]+/gi, "[已隐藏]")
    .replace(/\b(?:api[_-]?key|password|token|secret)\s*[:=]\s*[^\s"'，；]+/gi, "[已隐藏]");
}

type RedactionRoots = [string, string][];

function redactionRoots(): RedactionRoots {
  const real = (directory: string) => { try { return fs.realpathSync(directory); } catch { return directory; } };
  const roots: RedactionRoots = [[os.tmpdir(), "$TMPDIR"], [real(os.tmpdir()), "$TMPDIR"],
    [os.homedir(), "~"], [real(os.homedir()), "~"]];
  return roots.map(([directory, replacement]): [string, string] => [directory.replace(/\/+$/, ""), replacement])
    .filter(([directory]) => directory).sort(([a], [b]) => b.length - a.length);
}

function sanitize(value: unknown, roots: RedactionRoots = []): unknown {
  if (typeof value === "string") {
    let result = diagnosticString(value);
    for (const [directory, replacement] of roots) result = result.replaceAll(directory, () => replacement);
    return result;
  }
  if (Array.isArray(value)) return value.map(item => sanitize(item, roots));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) =>
    [key, sanitize(item, roots)]));
  return value;
}

export class EventLog {
  private state?: { activeSize: number; lastSeq: number; needsLineBreak: boolean; archive: RelayEvent[]; active: RelayEvent[] };

  constructor(private readonly taskDir: string, private readonly taskId: string) {}

  private get directory() { return path.join(this.taskDir, ".client"); }

  private load() {
    if (!this.state) {
      if (fs.existsSync(this.directory) && !fs.lstatSync(this.directory).isDirectory())
        throw new Error("诊断记录目录无效。");
      const activeText = readLog(path.join(this.directory, activeName));
      const archive = parseLog(readLog(path.join(this.directory, archiveName)), this.taskId);
      const active = parseLog(activeText, this.taskId);
      this.state = {
        activeSize: Buffer.byteLength(activeText), archive, active,
        lastSeq: [...archive, ...active].reduce((max, entry) => Math.max(max, entry.seq), 0),
        needsLineBreak: !!activeText && !activeText.endsWith("\n"),
      };
    }
    return this.state;
  }

  read(): RelayEvent[] {
    const { archive, active } = this.load();
    return [...archive, ...active];
  }

  append<K extends keyof Evidence>(type: K, data: Evidence[K], runId?: string): RelayEvent {
    const state = this.load();
    fs.mkdirSync(this.directory, { recursive: true, mode: 0o700 });
    if (!fs.lstatSync(this.directory).isDirectory()) throw new Error("诊断记录目录无效。");
    const file = path.join(this.directory, activeName);
    const event = { v: 1, seq: state.lastSeq + 1, ts: new Date().toISOString(),
      taskId: this.taskId, runId, type, data: sanitize(data) } as RelayEvent;
    const line = JSON.stringify(event) + "\n";
    if (state.activeSize && state.activeSize + Buffer.byteLength(line) + Number(state.needsLineBreak) > maxBytes) {
      fs.renameSync(file, path.join(this.directory, archiveName));
      state.archive = state.active;
      state.active = [];
      state.activeSize = 0;
      state.needsLineBreak = false;
    }
    const addition = (state.needsLineBreak ? "\n" : "") + line;
    try {
      const fd = fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_APPEND |
        fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK, 0o600);
      try {
        if (!fs.fstatSync(fd).isFile()) throw new Error("诊断记录文件无效。");
        fs.fchmodSync(fd, 0o600);
        fs.appendFileSync(fd, addition);
      } finally { fs.closeSync(fd); }
    } catch (error) {
      this.state = undefined;
      throw error;
    }
    state.activeSize += Buffer.byteLength(addition);
    state.active.push(event);
    state.lastSeq = event.seq;
    state.needsLineBreak = false;
    return event;
  }
}

export function exportEventText(events: RelayEvent[]) {
  const roots = redactionRoots();
  return events.map(event => JSON.stringify(sanitize(event, roots)) + "\n").join("");
}

export function deriveRunTimeline(events: RelayEvent[], runId: string): RunTimeline {
  const timeline: RunTimeline = { steps: [] };
  let started: number | undefined;
  for (const event of events) {
    if (event.runId !== runId) continue;
    if (event.type === "run.started") started = Date.parse(event.ts);
    if (event.type === "run.step") timeline.steps.push(event.data);
    if (event.type === "check.reported") {
      if (event.data.check === "artifact") timeline.check = event.data;
      if (event.data.nearContextLimit) timeline.nearContextLimit = true;
    }
    if (event.type === "artifact.committed") timeline.artifact = event.data;
    if (started !== undefined && /^run\.(finished|failed|stopped)$/.test(event.type))
      timeline.totalMs = Math.max(0, Date.parse(event.ts) - started);
  }
  return timeline;
}

export function derivePhase(events: RelayEvent[], fallback: Phase): Phase {
  return events.reduce((phase, event) => {
    switch (event.type) {
      case "run.started":
      case "run.finished":
      case "run.failed":
      case "run.stopped":
      case "decision.recorded": return event.data.phase;
      case "tool.requested": return "approval";
      case "tool.resolved": return "running";
      case "decision.requested": return "decision";
      default: return phase;
    }
  }, fallback);
}

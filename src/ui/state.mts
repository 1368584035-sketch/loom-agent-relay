import type { View, StreamPacket, Run, ArtifactDocument, PanelName, PanelPreference } from "../types.js";
import type { StreamCache } from "../markdown.mjs";
export type RelayReply = { ok: true; value?: unknown; view: View } | { ok: false; error: string };
type Relay = { call: (name: string, ...args: unknown[]) => Promise<RelayReply>;
  on: (name: string, listener: (value: unknown) => void) => void };
export const bridgeApi = (globalThis.window as (Window & { relay?: Relay }) | undefined)?.relay!;

export let view: View;
export const pageNames = { dashboard: "仪表盘", tasks: "对话", roles: "职位" } as const;
export type PageName = keyof typeof pageNames;
export const dashboardFilters = { all: "全部", attention: "待处理", active: "进行中", done: "已完成" } as const;
export type TaskFilter = keyof typeof dashboardFilters;
export type RoleFilter = "all" | "agy" | "codex";
export const viewState = {
  page: "tasks" as PageName, picker: false, loading: false,
  dashboardFilter: "all" as TaskFilter, roleFilter: "all" as RoleFilter,
};
export type PanelDrag = {
  name: PanelName;
  pointerId: number;
  startX: number;
  startWidth: number;
  otherWidth: number;
  maximum: number;
  width: number;
  collapse: boolean;
};
export const panelsState = {
  drag: undefined as PanelDrag | undefined,
  frame: undefined as number | undefined,
  motion: undefined as { widths: Record<PanelName, number>; animations: Animation[] } | undefined,
  pending: {} as Partial<Record<PanelName, { preference: PanelPreference; token: symbol }>>,
  pendingPriority: undefined as { name: PanelName; token: symbol } | undefined,
};
export const draftText = new Map<string, string>();
export const expandedProjects = new Map<string, boolean>();
export const composerState = { attachmentPending: false, mentionClosing: false };
export const conversationKey = (root: string, id?: string) => JSON.stringify([root, id]);
export const navigation = {
  openDialog: "", requestSequence: 0,
  pendingTask: undefined as { id: string; root: string; push?: View } | undefined,
  titleNames: new WeakMap<HTMLElement, number>(),
  resizedAt: -Infinity,
  pageExit: null as HTMLElement | null,
  latestModelRefresh: new WeakMap<HTMLFormElement, symbol>(),
  formEfforts: new WeakMap<HTMLFormElement, Map<string, string>>(),
};

const viewListeners = new Set<(next: View, previous?: View) => void>();
export function onView(listener: (next: View, previous?: View) => void) { viewListeners.add(listener); }
export function update(next: View) {
  if (view && next.revision <= view.revision) return;
  const previous = view;
  view = next;
  streamState.dirty.clear();
  for (const [key, packets] of streamState.waiting) {
    const run = packets[0]?.taskId === next.task?.id && next.task?.runs.find(entry => entry.id === packets[0].runId);
    if (!run || (run.phase !== "running" && run.phase !== "approval")) {
      streamState.waiting.delete(key);
      continue;
    }
    const remaining: StreamPacket[] = [];
    for (const packet of packets.toSorted((left, right) => left.seq - right.seq))
      if (!mergePacket(run, packet)) remaining.push(packet);
    if (remaining.length) streamState.waiting.set(key, remaining);
    else streamState.waiting.delete(key);
  }
  for (const listener of viewListeners) listener(next, previous);
}

type UIAction = { name: string; value?: string; root?: string; source?: HTMLButtonElement; text?: string };
const actionListeners = new Set<(action: UIAction) => void>();
export function onUIAction(listener: (action: UIAction) => void) { actionListeners.add(listener); }
export function requestUI(action: UIAction) {
  for (const listener of actionListeners) listener(action);
}

const frameListeners = new Set<(runIds: Set<string>) => void>();
export function onFrame(listener: (runIds: Set<string>) => void) { frameListeners.add(listener); }
export function showFrame(runIds: Set<string>) {
  for (const listener of frameListeners) listener(runIds);
}

export const streamState = {
  waiting: new Map<string, StreamPacket[]>(),
  dirty: new Set<string>(),
};

function mergePacket(run: Run, packet: StreamPacket) {
  const last = run.streamSeq ?? 0;
  if (packet.seq <= last) return true;
  if (packet.seq !== last + 1) return false;
  run.streamSeq = packet.seq;
  if (packet.kind === "delta") run.output = (run.output ?? "") + packet.chunk;
  else {
    const timelines = view.timelines ??= {};
    const timeline = timelines[run.id] ??= { steps: [] };
    timeline.steps.push(packet.step);
  }
  streamState.dirty.add(run.id);
  return true;
}

export function receiveStream(packet: StreamPacket) {
  if (view?.task && view.task.id !== packet.taskId) return;
  const run = view?.task?.runs.find(entry => entry.id === packet.runId);
  if (run && run.phase !== "running" && run.phase !== "approval") return;
  const key = conversationKey(packet.taskId, packet.runId);
  if (run && !streamState.waiting.has(key) && mergePacket(run, packet)) return;
  if (streamState.waiting.has(key)) {
    const packets = streamState.waiting.get(key)!;
    if (packets.length < 512) packets.push(packet);
  } else if (streamState.waiting.size < 8) streamState.waiting.set(key, [packet]);
}

export const transcriptState = { identity: "" };

export const toastState = { deadline: 0, remaining: 0 };
export const markdownCache = new WeakMap<HTMLElement, StreamCache>();

export const drawerState = {
  sequence: 0,
  identity: "",
  source: undefined as HTMLElement | undefined,
  document: undefined as ArtifactDocument | undefined,
  quote: "",
};

export type PaletteEntry = { group: string; label: string; description?: string; action: UIAction };
export const paletteState = {
  entries: [] as PaletteEntry[],
  index: 0,
  source: null as HTMLElement | null,
};

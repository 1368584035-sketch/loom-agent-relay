import type { RoleAvatarId } from "./avatars.mjs";

export type Engine = "agy" | "codex";
export type ModelChoice = { id: string; name: string; efforts?: string[] };
export const modelIdPattern = /^[A-Za-z0-9_.:-]{1,100}$/;

export type Role = {
  id: string;
  name: string;
  duty: string;
  voice: string;
  forbidden: string;
  engine: Engine;
  model: string;
  effort?: string;
  readOnly: boolean;
  avatar?: RoleAvatarId;
};

export type Phase = "ready" | "running" | "handoff" | "approval" | "decision" | "interrupted" |
  "stopped" | "done" | "install" | "login" | "connection" | "model" | "limit" | "manual" | "conflict";

export const phaseLabels: Record<Phase, string> = {
  ready: "待派活", running: "进行中", handoff: "待接力", approval: "待审批",
  decision: "待拍板", interrupted: "已中断", stopped: "已停止", done: "已完成",
  install: "未安装", login: "未登录", connection: "无法连接", model: "模型受限",
  limit: "已达上限", manual: "待交接", conflict: "文件冲突",
};

export const engines = { agy: "Antigravity", codex: "Codex" };
export const builtInModels: Record<Engine, ModelChoice[]> = {
  agy: [
    { id: "gemini-4-neon", name: "Gemini 4 Neon" },
    { id: "gemini-4-carbon", name: "Gemini 4 Carbon" },
    { id: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen" },
    { id: "claude-opus-5-5", name: "Claude Opus 5.5" },
    { id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5" },
  ],
  codex: [{ id: "gpt-6.2-sol", name: "GPT‑6.2 Sol" }],
};

export const defaultRoles: Role[] = [
  { id: "lead", name: "项目经理", duty: "接过调研，独立交付涵盖后端、数据、前端与 UI 的完整方案。",
    voice: "先给结论，再讲选项和取舍。", forbidden: "不替用户拍板，不对外发消息。",
    engine: "agy", model: "gemini-4-neon", readOnly: false },
  { id: "research", name: "调研员", duty: "根据手头材料核实事实并交一份调研报告。",
    voice: "简洁陈述事实，在结论旁说明依据。", forbidden: "不改项目文件，无依据时不写已核实。",
    engine: "agy", model: "gemini-4-neon", readOnly: true },
  { id: "ideas", name: "点子王", duty: "根据原始需求独立提出一份方案。",
    voice: "用白话描述一个清晰的可试方案。", forbidden: "不读主控草稿，不改项目文件。",
    engine: "agy", model: "gemini-4-neon", readOnly: true },
  { id: "review", name: "核查员", duty: "核对材料中的实质缺口，给出能否继续的结论。",
    voice: "先讲结论，逐条给依据。", forbidden: "不改被核对的材料，建议不作为硬伤。",
    engine: "codex", model: "gpt-6.2-sol", readOnly: true },
  { id: "final", name: "定稿员", duty: "吸收核对意见，修正工程问题并交付定稿及验收条件。",
    voice: "明确最终范围和实施顺序。", forbidden: "不替用户拍板，不对外发消息。",
    engine: "agy", model: "gemini-4-neon", readOnly: true },
  { id: "build", name: "后端大师", duty: "在本棒授权范围内执行并回报结果。",
    voice: "先给可验证结果，再给实施细节。", forbidden: "不越出任务范围，不提交推送。",
    engine: "codex", model: "gpt-6.2-sol", readOnly: false },
  { id: "claude", name: "Claude", duty: "按用户点名处理视觉规范、核心界面精修或疑难咨询。",
    voice: "根据所给摘要或片段给出可核对的建议。", forbidden: "不扫描项目，不读长报错堆栈，不参与日常流程。",
    engine: "agy", model: "claude-opus-5-5", readOnly: true },
];

export function bindRelayRole(role: Role): Role {
  const standard = defaultRoles.find(item => item.id === role.id);
  if (!standard) return role;
  const compatible = role.engine === standard.engine &&
    ((role.engine === "codex" ? !/^(?:gemini|claude)(?:[-_.:]|$)/i.test(role.model) : role.model.toLowerCase().startsWith(standard.id === "claude" ? "claude-" : "gemini-")));
  const binding = compatible ? role : { ...role, engine: standard.engine, model: standard.model, effort: undefined };
  return role.id === "claude" ? { ...binding, readOnly: true } : binding;
}

export type Attachment = { id: string; name: string; size: number; sha256: string; image?: string };
export type ConversationStages = { names: string[]; current?: string };
export type ProjectEntry = { root: string; taskId: string };
export type TaskEntry = { id: string; title: string; phase: Phase };
export type TaskSummary = TaskEntry & {
  runCount: number;
  artifactCount: number;
  reviewRounds: number;
  activeRole?: string;
  detail: string;
  bucket: "ready" | "attention" | "active" | "done";
};
export type DashboardPulse = {
  taskId: string;
  taskTitle: string;
  roleName: string;
  phase: Phase;
  started: string;
  characters: number | null;
};
export type DashboardSummary = {
  totalTasks: number;
  doneTasks: number;
  attentionTasks: number;
  activeTasks: number;
  totalRuns: number;
  totalArtifacts: number;
  knownArtifactCharacters: number;
  unknownArtifactCount: number;
  pulses: DashboardPulse[];
  tasks: TaskSummary[];
};
export type Job = { role: Role; text: string; manual?: boolean; consultation?: boolean; attachments?: Attachment[]; stage?: string };
export type Artifact = { name: string; hash: string; run: string; role: string };
export type DecisionOption = { title: string; detail: string };
export type Decision = { title: string; detail: string; recommend: string; kind: "review" | "scope"; options?: DecisionOption[] };
export type ApprovalDisplay = {
  kindLabel: "读取" | "写入" | "运行命令" | "权限请求";
  target: string;
  scope: string;
  risk: "routine" | "attention";
};
export type Approval = { key: string; title: string; detail: string; allow: boolean } & Partial<ApprovalDisplay>;
export type Quota = { label: string; used: number; reset?: number };

export type Run = {
  id: string;
  job: Job;
  phase: Phase;
  attempt: number;
  started: string;
  actualModel?: string;
  session?: string;
  workspaceId?: string;
  turn?: string;
  sent?: boolean;
  detail?: string;
  output?: string;
  activity: string[];
  artifact?: string;
  approvalPending?: boolean;
  reviewRound?: number;
  context?: { used: number; size?: number };
  effort?: string;
  streamSeq?: number;
};

export type Task = {
  version: 1;
  id: string;
  title: string;
  phase: Phase;
  detail: string;
  runs: Run[];
  artifacts: Artifact[];
  queue: Job[];
  reviewRounds: number;
  decision?: Decision;
  statusHash?: string;
  statusBefore?: string;
  pending?: { artifact: Artifact; markdown: string; verdict?: "pass" | "block"; decision?: Decision };
  notes: string[];
  handoff?: string[];
  consultation?: boolean;
};

export type Settings = {
  theme: "system" | "light" | "dark";
  density: "standard" | "compact";
  fontSize: "small" | "standard" | "large";
  reduceMotion: "system" | "reduce";
  sendOnEnter: boolean;
  openOnLaunch: "last" | "demo";
  notifications: boolean;
};

export type PanelName = "sidebar" | "inspector";
export type PanelPreference = { visible: boolean; width?: number };
export type PanelLayout = Record<PanelName, PanelPreference> & { priority: PanelName };

export type Connection = {
  path?: string;
  custom: boolean;
  available: boolean;
  version?: string;
  state: "unchecked" | "checking" | "missing" | "version" | "live" | "timeout" | "login" | "invalid-version" | "protocol";
  modelSource: "built-in" | "live";
  updatedAt?: number;
};

export type Preferences = Partial<Settings> & {
  panels?: PanelLayout;
  lastProject?: ProjectEntry;
  projects?: ProjectEntry[];
  root: string;
  taskId: string;
  roles: Role[];
  binaries: Partial<Record<Engine, string>>;
  shareCodexHistory?: boolean;
};

export type View = {
  revision: number;
  settings: Settings;
  panels: PanelLayout;
  settingsWarning?: string;
  version: string;
  reducedTransparency: boolean;
  connections: Record<Engine, Connection>;
  root: string;
  demo: boolean;
  simulated: boolean;
  tasks: TaskEntry[];
  dashboard: DashboardSummary;
  projects: Array<{ root: string; name: string; available: boolean; removable: boolean; canTrash: boolean; tasks: TaskEntry[] }>;
  stages?: ConversationStages;
  attachments?: Attachment[];
  task?: Task;
  brief?: string;
  externalStatus?: string;
  timelines?: Record<string, RunTimeline>;
  roles: Role[];
  models: Record<Engine, ModelChoice[]>;
  approval?: Approval;
  tools: Record<Engine, string | undefined>;
  quotas: Partial<Record<Engine, Quota[]>>;
  shareCodexHistory: boolean;
};

export type StepCategory = "think" | "read" | "edit" | "exec" | "search" | "system";
export type TimelineStep = { category: StepCategory; text: string; ms: number };
export type RunTimeline = {
  steps: TimelineStep[];
  check?: { passed: boolean; characters: number; reason?: string };
  artifact?: { name: string; characters: number };
  nearContextLimit?: boolean;
  totalMs?: number;
};
export type StreamPacket = { taskId: string; runId: string; seq: number } &
  ({ kind: "delta"; chunk: string } | { kind: "step"; step: TimelineStep });

export type ArtifactDocument = {
  name: string;
  markdown: string;
  changed: boolean;
  roleName: string;
  characters: number;
  outline: { level: number; text: string }[];
  previous?: { name: string; markdown?: string; changed?: boolean };
};

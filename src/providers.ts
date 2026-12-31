import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createInterface } from "node:readline";
import { modelIdPattern, type Approval, type ApprovalDisplay, type Engine, type ModelChoice, type Phase, type Quota, type Run, type TimelineStep } from "./types";
import { writeJson } from "./files";

// The installed providers negotiate their own schemas. Only mapped fields reach the renderer.
type Rpc = { id?: number | string; method?: string; params?: any; result?: any; error?: any };
type Pending = { resolve: (value: any) => void; reject: (reason: Error) => void; timeout: NodeJS.Timeout };
export type Hooks = {
  delta: (text: string) => void;
  activity: (text: string, timing?: Pick<TimelineStep, "category" | "ms">) => void;
  tracked: (patch: Partial<Run>) => void;
  quota: (data: Quota[]) => void;
  approve: (approval: Omit<Approval, "key">) => Promise<boolean>;
};
export type Work = {
  executable: string;
  workspace: string;
  configDirectory: string;
  project: string;
  run: Run;
  prompt: string;
  images?: Array<{ path: string; mime: string }>;
  hooks: Hooks;
  signal: AbortSignal;
  shareCodexHistory?: boolean;
};

export class ProviderFailure extends Error {
  constructor(readonly phase: Phase, message: string) { super(message); }
}

export function classify(error: unknown) {
  if (error instanceof ProviderFailure) return error;
  const message = error instanceof Error ? error.message : String(error);
  if (/auth_required|not logged|unauthoriz|\b401\b|sign.in required|login required/i.test(message))
    return new ProviderFailure("login", "请在官方应用登录后，再继续这一棒。");
  if (/usage limit|rate.?limit|quota exhausted|resource_exhausted|\b429\b/i.test(message))
    return new ProviderFailure("limit", "当前额度已用完。等额度刷新后重试，或改派其他职位。");
  if (/model.*(not found|unavailable|not supported)|unknown model/i.test(message))
    return new ProviderFailure("model", "账号或此版本无法使用当前模型。打开职位工牌检查绑定。");
  if (/abort|cancel|interrupt|disconnected|exited/i.test(message))
    return new ProviderFailure("interrupted", "连接中断。请核对示例文件，再决定是否重试这一棒。");
  return new ProviderFailure("connection", "程序没有完成请求。检查程序连接和网络后重试。");
}

class Wire {
  private readonly child: ChildProcessWithoutNullStreams;
  private id = 0;
  private readonly pending = new Map<number, Pending>();
  private failure?: Error;
  private readonly lines;
  private closed = false;
  private detachAbort: () => void;
  onEvent: (message: Rpc) => void = () => {};
  onRequest: (message: Rpc) => Promise<unknown> = async () => { throw new Error("此操作请在官方应用处理。"); };
  onFailure: (error: Error) => void = () => {};

  constructor(command: string, args: string[], cwd: string, private readonly acp: boolean, signal: AbortSignal) {
    const env = Object.fromEntries(["HOME", "TMPDIR", "LANG", "USER", "LOGNAME"].flatMap(key =>
      process.env[key] === undefined ? [] : [[key, process.env[key]]]));
    env.PATH = [path.dirname(command), "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"].join(":");
    this.child = spawn(command, args, { cwd, env, stdio: "pipe", detached: process.platform !== "win32" });
    this.child.stderr.resume();
    this.child.stdin.on("error", error => this.fail(error));
    this.child.on("error", error => this.fail(error));
    this.child.on("close", () => this.fail(new Error("provider exited")));
    this.lines = createInterface({ input: this.child.stdout, crlfDelay: Infinity });
    this.lines.on("line", line => {
      if (line.length > 8 * 1024 * 1024) { this.fail(new Error("provider response too large")); return; }
      try { this.receive(JSON.parse(line) as Rpc); }
      catch (error) { if (error instanceof Error && !(error instanceof SyntaxError)) this.fail(error); }
    });
    const abort = () => this.close();
    this.detachAbort = () => signal.removeEventListener("abort", abort);
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) this.close();
  }

  private receive(message: Rpc) {
    if (message.method && message.id !== undefined) {
      this.onRequest(message).then(
        result => this.respond({ id: message.id, result }),
        () => this.respond({ id: message.id, error: { code: -32601, message: "Action unavailable in this client" } }),
      );
    } else if (message.method) {
      this.onEvent(message);
    } else if (typeof message.id === "number") {
      const pending = this.pending.get(message.id);
      if (!pending) return;
      this.pending.delete(message.id);
      clearTimeout(pending.timeout);
      if (message.error) pending.reject(new Error(
        String(message.error.code ?? "") + " " + String(message.error.message ?? ""),
      ));
      else pending.resolve(message.result);
    }
  }

  private respond(message: Rpc) {
    if (!this.failure && !this.child.stdin.destroyed) this.child.stdin.write(
      JSON.stringify(this.acp ? { jsonrpc: "2.0", ...message } : message) + "\n",
    );
  }

  notify(method: string, params?: object) { this.respond({ method, params }); }

  call(method: string, params: object, timeoutMs = 22_000): Promise<any> {
    if (this.failure) return Promise.reject(this.failure);
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error("Timeout at " + method));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timeout });
      this.respond({ id, method, params });
    });
  }

  private fail(error: Error) {
    if (this.failure) return;
    this.failure = error;
    for (const item of this.pending.values()) {
      clearTimeout(item.timeout);
      item.reject(error);
    }
    this.pending.clear();
    this.onFailure(error);
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.detachAbort();
    this.fail(new Error("provider disconnected"));
    this.lines.close();
    this.child.stdin.end();
    const pid = this.child.pid;
    if (!pid) return;
    if (process.platform === "win32") { this.child.kill(); return; }
    const terminateGroup = (signal: NodeJS.Signals) => {
      try { return process.kill(-pid, signal); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ESRCH")
          console.warn("无法结束运行程序进程组", (error as NodeJS.ErrnoException).code);
        return false;
      }
    };
    if (terminateGroup("SIGTERM")) setTimeout(() => terminateGroup("SIGKILL"), 800).unref();
  }
}

function inWorkspace(directory: string, filename: string) {
  const parts: string[] = [];
  let existing = path.resolve(directory, filename);
  try {
    while (!fs.existsSync(existing) && path.dirname(existing) !== existing) {
      parts.unshift(path.basename(existing));
      existing = path.dirname(existing);
    }
    const actual = path.join(fs.realpathSync(existing), ...parts);
    const relative = path.relative(fs.realpathSync(directory), actual);
    return !!relative && relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative);
  } catch { return false; }
}

export function classifyApprovalRisk(input: {
  kindLabel: ApprovalDisplay["kindLabel"]; workspace: string; paths?: string[]; command?: string; elevated?: boolean;
}): ApprovalDisplay["risk"] {
  const { kindLabel, paths, command, workspace, elevated } = input;
  if (elevated || kindLabel === "权限请求" || paths?.some(file => !inWorkspace(workspace, file))) return "attention";
  if (command) {
    const ordinary = /^(?:(?:\/usr\/bin\/)?(?:touch|ls|pwd|cat|stat))(?: [\w./-]+)*$/.test(command);
    const argumentsOutside = command.split(/\s+/).slice(1)
      .some(part => /^(?:\/|\.\.?(?:\/|$))/.test(part) && !inWorkspace(workspace, part));
    if (!ordinary || argumentsOutside || /(?:^|\s)--?(?:network|remote|delete|recursive|force)(?:[=\s]|$)/i.test(command))
      return "attention";
  }
  return "routine";
}

function approvalDisplay(workspace: string, kindLabel: ApprovalDisplay["kindLabel"],
  target: string, paths?: string[], command?: string, elevated = false): ApprovalDisplay {
  const risk = classifyApprovalRisk({ kindLabel, workspace, paths, command, elevated });
  const scope = elevated ? "请求额外权限" : risk === "routine" ? "当前临时工作区" : "需要核对操作范围";
  return { kindLabel, target, scope, risk };
}

function codexQuota(value: any): Quota[] {
  return ["primary", "secondary"].flatMap(key => {
    const entry = value?.[key];
    if (typeof entry?.usedPercent !== "number") return [];
    const minutes = entry.windowDurationMins;
    const label = minutes === 300 ? "5 小时" : minutes === 10_080 ? "每周" :
      typeof minutes === "number" ? minutes + " 分钟" : "当前窗口";
    return [{ label, used: entry.usedPercent, reset: entry.resetsAt }];
  });
}

function configureCodex() {
  return ["app-server", "--stdio", "-c", "analytics.enabled=false",
    "-c", 'web_search="disabled"', "-c", "features.plugins=false", "-c", "features.hooks=false"];
}

function shortDetail(value: unknown, fallback: string) {
  return typeof value === "string" ? value.slice(0, 580) : fallback;
}

async function runCodex(work: Work) {
  const { hooks, run, workspace } = work;
  const wire = new Wire(work.executable, configureCodex(), workspace, false, work.signal);
  const isReadOnly = run.job.role.readOnly;
  let answer = "";
  let turnId: string | undefined;
  let threadId: string | undefined;
  let terminal: Rpc | undefined;
  let failure: Error | undefined;
  let finish: () => void = () => {};
  const done = new Promise<void>(resolve => { finish = resolve; });
  const fileChanges = new Map<string, any[]>();
  const timedItems = new Map<string, { started: number; category: TimelineStep["category"]; label: string }>();
  const itemLabels: Record<string, { category: TimelineStep["category"]; start: string; done: string }> = {
    commandExecution: { category: "exec", start: "正在运行命令", done: "命令已结束" },
    fileChange: { category: "edit", start: "正在处理文件改动", done: "文件处理已结束" },
    reasoning: { category: "think", start: "正在思考", done: "思考阶段已结束" },
  };
  try {
    wire.onFailure = error => { failure = error; finish(); };
    wire.onEvent = ({ method, params: p }) => {
      if (p?.threadId !== threadId || !threadId) return;
      if (method === "item/agentMessage/delta" && typeof p.delta === "string") {
        answer += p.delta;
        hooks.delta(p.delta);
      }
      const itemLabel = Object.hasOwn(itemLabels, p.item?.type) ? itemLabels[p.item.type] : undefined;
      if (method === "item/started" && itemLabel) {
        timedItems.set(p.item.id, { started: performance.now(), category: itemLabel.category, label: itemLabel.done });
        if (p.item.type === "fileChange") fileChanges.set(p.item.id, p.item.changes || []);
        hooks.activity(itemLabel.start);
      }
      if (method === "item/completed" && itemLabel) {
        const timed = timedItems.get(p.item.id);
        if (timed) hooks.activity(timed.label, { category: timed.category, ms: Math.round(performance.now() - timed.started) });
        timedItems.delete(p.item.id);
        fileChanges.delete(p.item.id);
      }
      if (method === "item/completed" && p.item?.type === "agentMessage" && !answer && typeof p.item.text === "string") {
        answer = p.item.text;
        hooks.delta(answer);
      }
      if (method === "thread/tokenUsage/updated") {
        const tokens = p.tokenUsage?.total?.totalTokens;
        if (typeof tokens === "number") hooks.tracked({ context: { used: tokens, size: p.tokenUsage.modelContextWindow } });
      }
      if (method === "model/rerouted" && p.toModel && p.toModel !== run.job.role.model) {
        failure = new ProviderFailure("model", "Codex 把请求切换到了 " + p.toModel + "。请选择模型后重试。");
        finish();
      }
      if (method === "turn/completed" && (!turnId || p.turn?.id === turnId)) {
        terminal = { method, params: p };
        finish();
      }
    };
    wire.onRequest = async ({ method, params: p }) => {
      if (p?.threadId !== threadId || isReadOnly) return { decision: "decline" };
      if (method === "item/commandExecution/requestApproval") {
        const command = shortDetail(p.command, "当前命令");
        const marker = path.join(workspace, "approval-demo.txt");
        const expected = ["/usr/bin/touch " + marker, "touch " + marker];
        // This approval elevates outside the native sandbox. Enable only our literal sample command.
        const quoted = expected.flatMap(value => [value, "/bin/zsh -lc '" + value + "'",
          '/bin/zsh -lc "' + value + '"', "/bin/sh -c '" + value + "'"]);
        const allow = quoted.includes(command) && !p.networkApprovalContext;
        const approved = await hooks.approve({ title: "运行命令", detail: command, allow,
          ...approvalDisplay(workspace, "运行命令", command, undefined, command, !!p.networkApprovalContext) });
        return { decision: approved && allow ? "accept" : "decline" };
      }
      if (method === "item/fileChange/requestApproval") {
        const changes = fileChanges.get(p.itemId) || [];
        const allow = changes.length > 0 && changes.every(change => typeof change.path === "string" &&
          inWorkspace(workspace, change.path) && !fs.existsSync(path.resolve(workspace, change.path)));
        const paths = changes.map(change => String(change.path));
        const target = paths.join("\n") || "等待程序提供具体文件列表。";
        const approved = await hooks.approve({
          title: "写入临时文件", detail: target, allow,
          ...approvalDisplay(workspace, "写入", target, paths, undefined, !paths.length),
        });
        return { decision: approved && allow ? "accept" : "decline" };
      }
      if (method === "item/permissions/requestApproval") {
        await hooks.approve({ title: "请求额外权限", detail: "打开官方应用可查看并处理此权限请求。", allow: false,
          ...approvalDisplay(workspace, "权限请求", "额外运行权限") });
        return { permissions: {}, scope: "turn" };
      }
      throw new Error("unsupported request");
    };
    await wire.call("initialize", { clientInfo: { name: "mac_agent_relay", version: "0.1.0" } });
    wire.notify("initialized");
    const account = await wire.call("account/read", { refreshToken: false });
    if (account?.account?.type !== "chatgpt")
      throw new ProviderFailure("login", "请通过官方应用登录 ChatGPT，随后返回重试。");
    const rate = await wire.call("account/rateLimits/read", {}, 8_000).catch(() => undefined);
    hooks.quota(codexQuota(rate?.rateLimits));
    if (rate?.ordinaryUsageAllowed === false || rate?.rateLimits?.primary?.usedPercent >= 100 ||
        rate?.rateLimits?.secondary?.usedPercent >= 100)
      throw new ProviderFailure("limit", "Codex 本轮额度已用完。等额度刷新后继续。");
    const options = {
      cwd: workspace, model: run.job.role.model, sandbox: isReadOnly ? "read-only" : "workspace-write",
      approvalPolicy: isReadOnly ? "never" : "untrusted", approvalsReviewer: "user",
      config: { web_search: "disabled" },
    };
    const shared = work.shareCodexHistory === true;
    const resumed = shared && run.session ? await wire.call("thread/resume",
      { ...options, threadId: run.session, excludeTurns: true }, 12_000).catch(() => undefined) : undefined;
    if (resumed?.thread?.status?.type === "active")
      throw new ProviderFailure("interrupted", "原会话可能仍在执行。请核对运行结果后再试。");
    if (!shared) hooks.activity("使用临时 Codex 会话，交接以项目材料为准");
    else if (run.session) hooks.activity(resumed ? "原会话已恢复" : "原会话无法恢复，已重读交接材料");
    const thread = resumed || await wire.call("thread/start", { ...options, ephemeral: !shared });
    if (!shared && thread?.thread?.ephemeral !== true)
      throw new ProviderFailure("connection", "Codex 没有确认已启用临时会话，任务尚未发送。");
    threadId = thread?.thread?.id;
    if (!threadId || (thread.model && thread.model !== options.model))
      throw new ProviderFailure("model", "Codex 没有以所选模型建立会话。请检查职位绑定。");
    hooks.tracked({ session: shared ? threadId : undefined, actualModel: thread.model || options.model, sent: true });
    hooks.activity("已发给 Codex");
    const started = await wire.call("turn/start", {
      threadId, input: [{ type: "text", text: work.prompt },
        ...(work.images ?? []).map(image => ({ type: "localImage", path: image.path }))],
      ...(run.job.role.effort ? { effort: run.job.role.effort } : {}),
      ...(isReadOnly ? { sandboxPolicy: { type: "readOnly", networkAccess: false } } : {}),
      clientUserMessageId: run.id + "-" + run.attempt,
    });
    turnId = started?.turn?.id;
    if (turnId) hooks.tracked({ turn: turnId, effort: run.job.role.effort || thread.reasoningEffort });
    const timer = setTimeout(finish, 180_000);
    try { await done; } finally { clearTimeout(timer); }
    if (failure) throw failure;
    const completed = terminal?.params?.turn;
    if (!completed || completed.status !== "completed") {
      if (completed?.error?.message) throw new Error(completed.error.message);
      throw new ProviderFailure("interrupted", "Codex 未确认完成。已保留可见过程，重试前请检查示例文件。");
    }
    return answer;
  } finally {
    wire.close();
  }
}

function agyConfig(configDirectory: string, project: string, readOnly: boolean) {
  const deny = ["command(*)", "mcp(*)", "execute_url(*)", "download_url(*)", "read_url(*)",
    "read_file(" + project + ")"];
  if (readOnly) deny.push("write_file(*)");
  const directory = path.join(configDirectory, "antigravity-cli");
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  writeJson(path.join(directory, "settings.json"), {
    permissions: { deny, ask: readOnly ? [] : ["write_file(*)"] },
  });
  return ["acp", "--sandbox", "--disable-telemetry", "--include-default-customizations=false",
    "--gemini-dir", configDirectory];
}

function matchingConfig(result: any, category: string) {
  return result?.configOptions?.find((option: any) => option.category === category || option.id === category);
}

function configValues(option: any): any[] {
  return Array.isArray(option?.options)
    ? option.options.flatMap((value: any) => Array.isArray(value?.options) ? value.options : [value])
    : [];
}

function agyEffort(result: any) {
  return matchingConfig(result, "thought_level") || matchingConfig(result, "thinking_level");
}

function supportedEfforts(options: unknown[]) {
  return [...new Set(options.filter((value): value is string => typeof value === "string" && modelIdPattern.test(value)))];
}

export async function listModels(engine: Engine, executable: string, project: string, selectedModel?: string): Promise<ModelChoice[]> {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "relay-models-"));
  const workspace = path.join(root, "workspace");
  let wire: Wire | undefined;
  try {
    fs.mkdirSync(workspace, { mode: 0o700 });
    wire = new Wire(executable, engine === "agy" ? agyConfig(path.join(root, "config"), project, true) :
      configureCodex(), workspace, engine === "agy", AbortSignal.timeout(22_000));
    const clientInfo = { name: "mac-agent-relay", version: "0.1.1" };
    let entries: { id: unknown; name: unknown; efforts?: ModelChoice["efforts"] }[];
    if (engine === "agy") {
      const hello = await wire.call("initialize", { protocolVersion: 1, clientInfo, clientCapabilities: {} });
      if (hello?.protocolVersion !== 1) throw new Error("Antigravity 的接口版本与客户端不匹配。");
      const session = await wire.call("session/new", { cwd: workspace, mcpServers: [] });
      const model = matchingConfig(session, "model");
      const options = configValues(model);
      const available = options.some(option => option?.value === selectedModel);
      const configured = selectedModel && available && selectedModel !== model?.currentValue
        ? await wire.call("session/set_config_option", { sessionId: session.sessionId, configId: model.id, value: selectedModel })
        : session;
      const current = matchingConfig(configured, "model")?.currentValue;
      const effort = agyEffort(configured);
      entries = options.map(option => ({
        id: option?.value, name: option?.name,
        efforts: option?.value === current ? supportedEfforts(configValues(effort).map(value => value?.value)) : undefined,
      }));
    } else {
      await wire.call("initialize", { clientInfo });
      wire.notify("initialized");
      const page = await wire.call("model/list", { limit: 100, includeHidden: false });
      entries = Array.isArray(page?.data) ? page.data.filter((item: any) => item && !item.hidden &&
        (!Array.isArray(item.inputModalities) || item.inputModalities.includes("text")))
        .map((item: any) => ({
          id: item.model || item.id, name: item.displayName,
          efforts: supportedEfforts(Array.isArray(item.supportedReasoningEfforts)
            ? item.supportedReasoningEfforts.map((entry: any) => entry?.reasoningEffort) : []),
        })) : [];
    }
    const models = new Map<string, ModelChoice>();
    for (const { id, name, efforts } of entries) {
      if (typeof id === "string" && modelIdPattern.test(id))
        models.set(id, { id, name: typeof name === "string" && name.trim() ? name.trim().slice(0, 120) : id, efforts });
    }
    if (!models.size) throw new Error("程序暂未返回模型列表。");
    return [...models.values()];
  } finally {
    wire?.close();
    await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }).catch(() => undefined);
  }
}

async function runAgy(work: Work) {
  const { hooks, run, workspace } = work;
  const wire = new Wire(work.executable, agyConfig(work.configDirectory, work.project, run.job.role.readOnly),
    workspace, true, work.signal);
  let sessionId: string | undefined;
  let selected: string | undefined;
  let answer = "";
  const desired = run.job.role.model;
  const toolSteps = new Map<string, { started: number; category: TimelineStep["category"] }>();
  try {
    wire.onRequest = async ({ method, params: p }) => {
      if (method !== "session/request_permission") throw new Error("unsupported request");
      const cancel = { outcome: { outcome: "cancelled" } };
      if (p?.sessionId !== sessionId || run.job.role.readOnly) return cancel;
      const tool = p.toolCall;
      const files = (tool?.locations || []).map((location: any) => location.path);
      const option = p.options?.find((value: any) => value.kind === "allow_once");
      const allow = !!option && tool?.kind === "edit" && files.length > 0 &&
        files.every((file: unknown) => typeof file === "string" && inWorkspace(workspace, file));
      const target = files.join("\n") || "程序未提供具体路径";
      const kindLabel = tool?.kind === "edit" ? "写入" : tool?.kind === "read" ? "读取" :
        tool?.kind === "execute" ? "运行命令" : "权限请求";
      const approved = await hooks.approve({
        title: shortDetail(tool?.title, "Antigravity 申请操作"),
        detail: files.join("\n") || "此操作请在 Antigravity 桌面端处理。", allow,
        ...approvalDisplay(workspace, kindLabel, target, files.map(String), undefined, !files.length),
      });
      if (approved && allow) return { outcome: { outcome: "selected", optionId: option.optionId } };
      const reject = p.options?.find((value: any) => value.kind === "reject_once");
      return reject ? { outcome: { outcome: "selected", optionId: reject.optionId } } : cancel;
    };
    wire.onEvent = ({ method, params: p }) => {
      if (method !== "session/update" || p?.sessionId !== sessionId || !sessionId) return;
      const update = p.update || {};
      if (update.sessionUpdate === "agent_message_chunk" && update.content?.type === "text") {
        answer += update.content.text;
        hooks.delta(update.content.text);
      }
      if (update.sessionUpdate === "agent_thought_chunk") hooks.activity("正在思考");
      if (update.sessionUpdate === "tool_call") {
        const activity: Record<string, string> = { read: "正在读取材料", edit: "正在处理文件", execute: "正在运行命令", search: "正在检索材料" };
        const categories: Record<string, TimelineStep["category"]> = { read: "read", edit: "edit", execute: "exec", search: "search" };
        if (typeof update.toolCallId === "string") toolSteps.set(update.toolCallId, {
          started: performance.now(), category: Object.hasOwn(categories, update.kind) ? categories[update.kind] : "system",
        });
        hooks.activity(Object.hasOwn(activity, update.kind) ? activity[update.kind] : "正在调用工具");
      }
      if (update.sessionUpdate === "tool_call_update" && ["completed", "failed"].includes(update.status)) {
        const timed = toolSteps.get(update.toolCallId);
        if (timed) hooks.activity(update.status === "completed" ? "工具操作已完成" : "工具操作未完成", {
          category: timed.category, ms: Math.round(performance.now() - timed.started),
        });
        toolSteps.delete(update.toolCallId);
      }
      if (update.sessionUpdate === "usage_update" && typeof update.used === "number")
        hooks.tracked({ context: { used: update.used, size: update.size } });
      if (update.sessionUpdate === "config_option_update") {
        const actual = matchingConfig(update, "model")?.currentValue;
        if (actual) selected = actual;
        const effort = agyEffort(update)?.currentValue;
        if (typeof effort === "string") hooks.tracked({ effort });
      }
    };
    const hello = await wire.call("initialize", { protocolVersion: 1,
      clientInfo: { name: "mac-agent-relay", version: "0.1.0" }, clientCapabilities: {} });
    if (hello?.protocolVersion !== 1) throw new ProviderFailure("connection", "Antigravity 的接口版本与客户端不匹配。");
    const context = { cwd: workspace, mcpServers: [] };
    if (run.session && hello.agentCapabilities?.loadSession) {
      const loaded = await wire.call("session/load", { ...context, sessionId: run.session }, 10_000).catch(() => undefined);
      if (loaded) sessionId = run.session;
      hooks.activity(loaded ? "原会话已恢复" : "原会话无法恢复，已重读交接材料");
    }
    const session = sessionId ? { sessionId } : await wire.call("session/new", context);
    sessionId = session.sessionId;
    if (!sessionId) throw new ProviderFailure("login", "请在 Antigravity 登录或确认工作区，再重新检查。");
    const model = await wire.call("session/set_config_option",
      { sessionId, configId: matchingConfig(session, "model")?.id || "model", value: desired })
      .catch(error => {
        const classified = classify(error);
        if (classified.phase === "connection") throw new ProviderFailure("model", "Antigravity 未提供所选模型。请检查职位绑定。");
        throw classified;
      });
    selected = matchingConfig(model, "model")?.currentValue;
    if (selected !== desired) throw new ProviderFailure("model", "Antigravity 当前未启用所选模型。");
    let configured = model;
    if (run.job.role.readOnly) {
      const mode = await wire.call("session/set_config_option", { sessionId, configId: "mode", value: "plan" });
      if (matchingConfig(mode, "mode")?.currentValue !== "plan")
        throw new ProviderFailure("connection", "Antigravity 只读模式尚未验证，已暂停派活。");
      configured = mode;
    }
    const effortOption = agyEffort(configured) || agyEffort(model);
    let effort = effortOption?.currentValue;
    const requested = run.job.role.effort;
    if (requested) {
      const unavailable = () => new ProviderFailure("model", "当前模型无法使用所选思考强度，请在职位里重新选择。");
      if (!effortOption?.id || !configValues(effortOption).some(option => option?.value === requested)) throw unavailable();
      if (effort !== requested) {
        const changed = await wire.call("session/set_config_option",
          { sessionId, configId: effortOption.id, value: requested });
        effort = agyEffort(changed)?.currentValue;
        if (effort !== requested) throw unavailable();
      }
    }
    const imageBlocks = hello.agentCapabilities?.promptCapabilities?.image === true
      ? (work.images ?? []).map(image => ({
        type: "image", mimeType: image.mime, data: fs.readFileSync(image.path).toString("base64"),
      })) : [];
    hooks.tracked({ session: sessionId, actualModel: selected, sent: true, effort });
    hooks.activity("已发给 Antigravity");
    if (work.images?.length && !imageBlocks.length) hooks.activity("程序未声明图片输入能力，已提供本地附件");
    // History replay can include old message chunks. Clear it before asking the new question.
    answer = "";
    const response = await wire.call("session/prompt", {
      sessionId, prompt: [{ type: "text", text: work.prompt }, ...imageBlocks],
    }, 180_000);
    if (selected !== desired)
      throw new ProviderFailure("model", "Antigravity 把请求切换到了 " + selected + "，这次结果已暂停交接。");
    if (response?.stopReason !== "end_turn")
      throw new ProviderFailure("interrupted", "Antigravity 没有确认完成，已保留当前进度。");
    return answer;
  } finally {
    wire.close();
  }
}

export function runProvider(work: Work) {
  return work.run.job.role.engine === "codex" ? runCodex(work) : runAgy(work);
}

export async function checkBinary(engine: Engine, binary: string) {
  try { fs.accessSync(binary, fs.constants.X_OK); }
  catch { throw new ProviderFailure("install", "找不到可运行的程序，请在连接设置中选择程序位置。"); }
  return new Promise<string>((resolve, reject) => {
    const child = spawn(binary, ["--version"], { stdio: ["ignore", "pipe", "ignore"] });
    let output = "";
    const timer = setTimeout(() => { child.kill(); reject(new Error("版本检查超时。")); }, 5000);
    child.stdout.on("data", part => { output += String(part).slice(0, 500); });
    child.once("error", error => { clearTimeout(timer); reject(error); });
    child.once("close", code => {
      clearTimeout(timer);
      if (code === 0 && /\d+\.\d+\.\d+/.test(output) && (engine !== "codex" || output.startsWith("codex-cli")))
        resolve(output.trim().slice(0, 100));
      else reject(new Error("程序没有返回有效版本。"));
    });
  });
}

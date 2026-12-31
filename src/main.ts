import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { app, BrowserWindow, Menu, Notification, clipboard, dialog, ipcMain, nativeTheme, shell, type IpcMainInvokeEvent } from "electron";
import { bindRelayRole, builtInModels, engines, modelIdPattern, type Engine, type Job, type ModelChoice,
  type ArtifactDocument, type Attachment, type Connection, type Preferences, type ProjectEntry, type Quota, type Role, type Settings, type Task, type View } from "./types";
import { createProjectFolder, dashboardSnapshot, inactivePhase, TaskFiles, writeAtomic, writeJson } from "./files";
import { checkBinary, classify, listModels } from "./providers";
import { simulate, Workflow } from "./workflow";
import { loadPreferences, settingsFor, validSetting } from "./preferences";
import { isPanel, panelLayoutFor, panelWidth } from "./panels.mjs";
import { isRoleAvatarId, type RoleAvatarId } from "./avatars.mjs";
import { noticeFor } from "./notices";
import { exportEventText } from "./events";
import { consultationLimit, isConsultant } from "./relay-policy.mjs";
import { markdownOutline } from "./markdown.mjs";
import { Attachments, attachmentCount, attachmentLimit, loadSelectedFile } from "./attachments";

const productName = "Loom";
const previousDataDirectory = path.join(app.getPath("appData"), "接力");
app.setName(productName);
const simulated = process.argv.includes("--simulate");
const profileArg = process.argv.find(argument => argument.startsWith("--qa-profile="));
if (profileArg) {
  const profile = path.resolve(profileArg.slice("--qa-profile=".length));
  if (path.relative(os.tmpdir(), profile).startsWith("..")) throw new Error("QA profile must be in the system temporary directory.");
  fs.mkdirSync(profile, { recursive: true, mode: 0o700 });
  app.setPath("userData", profile);
} else {
  // Keep the profile shared with releases made before the product rename.
  fs.mkdirSync(previousDataDirectory, { recursive: true, mode: 0o700 });
  app.setPath("userData", previousDataDirectory);
}

let window: BrowserWindow | null = null;
let state: Preferences;
let files: TaskFiles;
let workflow: Workflow;
let demoRoot: string;
let preferenceFile: string;
let settingsWarning: string | undefined;
let unreadablePreferences = false;
let lastNoticeView: Pick<View, "root" | "task" | "approval"> | undefined;
let pendingNotice: Notification | undefined;
let noticeWarningShown = false;
let refresh: NodeJS.Timeout | undefined;
let movingToTrash = false;
let choosingNewProject = false;
let revision = 0;
const quotaReports: Partial<Record<Engine, { path: string; values: Quota[] }>> = {};
const binaryGeneration: Record<Engine, number> = { agy: 0, codex: 0 };
const modelCatalog = new Map<string, { updatedAt: number; choices: ModelChoice[] }>();
const connectionChecks: Partial<Record<Engine, Pick<Connection, "version" | "state"> & { path?: string }>> = {};
let directoryCache: { root: string; taskId: string; expires: number;
  summaries: ReturnType<TaskFiles["summarize"]>; projects: View["projects"] } | undefined;

function invalidateDirectories() { directoryCache = undefined; }
const connectionEpoch: Record<Engine, number> = { agy: 0, codex: 0 };

function binary(engine: Engine): string | undefined {
  const home = os.homedir();
  const custom = state.binaries[engine];
  const candidates = engine === "agy" ? [
    path.join(app.getPath("userData"), "runtimes", "agy"),
    path.join(previousDataDirectory, "runtimes", "agy"),
    path.join(home, ".local", "bin", "agy"),
    "/opt/homebrew/bin/agy", "/usr/local/bin/agy",
  ] : [
    "/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex",
    path.join(home, "Applications", "ChatGPT.app", "Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex"),
    "/opt/homebrew/bin/codex", "/usr/local/bin/codex", path.join(home, ".local", "bin", "codex"),
  ];
  return (custom ? [custom] : candidates).find(candidate => {
    try { fs.accessSync(candidate, fs.constants.X_OK); return fs.statSync(candidate).isFile(); }
    catch { return false; }
  });
}

function roleFor(id: string) {
  return state.roles.find(entry => entry.id === id);
}

function savePreferences(next = state) {
  if (unreadablePreferences) throw new Error("设置文件无法读取，已保留原文件。请在 Finder 中检查配置目录。");
  writeJson(preferenceFile, next);
  state = next;
}

function rememberProject(next: Preferences) {
  try { savePreferences(next); }
  catch {
    state = next;
    settingsWarning ||= "项目已打开，但本次未能保存项目位置。";
  }
  lastNoticeView = undefined;
}

function knownProjects() {
  const records = [...(state.projects ?? []), state.lastProject, { root: state.root, taskId: state.taskId }];
  const unique = new Map<string, ProjectEntry>();
  for (const entry of records) if (entry && entry.root !== demoRoot) unique.set(entry.root, entry);
  return [...unique.values()];
}

function preferencesForLocation(root: string, taskId: string, forgotten?: string): Preferences {
  const projects = knownProjects().filter(project => project.root !== forgotten);
  const selected = projects.findIndex(project => project.root === root);
  if (selected >= 0) projects[selected] = { root, taskId };
  else if (root !== demoRoot) projects.push({ root, taskId });
  return { ...state, projects, root, taskId,
    lastProject: root !== demoRoot ? { root, taskId } :
      state.lastProject?.root === forgotten ? projects.at(-1) : state.lastProject };
}

function projectRows(): View["projects"] {
  return [{ root: demoRoot, taskId: "" }, ...knownProjects()].map(({ root }) => {
    const name = root === demoRoot ? "示例项目" : path.basename(root);
    const project = { root, name, removable: root !== demoRoot };
    if (root === state.root) return { ...project, available: true, canTrash: canTrashProject(root), tasks: [] };
    try {
      if (!fs.lstatSync(root).isDirectory()) throw new Error("项目已移动");
      const tasks = new TaskFiles(root, false).list().map(task => ({ ...task, phase: inactivePhase(task.phase) }));
      return { ...project, available: true, canTrash: canTrashProject(root), tasks };
    } catch { return { ...project, available: false, canTrash: false, tasks: [] }; }
  });
}

function openProject(root: string, taskId?: string, options: { forgetPrevious?: boolean; requireSaved?: boolean } = {}) {
  if (workflow?.active) throw new Error("请先完成或停止正在执行的一棒。");
  const rootPath = fs.realpathSync(root);
  const nextFiles = new TaskFiles(rootPath);
  const listing = nextFiles.list();
  const preferredTask = taskId ?? knownProjects().find(project => project.root === rootPath)?.taskId ??
    (rootPath === state.root ? state.taskId : "");
  const selected = listing.some(item => item.id === preferredTask) ? preferredTask : listing[0]?.id || "";
  const nextWorkflow = new Workflow({
    files: nextFiles, binary, role: roleFor, publish, invalidate: invalidateDirectories,
    stream: packet => window?.webContents.send("relay:stream", packet),
    quota: (engine, executable) => {
      const generation = binaryGeneration[engine];
      return data => {
        if (!executable || generation !== binaryGeneration[engine] || binary(engine) !== executable) return;
        const values = data.filter(quota => Number.isFinite(quota.used) && quota.used >= 0 && quota.used <= 100);
        if (!values.length) return;
        quotaReports[engine] = { path: executable, values };
        publish();
      };
    },
    shareCodexHistory: () => state.shareCodexHistory === true,
    simulation: simulated && rootPath === demoRoot ? simulate : undefined,
  });
  const preferences = preferencesForLocation(rootPath, selected, options.forgetPrevious ? state.root : undefined);
  if (options.requireSaved) {
    savePreferences(preferences);
    lastNoticeView = undefined;
  } else rememberProject(preferences);
  files = nextFiles;
  workflow = nextWorkflow;
  invalidateDirectories();
}

function rememberTask(taskId: string) {
  rememberProject(preferencesForLocation(state.root, taskId));
}

function knownProjectRoot(root: unknown): string {
  if (typeof root !== "string" || (root !== demoRoot && !knownProjects().some(project => project.root === root)))
    throw new Error("项目已移除，请从 Finder 重新打开。");
  return root;
}

function registeredProject(value: unknown): string {
  const root = knownProjectRoot(value);
  if (!fs.existsSync(root) || fs.realpathSync(root) !== root)
    throw new Error("项目文件夹已移动，请重新打开项目。");
  return root;
}

function checkConversation(root: unknown, id: unknown) {
  if (root !== state.root || id !== state.taskId || !id) throw new Error("对话已切换，请在当前对话重新操作。");
  return new Attachments(files.directory(state.taskId));
}

function sentAttachments(task: Task) {
  return [...task.runs.map(run => run.job), ...task.queue].flatMap(job => job.attachments ?? []);
}

function current() {
  if (!state.taskId) throw new Error("请选择一个任务。");
  return workflow.open(state.taskId);
}

function containsDirectory(root: string, candidate: string) {
  const relative = path.relative(root, candidate);
  return relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative);
}

function canTrashProject(root: string) {
  const home = fs.realpathSync(os.homedir());
  const appData = fs.realpathSync(app.getPath("userData"));
  const appSource = fs.realpathSync(app.getAppPath());
  const protectedPaths = [home, demoRoot, appData, appSource];
  const topLocations = ["Documents", "Desktop", "Downloads", "Applications", "Library", "Pictures", "Movies", "Music"]
    .map(name => path.join(home, name));
  return path.dirname(root) !== path.parse(root).root && !topLocations.includes(root) &&
    !containsDirectory(appData, root) && !containsDirectory(appSource, root) &&
    !protectedPaths.some(location => containsDirectory(root, location)) &&
    !knownProjects().some(project => project.root !== root && containsDirectory(root, project.root));
}

function checkProjectAction(expected: string) {
  if (expected !== state.root) throw new Error("项目已切换，请重新选择。");
  requireIdle();
}

function requireIdle() {
  if (workflow.active) throw new Error("请先完成或停止正在执行的一棒。");
}

function forgetProject(root: string) {
  if (root === state.root) openProject(demoRoot, undefined, { forgetPrevious: true });
  else rememberProject(preferencesForLocation(state.root, state.taskId, root));
}

async function moveToTrash(target: string) {
  movingToTrash = true;
  try { await shell.trashItem(target); }
  finally { movingToTrash = false; }
}

function snapshot(): View {
  const task = state.taskId ? current() : undefined;
  const tools = { agy: binary("agy"), codex: binary("codex") };
  const now = performance.now();
  if (!directoryCache || directoryCache.root !== state.root || directoryCache.taskId !== state.taskId ||
    now >= directoryCache.expires) {
    directoryCache = { root: state.root, taskId: state.taskId, expires: now + 200,
      summaries: files.summarize(task?.id), projects: projectRows() };
  }
  const { tasks, dashboard } = dashboardSnapshot(directoryCache.summaries, task, workflow.active);
  const projects = directoryCache.projects.map(project => project.root === state.root ? { ...project, tasks } : project);
  const quotas: View["quotas"] = {};
  for (const engine of detectEngines) {
    const report = quotaReports[engine];
    if (report && report.path === tools[engine]) quotas[engine] = report.values;
    else delete quotaReports[engine];
  }
  const conversation = task && files.directory(task.id);
  return {
    revision: ++revision, settings: settingsFor(state), panels: panelLayoutFor(state.panels), settingsWarning, version: app.getVersion(),
    reducedTransparency: nativeTheme.prefersReducedTransparency || nativeTheme.shouldUseHighContrastColors,
    connections: { agy: connection("agy", tools.agy), codex: connection("codex", tools.codex) },
    root: state.root, demo: state.root === demoRoot,
    simulated: simulated && state.root === demoRoot,
    tasks, projects, dashboard, task, timelines: task && workflow.timelines(task), brief: task && files.brief(task.id),
    stages: task && files.stages(task.id),
    attachments: conversation ? new Attachments(conversation).draft() : [],
    externalStatus: task && (!task.runs.length || task.phase === "conflict") ? files.status(task.id) : undefined,
    roles: state.roles, approval: workflow.approval, tools,
    models: {
      agy: modelCatalog.get("agy:" + tools.agy)?.choices || builtInModels.agy,
      codex: modelCatalog.get("codex:" + tools.codex)?.choices || builtInModels.codex,
    },
    quotas, shareCodexHistory: state.shareCodexHistory === true,
  };
}

function observeNotice(next: View) {
  const message = noticeFor(lastNoticeView, next);
  // Keep a snapshot of the identities. Workflow mutates its live task in place.
  lastNoticeView = {
    root: next.root, approval: next.approval,
    task: next.task && { ...next.task, artifacts: [...next.task.artifacts] },
  };
  if (!message || !next.settings.notifications || simulated) return;
  const failure = () => {
    if (noticeWarningShown) return;
    noticeWarningShown = true;
    window?.webContents.send("relay:error", "系统通知未能送达。请检查 macOS 通知设置，任务状态仍可在 Loom 内查看。");
  };
  if (!Notification.isSupported()) { failure(); return; }
  const target = { root: next.root, id: next.task!.id };
  try {
    pendingNotice?.close();
    const notice = new Notification({ title: productName, body: message });
    pendingNotice = notice;
    notice.once("failed", failure);
    notice.once("close", () => { if (pendingNotice === notice) pendingNotice = undefined; });
    notice.once("click", () => {
      if (!window) createWindow();
      if (window?.isMinimized()) window.restore();
      window?.show();
      window?.focus();
      if (!workflow.active && !movingToTrash && (target.root !== state.root || target.id !== state.taskId)) {
        try { openProject(target.root, target.id); }
        catch { window?.webContents.send("relay:error", "通知对应的任务已无法打开。"); }
      }
      window?.webContents.send("relay:menu", "notification-task");
      publish();
    });
    notice.show();
  } catch { failure(); }
}

function publish() {
  if (refresh) return;
  refresh = setTimeout(() => {
    refresh = undefined;
    if (window?.isDestroyed() === false) {
      try {
        const next = snapshot();
        observeNotice(next);
        window.webContents.send("relay:update", next);
      } catch (error) { window.webContents.send("relay:error", safeError(error)); }
    }
  }, 55);
}

function safeError(error: unknown) {
  return error instanceof Error ? error.message.slice(0, 400) : "操作未完成。";
}

function clean(value: unknown, max: number) {
  if (typeof value !== "string" || !value.trim() || value.length > max) throw new Error("请填写有效内容。");
  return value.trim();
}

const detectEngines: Engine[] = ["agy", "codex"];

function connection(engine: Engine, executable: string | undefined): Connection {
  const check = connectionChecks[engine];
  const catalog = modelCatalog.get(engine + ":" + executable);
  const known = check?.path === executable ? check : undefined;
  return {
    path: executable || state.binaries[engine], custom: !!state.binaries[engine], available: !!executable,
    version: known?.version,
    state: executable ? known?.state || (catalog ? "live" : "unchecked") : "missing",
    modelSource: catalog ? "live" : "built-in", updatedAt: catalog?.updatedAt,
  };
}

function setBinary(engine: Engine, executable?: string) {
  const binaries = { ...state.binaries };
  if (executable === undefined) delete binaries[engine];
  else binaries[engine] = executable;
  savePreferences({ ...state, binaries });
  connectionEpoch[engine]++;
  binaryGeneration[engine]++;
  delete connectionChecks[engine];
  delete quotaReports[engine];
}

async function catalogFor(engine: Engine, executable: string, model?: string, force = false) {
  const key = engine + ":" + executable;
  const existing = modelCatalog.get(key);
  const selected = existing?.choices.find(choice => choice.id === model);
  if (!force && existing && Date.now() - existing.updatedAt < 60_000 && (!selected || selected.efforts))
    return existing.choices;
  const epoch = connectionEpoch[engine];
  const listed = await listModels(engine, executable, state.root, model);
  if (epoch !== connectionEpoch[engine] || binary(engine) !== executable) throw new Error("程序路径已更改。");
  const cached = modelCatalog.get(key);
  const previous = !force && cached && Date.now() - cached.updatedAt < 60_000 ? cached.choices : [];
  const choices = listed.map(choice => ({
    ...choice, efforts: choice.efforts || previous.find(old => old.id === choice.id)?.efforts,
  }));
  modelCatalog.set(key, { updatedAt: Date.now(), choices });
  return choices;
}

function versionNumber(text: string) {
  return text.match(/\b\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.-]+)?\b/)?.[0];
}

function checkState(error: unknown): Connection["state"] {
  if (error instanceof Error && /超时|timed? ?out|timeout/i.test(error.message)) return "timeout";
  const phase = classify(error).phase;
  if (phase === "login") return "login";
  if (phase === "install") return "missing";
  return "protocol";
}

async function checkConnection(engine: Engine, refreshModels: boolean) {
  if (!detectEngines.includes(engine)) throw new Error("程序无效。");
  const executable = binary(engine);
  if (!executable || connectionChecks[engine]?.state === "checking") return;
  const epoch = ++connectionEpoch[engine];
  const currentPath = () => connectionEpoch[engine] === epoch && binary(engine) === executable;
  const entry = { path: executable, state: "checking" as Connection["state"],
    version: connection(engine, executable).version };
  connectionChecks[engine] = entry;
  publish();
  let checkingVersion = !refreshModels || !entry.version;
  try {
    if (checkingVersion) {
      const version = await checkBinary(engine, executable);
      if (!currentPath()) return;
      entry.version = versionNumber(version);
    }
    checkingVersion = false;
    if (refreshModels) await catalogFor(engine, executable, undefined, true);
    if (currentPath()) entry.state = refreshModels ? "live" : "version";
  } catch (error) {
    if (currentPath()) {
      const status = checkState(error);
      entry.state = checkingVersion && status === "protocol" ? "invalid-version" : status;
    }
  } finally {
    if (connectionChecks[engine] === entry && !currentPath()) delete connectionChecks[engine];
    publish();
  }
}

function diagnostics() {
  const lines = [productName + " " + app.getVersion()];
  for (const engine of detectEngines) {
    const executable = binary(engine);
    const info = connection(engine, executable);
    const models = modelCatalog.get(engine + ":" + executable)?.choices || builtInModels[engine];
    lines.push(engines[engine] + " · " + (info.version || "版本未检测") + " · " +
      (info.available ? "路径可用" : "路径不可用") + " · " + info.state,
      "模型（" + info.modelSource + "）" + models.map(model => model.id).join(", "));
  }
  clipboard.writeText(lines.join("\n"));
}

function pickProgram(engine: Engine) {
  if (!detectEngines.includes(engine)) throw new Error("程序无效。");
  return dialog.showOpenDialog(window!, { title: "选择 " + engines[engine] + " 程序",
    properties: ["openFile", "showHiddenFiles", "treatPackageAsDirectory"] }).then(async selected => {
    if (selected.canceled) return;
    const binaryPath = fs.realpathSync(selected.filePaths[0]);
    const version = await checkBinary(engine, binaryPath);
    if (engine === "codex" && !version.startsWith("codex-cli"))
      throw new Error("所选文件没有返回 Codex CLI 版本。");
    if (engine === "agy" && path.basename(binaryPath) !== "agy")
      throw new Error("请选择官方 Antigravity CLI 文件 agy。");
    setBinary(engine, binaryPath);
    connectionChecks[engine] = { path: binaryPath, state: "version", version: versionNumber(version) };
    return versionNumber(version);
  });
}

function openApp(engine: Engine) {
  if (!detectEngines.includes(engine)) throw new Error("程序无效。");
  return new Promise<void>((resolve, reject) => {
    execFile("/usr/bin/open", ["-a", engine === "agy" ? "Antigravity" : "ChatGPT"], error => {
      if (error) reject(new Error("找不到对应的官方应用。"));
      else resolve();
    });
  });
}

const directoryActions = new Set(["project", "createProject", "demo", "create", "task", "trashTask", "trashProject", "removeProject",
  "reload", "saveStages", "selectStage", "dispatch", "next", "retry", "stop", "decision", "removeQueued"]);

function handle(name: string, action: (...args: any[]) => unknown) {
  ipcMain.handle("relay:" + name, async (event: IpcMainInvokeEvent, ...args: unknown[]) => {
    if (event.sender !== window?.webContents || event.senderFrame?.parent) throw new Error("来源无效。");
    try {
      if (movingToTrash && name !== "snapshot") throw new Error("正在移到废纸篓，请稍等。");
      const value = await action(...args);
      if (directoryActions.has(name)) invalidateDirectories();
      const next = snapshot();
      observeNotice(next);
      return { ok: true, value, view: next };
    } catch (error) {
      return { ok: false, error: safeError(error) };
    }
  });
}

function register() {
  handle("snapshot", () => undefined);
  handle("models", async (engine: Engine, model?: string) => {
    if (!detectEngines.includes(engine)) throw new Error("程序无效。");
    if (model !== undefined && (typeof model !== "string" || !modelIdPattern.test(model))) throw new Error("模型编号无效。");
    const executable = binary(engine);
    if (simulated) return builtInModels[engine].map(choice => ({
      ...choice, efforts: choice.id.startsWith("claude-") ? ["low", "medium", "high"] : ["low", "medium", "high", "xhigh"],
    }));
    if (!executable) throw new Error("未找到程序。");
    return catalogFor(engine, executable, model);
  });
  handle("preference", (key: keyof Settings, value: unknown) => {
    if (!validSetting(key, value)) throw new Error("设置值无效。");
    savePreferences({ ...state, [key]: value });
    settingsWarning = undefined;
    if (key === "theme") applyTheme();
    if (key === "notifications") {
      noticeWarningShown = false;
      if (value === false) pendingNotice?.close();
    }
  });
  handle("panelPreference", (name: unknown, field: unknown, value: unknown) => {
    if (!isPanel(name)) throw new Error("请选择有效的侧栏。");
    const panels = panelLayoutFor(state.panels);
    if (field === "visible" && typeof value === "boolean") panels[name].visible = value;
    else if (field === "width" && (value === null || typeof value === "number" && Number.isFinite(value))) {
      panels[name].width = value === null ? undefined : panelWidth(name, value);
      panels.priority = name;
    } else throw new Error("侧栏设置无效。");
    savePreferences({ ...state, panels });
  });
  handle("detectConnection", (engine: Engine) => checkConnection(engine, false));
  handle("refreshModels", (engine: Engine) => checkConnection(engine, true));
  handle("automaticBinary", (engine: Engine) => {
    if (!detectEngines.includes(engine)) throw new Error("程序无效。");
    setBinary(engine);
  });
  handle("diagnostics", diagnostics);
  handle("settingsFolder", async (kind: string) => {
    if (kind !== "config" && kind !== "demo") throw new Error("文件夹无效。");
    const error = await shell.openPath(kind === "config" ? app.getPath("userData") : demoRoot);
    if (error) throw new Error("无法在 Finder 中打开此文件夹。");
  });
  handle("copyCode", (value: unknown) => {
    if (typeof value !== "string" || value.length > 1_048_576) throw new Error("无法复制这段代码。");
    clipboard.writeText(value);
  });
  handle("project", async (root?: unknown) => {
    if (workflow.active) throw new Error("请先完成或停止正在执行的一棒。");
    if (root !== undefined) { openProject(registeredProject(root)); return true; }
    const result = await dialog.showOpenDialog(window!, { title: "选择项目文件夹", properties: ["openDirectory"] });
    if (result.canceled) return false;
    openProject(result.filePaths[0]);
    return true;
  });
  handle("createProject", async () => {
    if (choosingNewProject) return false;
    if (workflow.active) throw new Error("请先完成或停止正在执行的一棒。");
    const previous = state.root;
    const documents = app.getPath("documents");
    const parent = previous === demoRoot ? documents : path.dirname(previous);
    choosingNewProject = true;
    try {
      const result = await dialog.showSaveDialog(window!, {
        title: "新建项目", nameFieldLabel: "项目名称", buttonLabel: "创建项目", showsTagField: false,
        message: "请填写项目名称并选择保存位置。该项目的对话和产物会保存在新文件夹里。",
        defaultPath: path.join(fs.existsSync(parent) ? parent : documents, "未命名项目"),
        properties: ["createDirectory", "showOverwriteConfirmation"],
      });
      if (result.canceled || !result.filePath) return false;
      if (movingToTrash) throw new Error("正在移到废纸篓，请稍等。");
      checkProjectAction(previous);
      createProjectFolder(result.filePath, root => openProject(root, "", { requireSaved: true }));
      return true;
    } finally {
      choosingNewProject = false;
    }
  });
  handle("demo", () => openProject(demoRoot));
  handle("removeProject", (value: unknown) => {
    requireIdle();
    const root = knownProjectRoot(value);
    if (root === demoRoot) throw new Error("示例项目始终可从 Loom 打开。");
    forgetProject(root);
  });
  handle("trashProject", async (value: unknown) => {
    requireIdle();
    const root = registeredProject(value);
    if (!canTrashProject(root) || !fs.lstatSync(root).isDirectory())
      throw new Error("此文件夹只能从 Loom 移除。");
    await moveToTrash(root);
    forgetProject(root);
  });
  handle("trashTask", async (value: unknown, id: unknown) => {
    requireIdle();
    const root = registeredProject(value);
    const targetFiles = new TaskFiles(root, false);
    if (typeof id !== "string" || !targetFiles.list().some(task => task.id === id))
      throw new Error("找不到该对话，请重新选择。");
    const directory = targetFiles.directory(id);
    if (fs.realpathSync(directory) !== directory) throw new Error("对话文件夹已变更，请先重新打开项目。");
    // Trashing a task must leave any separately registered project nested under it in place.
    if (knownProjects().some(project => containsDirectory(directory, project.root)))
      throw new Error("这个对话文件夹包含其他 Loom 项目。请先处理其中的项目。");
    await moveToTrash(directory);
    if (root === state.root && id === state.taskId) openProject(root);
    else {
      const clearDeletedTask = (project: ProjectEntry) =>
        project.root === root && project.taskId === id ? { ...project, taskId: "" } : project;
      rememberProject({ ...state, projects: knownProjects().map(clearDeletedTask),
        lastProject: state.lastProject && clearDeletedTask(state.lastProject) });
    }
  });
  handle("task", (id: string, root: unknown = state.root) => {
    if (workflow.active && (id !== state.taskId || root !== state.root)) throw new Error("当前一棒还在运行，请完成或停止后再切换对话。");
    const selectedRoot = registeredProject(root);
    if (selectedRoot !== state.root) {
      if (!new TaskFiles(selectedRoot, false).list().some(task => task.id === id)) throw new Error("找不到该对话。");
      openProject(selectedRoot, id);
      return;
    }
    files.directory(id);
    workflow.open(id);
    rememberTask(id);
  });
  handle("create", (titleValue: unknown, descriptionValue: unknown, root: unknown = state.root) => {
    if (workflow.active) throw new Error("请先完成或停止正在执行的一棒。");
    const title = clean(titleValue, 65).replace(/\s+/g, " ");
    const description = typeof descriptionValue === "string" && !descriptionValue.trim() ? "" : clean(descriptionValue, 24_000);
    const targetRoot = registeredProject(root);
    const targetFiles = targetRoot === state.root ? files : new TaskFiles(targetRoot, false);
    const slug = title.replace(/[^\p{L}\p{N}]+/gu, "-").slice(0, 45).replace(/^-|-$/g, "") || "任务";
    const id = slug + "-" + randomUUID().slice(0, 5);
    targetFiles.create(id, title, description);
    if (targetRoot === state.root) rememberTask(id);
    else openProject(targetRoot, id);
  });
  handle("role", (entry: Omit<Role, "avatar"> & { avatar?: unknown }) => {
    const name = clean(entry.name, 20);
    if (/[\s@]/u.test(name)) throw new Error("职位名请用连续文字，便于使用 @ 派活。");
    if (state.roles.some(item => item.name === name && item.id !== entry.id)) throw new Error("已有同名职位。");
    const existing = state.roles.find(item => item.id === entry.id);
    if (!detectEngines.includes(entry.engine)) throw new Error("请选择程序。");
    const model = clean(entry.model, 100);
    if (!modelIdPattern.test(model)) throw new Error("请输入有效的模型编号。");
    const effort = entry.effort ? clean(entry.effort, 100) : undefined;
    if (effort && !modelIdPattern.test(effort)) throw new Error("请选择有效的思考强度。");
    let avatar: RoleAvatarId | undefined;
    if (entry.avatar === undefined) {
      avatar = isRoleAvatarId(existing?.avatar) ? existing.avatar : undefined;
    } else if (isRoleAvatarId(entry.avatar)) {
      avatar = entry.avatar;
    } else {
      throw new Error("请选择有效的职位头像。");
    }
    const data: Role = {
      id: existing?.id || randomUUID(), name, duty: clean(entry.duty, 340),
      voice: clean(entry.voice, 340), forbidden: clean(entry.forbidden, 340),
      engine: entry.engine, model, effort, readOnly: typeof entry.readOnly !== "boolean" || entry.readOnly,
      ...(avatar ? { avatar } : {}),
    };
    if (isConsultant(data) && data.engine !== "agy") throw new Error("Claude 咨询使用 Antigravity。");
    const binding = bindRelayRole(data);
    if (binding.engine !== data.engine || binding.model !== data.model)
      throw new Error("这个职位按接力分工绑定模型，请选择同系列模型。");
    savePreferences({ ...state, roles: existing ? state.roles.map(role => role === existing ? binding : role) : [...state.roles, binding] });
  });
  handle("chooseAttachments", async (root: unknown, id: unknown) => {
    checkConversation(root, id);
    const result = await dialog.showOpenDialog(window!, { title: "添加附件", properties: ["openFile", "multiSelections"] });
    if (result.canceled) return;
    const storage = checkConversation(root, id);
    if (storage.draft().length + result.filePaths.length > attachmentCount) throw new Error("一次最多添加 5 个附件。");
    storage.add(result.filePaths.map(file => ({ name: path.basename(file), bytes: loadSelectedFile(file) })));
  });
  handle("attachBytes", (root: unknown, id: unknown, input: unknown) => {
    const storage = checkConversation(root, id);
    if (!Array.isArray(input) || input.length > attachmentCount) throw new Error("一次最多添加 5 个附件。");
    const files = input.map(item => {
      if (!item || typeof item.name !== "string" || !(item.bytes instanceof Uint8Array) || item.bytes.byteLength > attachmentLimit)
        throw new Error("无法读取附件。每个文件最多 12 MB。");
      return { name: item.name, bytes: Buffer.from(item.bytes) };
    });
    storage.add(files);
  });
  handle("detachAttachment", (root: unknown, id: unknown, attachment: string) => {
    checkConversation(root, id).detach(attachment, sentAttachments(current()).some(item => item.id === attachment));
  });
  handle("revealAttachment", (root: unknown, id: unknown, attachment: string) => {
    const storage = checkConversation(root, id);
    const ref = [...storage.draft(), ...sentAttachments(current())].find(item => item.id === attachment);
    if (!ref) throw new Error("找不到这份附件。");
    storage.read(ref);
    shell.showItemInFolder(storage.filePath(ref));
  });
  handle("saveStages", (root: unknown, id: unknown, value: unknown) => {
    checkConversation(root, id);
    if (typeof value !== "string" || value.length > 1800) throw new Error("阶段名称太长。");
    const names = value.split(/\r?\n/).map(name => name.trim()).filter(Boolean);
    if (names.length > 20 || names.some(name => name.length > 65) || new Set(names).size !== names.length)
      throw new Error("最多 20 个阶段，名称不可重复，每个名称最多 65 字。");
    const previous = files.stages(state.taskId).current;
    files.saveStages(state.taskId, { names, current: previous && names.includes(previous) ? previous : names[0] });
  });
  handle("selectStage", (root: unknown, id: unknown, name: string) => {
    checkConversation(root, id);
    const stages = files.stages(state.taskId);
    if (!stages.names.includes(name)) throw new Error("找不到这项阶段，请重新选择。");
    files.saveStages(state.taskId, { ...stages, current: name });
  });
  handle("dispatch", (ids: string[], request: unknown, draftTarget?: { root: string; id: string }) => {
    if (!Array.isArray(ids) || ids.length < 1 || ids.length > 10) throw new Error("请选择至少一个职位。");
    const task = current();
    const storage = draftTarget && checkConversation(draftTarget.root, draftTarget.id);
    const attachments = storage?.draft();
    const stage = files.stages(task.id).current;
    const bind = (job: Job): Job => ({ ...job, ...(attachments?.length ? { attachments } : {}), ...(stage ? { stage } : {}) });
    const roles = ids.map(id => {
      const role = roleFor(id);
      if (!role) throw new Error("职位已变更，请重新选择。");
      return role;
    });
    if (roles.some(isConsultant)) {
      if (roles.length !== 1 || !isConsultant(roles[0]))
        throw new Error("Claude 咨询请单独发送。");
      if (workflow.active) throw new Error("请先完成或停止当前一棒，再发起独立咨询。");
      const text = clean(request, consultationLimit);
      const role = { ...roles[0], readOnly: true };
      const id = task.consultation ? task.id : "claude-" + randomUUID().slice(0, 12);
      if (!task.consultation) {
        files.create(id, "Claude 咨询", "独立咨询，仅使用你在每一棒输入的摘要或片段。", true);
      }
      if (task.id !== id) rememberTask(id);
      workflow.dispatch(id, [{ role, text, consultation: true }]);
      return;
    }
    if (task.consultation) throw new Error("这条对话用于 Claude 咨询，请回到原任务继续接力。");
    const text = clean(request, 24_000);
    const jobs = roles.map(role => ({ role, text }));
    if (!lastNoticeView) observeNotice(snapshot());
    workflow.dispatch(task.id, jobs.map(bind));
    if (attachments?.length) {
      try { storage?.clearDraft(); } catch { settingsWarning = "已派活，附件草稿暂未清除。"; }
    }
  });
  handle("change", (id: string, confirm: boolean) => {
    const role = roleFor(id);
    const task = current();
    if (!role || isConsultant(role) !== Boolean(task.consultation))
      throw new Error("请选择符合当前对话用途的职位。");
    const text = task.runs.at(-1)?.job.text;
    if (!text) throw new Error("找不到原始请求。");
    workflow.changeJob(task.id, { role: task.consultation ? { ...role, readOnly: true } : role, text, consultation: task.consultation }, confirm === true);
  });
  handle("removeQueued", (root: unknown, id: unknown, index: number, length: number, role: string) => {
    checkConversation(root, id);
    workflow.removeQueued(current().id, index, length, role);
  });
  handle("next", () => workflow.next(current().id));
  handle("retry", (confirm: boolean) => workflow.retry(current().id, confirm === true));
  handle("stop", () => workflow.stop(current().id));
  handle("reload", () => { lastNoticeView = undefined; workflow.reload(current().id); });
  handle("approval", (key: string, allow: boolean) => workflow.answerApproval(key, allow === true));
  handle("decision", (choice: "continue" | "accept-output" | "stop", note: unknown) => {
    if (!["continue", "accept-output", "stop"].includes(choice)) throw new Error("请选择操作。");
    workflow.decision(current().id, choice, typeof note === "string" ? note.slice(0, 4000) : "");
  });
  handle("codexHistory", (enabled: boolean) => { savePreferences({ ...state, shareCodexHistory: enabled === true }); });
  handle("binary", pickProgram);
  handle("openApp", openApp);
  handle("folder", () => shell.openPath(files.directory(current().id)));
  handle("exportEvents", async (taskId: string) => {
    const task = current();
    if (task.id !== taskId) throw new Error("任务已切换，请重新操作。");
    const text = exportEventText(workflow.log(taskId).read());
    const journal = path.join(files.directory(task.id), ".client");
    const result = await dialog.showSaveDialog(window!, { title: "导出脱敏诊断记录",
      defaultPath: "Loom-诊断-" + taskId + ".jsonl", filters: [{ name: "JSONL", extensions: ["jsonl"] }] });
    if (result.canceled || !result.filePath) return false;
    const destination = path.join(fs.realpathSync(path.dirname(result.filePath)), path.basename(result.filePath));
    if (containsDirectory(journal, destination)) throw new Error("请将诊断副本保存到任务内部状态目录之外。");
    writeAtomic(destination, text);
    return true;
  });
  handle("readArtifact", (taskId: string, name: string): ArtifactDocument => {
    const task = current();
    if (task.id !== taskId) throw new Error("任务已切换，请重新打开产物。");
    const index = task.artifacts.findIndex(artifact => artifact.name === name);
    if (index < 0) throw new Error("找不到这份产物。");
    const item = task.artifacts[index];
    const document = files.inspectArtifact(task.id, item);
    if (!document) throw new Error("产物文件已移走，请在任务卡重新载入。");
    const prior = item.role && item.role !== "existing"
      ? task.artifacts.slice(0, index).findLast(artifact => artifact.role === item.role) : undefined;
    let previous: ArtifactDocument["previous"];
    if (prior) {
      previous = { name: prior.name };
      try { Object.assign(previous, files.inspectArtifact(task.id, prior)); }
      catch { /* The current document is available even when the previous file cannot be read. */ }
    }
    const roleName = task.runs.find(run => run.id === item.run)?.job.role.name ||
      roleFor(item.role)?.name || (item.role === "existing" ? "已有产物" : "职位未记录");
    return { name: item.name, ...document, roleName, characters: [...document.markdown.trim()].length,
      outline: markdownOutline(document.markdown), previous };
  });
  handle("artifact", (name: string, taskId?: string) => {
    const task = current();
    if (taskId !== undefined && task.id !== taskId) throw new Error("任务已切换，请重新操作。");
    const item = task.artifacts.find(artifact => artifact.name === name);
    if (!item || !files.inspectArtifact(task.id, item)) throw new Error("找不到这份产物。");
    shell.showItemInFolder(files.artifactPath(task.id, item.name));
  });
}

function menus() {
  const send = (command: string) => window?.webContents.send("relay:menu", command);
  const template: Electron.MenuItemConstructorOptions[] = [
    { label: productName, submenu: [{ role: "about", label: "关于 Loom" },
      { label: "设置…", accelerator: "Cmd+,", click: () => send("settings") }, { type: "separator" },
      { role: "hide", label: "隐藏 Loom" }, { role: "quit", label: "退出 Loom" }] },
    { label: "文件", submenu: [
      { label: "新建项目…", click: () => send("new-project") },
      { label: "新建对话…", accelerator: "Cmd+N", click: () => send("new-task") },
      { label: "打开项目…", accelerator: "Cmd+O", click: () => send("project") },
      { label: "管理当前项目…", click: () => send("project-options") },
      { label: "打开示例项目", click: () => send("demo") },
      { label: "重新载入任务", accelerator: "Cmd+R", click: () => send("reload") },
      { type: "separator" }, { role: "close", label: "关闭窗口" }] },
    { label: "编辑", submenu: [{ role: "undo" }, { role: "redo" }, { type: "separator" }, { role: "cut" },
      { role: "copy" }, { role: "paste" }, { role: "selectAll" }] },
    { label: "显示", submenu: [
      { label: "命令面板…", accelerator: "Cmd+K", click: () => send("command-palette") },
      { type: "separator" }, { label: "仪表盘", accelerator: "Cmd+1", click: () => send("dashboard") },
      { label: "对话", accelerator: "Cmd+2", click: () => send("tasks") },
      { label: "职位", accelerator: "Cmd+3", click: () => send("roles") }, { type: "separator" },
      { label: "切换项目栏", click: () => send("toggle-sidebar") },
      { label: "切换任务详情", click: () => send("toggle-inspector") }, { type: "separator" }, { role: "resetZoom" },
      { role: "zoomIn" }, { role: "zoomOut" }, { role: "togglefullscreen" }] },
    { label: "窗口", submenu: [{ role: "minimize", label: "最小化" }, { role: "zoom", label: "缩放" }] },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function applyTheme() {
  nativeTheme.themeSource = settingsFor(state).theme;
}

function windowBackground() {
  return nativeTheme.shouldUseDarkColors ? "#11151C" : "#EEF2F7";
}

function createWindow() {
  window = new BrowserWindow({
    title: productName, titleBarStyle: "hiddenInset", trafficLightPosition: { x: 76, y: 20 },
    width: 1260, height: 810, minWidth: 825, minHeight: 600, show: false,
    backgroundColor: windowBackground(),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"), sandbox: true, contextIsolation: true,
      nodeIntegration: false, spellcheck: false,
    },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", event => event.preventDefault());
  window.webContents.session.setPermissionRequestHandler((_web, _permission, callback) => callback(false));
  const created = window;
  window.once("ready-to-show", () => {
    created.setBackgroundColor(windowBackground());
    created.show();
  });
  window.on("close", () => workflow.close());
  window.on("closed", () => { window = null; });
  void window.loadFile(path.resolve(__dirname, "../ui/index.html"));
}

function seedDemo() {
  const root = path.join(app.getPath("userData"), "demo-project");
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  const demo = new TaskFiles(root);
  const seeded = path.join(root, ".relay-demo-seeded");
  if (!fs.existsSync(seeded) && !fs.existsSync(path.join(demo.tasks, "demo-task"))) {
    demo.create("demo-task", "社区图书角试运行",
      "为社区图书角写一份周末试运行方案，只使用以下示例事实。\n\n" +
      "- 试运行安排为周六 10:00–12:00。\n- 有两名志愿者和 30 本书。\n" +
      "- 一名志愿者负责登记和提醒归还，另一名负责摆放图书和解答现场问题。\n" +
      "- 现场借阅只登记书名和归还日期。所有书应在试运行当天 12:00 前归还。\n" +
      "- 正式开放时间尚未确定，写成后续待确认事项即可。\n" +
      "- 验收要求是居民看得懂如何借阅，志愿者看得懂各自的任务。\n\n" +
      "调研员核对已知事项和待确认项，项目经理据此写初稿，核查员检查初稿是否符合材料。");
  }
  if (!fs.existsSync(seeded)) writeAtomic(seeded, "1\n", true);
  return fs.realpathSync(root);
}

if (!app.requestSingleInstanceLock()) app.exit(0);
else {
  app.on("second-instance", () => { if (window?.isMinimized()) window.restore(); window?.focus(); });
  void app.whenReady().then(() => {
    fs.mkdirSync(app.getPath("userData"), { recursive: true, mode: 0o700 });
    preferenceFile = path.join(app.getPath("userData"), "relay-settings.json");
    demoRoot = seedDemo();
    const loaded = loadPreferences(preferenceFile, demoRoot);
    state = loaded.preferences;
    settingsWarning = loaded.warning;
    unreadablePreferences = !!loaded.warning;
    applyTheme();
    const settings = settingsFor(state);
    const last = state.lastProject;
    if (settings.openOnLaunch === "last" && last && fs.existsSync(last.root)) {
      try { openProject(last.root, last.taskId); }
      catch { openProject(demoRoot); }
    } else openProject(demoRoot);
    nativeTheme.on("updated", () => {
      window?.setBackgroundColor(windowBackground());
      publish();
    });
    register();
    menus();
    createWindow();
  });
  app.on("activate", () => { if (!window && workflow) createWindow(); });
  app.on("before-quit", () => workflow?.close());
}

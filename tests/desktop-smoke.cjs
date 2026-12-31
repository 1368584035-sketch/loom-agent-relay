const assert = require("node:assert/strict");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { setTimeout: wait } = require("node:timers/promises");

const simulate = process.argv.includes("--simulate");
const checkSettings = process.argv.includes("--settings");
if (checkSettings && !simulate) throw new Error("Use --simulate with --settings.");
const roundFour = process.argv.includes("--round-four");
const roundFive = process.argv.includes("--round-five");
const roundSix = process.argv.includes("--round-six");
const projectCreation = process.argv.includes("--project-creation");
const rowDeletion = process.argv.includes("--row-deletion");
const panelLayout = process.argv.includes("--panels");
const benchmark = process.argv.includes("--benchmark");
if ((roundFour || roundFive || roundSix || projectCreation || rowDeletion || panelLayout || benchmark) && !simulate) throw new Error("Use --simulate with desktop QA.");
const manageProject = process.argv.includes("--management");
const fromProfile = process.argv.find(argument => argument.startsWith("--resume-profile="));
const profile = fromProfile ? path.resolve(fromProfile.slice(17)) : fs.mkdtempSync(path.join(os.tmpdir(), "relay-desktop-"));
const bundle = process.env.RELAY_BUNDLE || path.resolve(__dirname, "../build/Loom.app");
const sample = path.join(profile, "demo-project/tasks/demo-task");
let target = sample;
const screenshotDirectory = process.env.RELAY_SCREENSHOTS;
const preferencesFile = path.join(profile, "relay-settings.json");
const managementRoot = manageProject ? fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "relay-project-actions-"))) : "";
if (manageProject) {
  const { TaskFiles } = require("../dist/files");
  const { defaultRoles } = require("../dist/types");
  new TaskFiles(managementRoot).create("scratch", "可回收的验收任务", "临时验收材料");
  fs.writeFileSync(path.join(managementRoot, "test-marker.txt"), "temporary project");
  fs.writeFileSync(preferencesFile, JSON.stringify({
    root: managementRoot, taskId: "scratch", roles: defaultRoles, binaries: {}, manualClaude: false,
  }));
}


const COPY_SAMPLE = 'printf "%s" "<b>&=="\nnext line\n';
const settingsFixture = checkSettings ? prepareSettingsFixture() : undefined;
if (roundFive || roundSix) prepareDashboardFixture();
const deletionFixture = rowDeletion ? prepareDeletionFixture() : undefined;

function prepareDeletionFixture() {
  const { TaskFiles } = require("../dist/files");
  const { defaultRoles } = require("../dist/types");
  const workspace = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "relay-deletion-qa-")));
  const roots = ["a", "b", "c"].map(name => path.join(workspace, name, "同名项目"));
  for (const [index, root] of roots.entries()) {
    const files = new TaskFiles(root);
    files.create("shared-id", "同名对话", "项目 " + (index + 1) + " 的独立内容。");
    files.create("keep", "保留的对话", "用来验证其他数据仍在。");
  }
  const projects = roots.map(root => ({ root, taskId: "shared-id" }));
  fs.writeFileSync(preferencesFile, JSON.stringify({ ...projects[0], lastProject: projects[0], projects, roles: defaultRoles, binaries: {} }));
  return roots;
}

function prepareDashboardFixture() {
  const { TaskFiles, hash } = require("../dist/files");
  const { defaultRoles } = require("../dist/types");
  const root = path.dirname(path.dirname(sample));
  const files = new TaskFiles(root);
  const codes = ["research", "lead", "review", "final", "build"];
  const sections = [
    "读者可以在周末下午登记借阅，每次借两本书。还书点设在社区服务台。",
    "试运行保留原来的值班时间。儿童读物与成人读物分区，登记表记录书名、借出日期和约定归还日。",
    "先把低龄绘本放在下层书架，图书清单标出适读年龄，并请第一班志愿者核对。",
    "试运行只收集与借还相关的信息。值班结束后把登记表归还服务台。",
    "把未贴标签的书放入待查区，避免同名图书借出后无法核对。",
    "服务台准备一张活动时间表，联合社区公告栏校验现场与线上时间。",
    "志愿者交班时共同点收已归还的图书，账面与实物不一致时记录书名。",
    "读者有关于开放时间的反馈时，先记录建议及可参加的时段，下一轮再统一核对。",
    "图书清单分为现有藏书与待入库两部分，每周核对一次更新记录。",
    "试运行结束时统计借阅数量、按时归还数量及常见提问，留作下一次筹备会材料。",
    "班次变更需要由当天负责人确认，更新服务台和活动群内面向读者的时间表。",
    "把值班记录与当日任务交给接班人员，保留待处理事项和可以联系的负责人。",
  ];
  const seeds = [
    { id: "demo-task", title: "社区图书角试运行", phase: "done", runs: 5, detail: "调研、方案和执行验收均已交付。" },
    { id: "material-review", title: "绘本活动材料核对", phase: "handoff", runs: 3, detail: "初稿和核对意见已交付，待确认定稿。" },
    { id: "site-review", title: "读者反馈整理", phase: "done", runs: 4, detail: "已归档读者反馈及后续建议。" },
    { id: "new-conversation", title: "下一期志愿者安排", phase: "ready", runs: 0, detail: "等待派活。" },
    { id: "consultation", title: "Claude · 导览文字咨询", phase: "ready", runs: 0, detail: "独立咨询。", consultation: true },
  ];
  for (const [sequence, seed] of seeds.entries()) {
    const task = files.create(seed.id, seed.title,
      "为社区居民整理活动时间、图书角借还流程和可复核的交接材料。", seed.consultation);
    task.phase = seed.phase;
    task.detail = seed.detail;
    for (let index = 0; index < seed.runs; index++) {
      const role = defaultRoles.find(role => role.id === codes[index]);
      const name = "0" + (index + 1) + "-示例交接.md";
      const length = 2 + (index * 7 + sequence * 3) % (sections.length - 1);
      const code = roundSix && index === 1 ? "\n\n保留正文选区与代码横向滚动位置。\n\n```text\n" + "样本-".repeat(120) + "\n```" : "";
      const output = "## 已核对的交接事项\n\n" +
        sections.slice(0, length).map(line => "- " + line).join("\n") + code;
      const run = { id: seed.id + "-" + index, job: { role, text: "按要求完成这棒，并把记录交给下一个职位。" },
        phase: "done", attempt: 1, started: new Date(Date.UTC(2026, 11, 4, index, sequence)).toISOString(),
        output, actualModel: role.model, artifact: name, activity: [], context: { used: 22768, size: 128000 } };
      task.runs.push(run);
      task.artifacts.push({ name, run: run.id, role: role.id, hash: hash(output.trim() + "\n") });
      fs.writeFileSync(path.join(files.directory(task.id), name), output.trim() + "\n");
    }
    if (task.phase === "handoff") task.queue = [{ role: defaultRoles.find(role => role.id === "final"), text: "请定稿" }];
    files.save(task);
  }
  const empty = path.join(profile, "空项目");
  new TaskFiles(empty);
  fs.writeFileSync(preferencesFile, JSON.stringify({ root, taskId: "demo-task", roles: defaultRoles,
    binaries: { codex: process.execPath }, theme: "light", projects: [{ root: empty, taskId: "" }] }));
}

function prepareSettingsFixture() {
  const { TaskFiles } = require("../dist/files");
  const { defaultRoles } = require("../dist/types");
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "relay-settings-fixture-"));
  const root = fs.realpathSync(path.join(fixture, "."));
  const real = path.join(root, "project");
  fs.mkdirSync(real);
  const files = new TaskFiles(real);
  const reference = fs.readFileSync(path.resolve(__dirname, "../../tasks/02-第二轮优化/01-gemini-research.md"), "utf8");
  files.create("scratch", "第二轮验收样本", reference +
    '\n\n<script>MARKER</script> ![外链](https://example.invalid/a.jpg) [网页](https://example.invalid) <br>\n' +
    '\n| 第一列 | 第二列 |\n| --- | --- |\n| left\\|right | `with|code` |\n\n```sh\n' + COPY_SAMPLE + '```\n');
  const missing = path.join(root, "absent", "agy");
  const codex = path.join(root, "fixture-codex");
  const mode = path.join(root, "mode");
  const calls = path.join(root, "requests");
  fs.writeFileSync(mode, "first");
  fs.writeFileSync(calls, "");
  const script = path.join(root, "codex.cjs");
  fs.writeFileSync(script, `
    const fs = require("node:fs");
    const mode = fs.readFileSync(${JSON.stringify(mode)}, "utf8");
    if (process.argv.includes("--version")) {
      if (mode === "broken-version") process.exit(1);
      console.log("codex-cli 99.7.5");
      process.exit(0);
    }
    require("node:readline").createInterface({ input: process.stdin }).on("line", line => {
      const { id, method } = JSON.parse(line);
      fs.appendFileSync(${JSON.stringify(calls)}, method + "\\n");
      if (method === "initialize") console.log(JSON.stringify({ id, result: {} }));
      if (method !== "model/list") return;
      if (mode === "error") console.log(JSON.stringify({ id, error: {code: 401, message: "auth_required"} }));
      else setTimeout(() => console.log(JSON.stringify({ id, result: {data: [{ id: "gpt-fixture-" + mode }]}})),
        mode === "slow" ? 900 : 0);
    });
  `);
  const quote = value => "'" + value.replaceAll("'", "'\"'\"'") + "'";
  fs.writeFileSync(codex,'#!/bin/sh\nexec ' + quote(process.execPath) + " " + quote(script) + ' "$@"\n',{ mode: 0o700 });
  fs.writeFileSync(preferencesFile, JSON.stringify({
    root: real, taskId: "scratch", roles: defaultRoles.map((role, index) => index === 1 ? { ...role, effort: "high" } : role),
    binaries: { codex, agy: missing }, manualClaude: false, unrecognized: { retained: true }, theme: "light", density: "corrupt",
  }));
  return { missing, mode, calls };
}

async function availablePort() {
  const server = net.createServer();
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  server.close();
  return port;
}

async function until(action, label, timeout = 30_000) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    try { const result = await action(); if (result) return result; }
    catch (error) { last = error; }
    await wait(160);
  }
  throw new Error(label + (last ? " · " + last.message : ""));
}

async function open() {
  const port = await availablePort();
  const inspectorPort = roundFour || roundFive || roundSix || projectCreation || rowDeletion || panelLayout || benchmark ? await availablePort() : undefined;
  execFileSync("/usr/bin/open", ["-n", bundle, "--args", "--qa-profile=" + profile,
    "--remote-debugging-port=" + port, "--remote-debugging-address=127.0.0.1",
    ...(inspectorPort ? ["--inspect=127.0.0.1:" + inspectorPort] : []), ...(simulate ? ["--simulate"] : [])]);
  const page = await until(async () => {
    const tabs = await (await fetch("http://127.0.0.1:" + port + "/json/list")).json();
    return tabs.find(tab => tab.type === "page" && tab.url.includes("index.html"));
  }, "could not launch packaged Electron through Launch Services");
  const client = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    client.addEventListener("open", resolve, { once: true });
    client.addEventListener("error", reject, { once: true });
  });
  let id = 0;
  const pending = new Map();
  const exceptions = [];
  client.addEventListener("message", event => {
    const response = JSON.parse(event.data);
    if (response.method === "Runtime.exceptionThrown") exceptions.push(response.params.exceptionDetails.text);
    const callback = pending.get(response.id);
    if (callback) { pending.delete(response.id); callback(response); }
  });
  async function cdp(method, params) {
    const key = ++id;
    const response = await Promise.race([
      new Promise(resolve => { pending.set(key, resolve); client.send(JSON.stringify({ id: key, method, params })); }),
      wait(7_000).then(() => ({ error: { message: method + " timed out" } })),
    ]);
    if (response.error) throw new Error(response.error.message);
    return response.result;
  }
  const js = async expression => {
    const result = await cdp("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  };
  await cdp("Runtime.enable");
  try { await until(() => js('document.querySelector("#task-view:not([hidden]) #transcript h1, #dashboard-view:not([hidden]) h1")?.textContent'), "application view not visible"); }
  catch (error) { client.close(); throw error; }
  async function shot(name) {
    if (!screenshotDirectory) return;
    fs.mkdirSync(screenshotDirectory, { recursive: true });
    const result = await cdp("Page.captureScreenshot", { format: "png", fromSurface: true });
    fs.writeFileSync(path.join(screenshotDirectory, name), Buffer.from(result.data, "base64"));
  }
  const click = selector => js("(() => { const button = document.querySelector(" + JSON.stringify(selector) +
    "); if (!button || button.disabled) return false; button.click(); return true; })()");
  const input = (selector, value) => js("(() => { const field = document.querySelector(" + JSON.stringify(selector) +
    "); field.value = " + JSON.stringify(value) + "; field.dispatchEvent(new Event('input', {bubbles:true})); })()");
  const select = (selector, value) => js("(() => { const field = document.querySelector(" + JSON.stringify(selector) +
    "); field.value = " + JSON.stringify(value) + "; field.dispatchEvent(new Event('change', {bubbles:true})); })()");
  const main = inspectorPort ? await openMain(inspectorPort) : undefined;
  const close = async () => {
    main?.close();
    await cdp("Browser.close").catch(() => undefined);
    client.close();
  };
  const key = async (key, extra = {}) => {
    const code = extra.code || key;
    const windowsVirtualKeyCode = { Enter: 13, Escape: 27, ArrowLeft: 37, ArrowRight: 39, ArrowDown: 40, ArrowUp: 38, Tab: 9,
      "1": 49, "2": 50, "3": 51, ",": 188, k: 75, K: 75 }[key];
    for (const type of ["keyDown", "keyUp"])
      await cdp("Input.dispatchKeyEvent", { key, code, windowsVirtualKeyCode, ...extra, type });
  };
  const size = (width, height) => cdp("Emulation.setDeviceMetricsOverride", {
    width, height, deviceScaleFactor: 2, mobile: false,
  });
  const media = features => cdp("Emulation.setEmulatedMedia", { features });
  const mouse = (type, x, y, params = {}) => cdp("Input.dispatchMouseEvent", { type, x, y, ...params });
  return { js, click, input, select, key, shot, size, media, mouse, close, exceptions, main: main?.evaluate };
}

async function openMain(port) {
  const target = await until(async () => {
    const list = await (await fetch("http://127.0.0.1:" + port + "/json/list")).json();
    return list.find(item => item.webSocketDebuggerUrl);
  }, "could not attach the main-process QA inspector");
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });
  let count = 0;
  const pending = new Map();
  socket.addEventListener("message", event => {
    const response = JSON.parse(event.data);
    const callback = pending.get(response.id);
    if (callback) { pending.delete(response.id); callback(response); }
  });
  return {
    close: () => socket.close(),
    evaluate: async expression => {
      const id = ++count;
      const response = await Promise.race([
        new Promise(resolve => {
          pending.set(id, resolve);
          socket.send(JSON.stringify({ id, method: "Runtime.evaluate", params: { expression, returnByValue: true } }));
        }),
        wait(7000).then(() => ({ error: { message: "main inspection timed out" } })),
      ]);
      if (response.error || response.result.exceptionDetails)
        throw new Error(response.error?.message || response.result.exceptionDetails.exception?.description);
      return response.result.result.value;
    },
  };
}

async function streamBenchmark(app) {
  const injected = await app.main(`(() => {
    const local = process.mainModule.require.bind(process.mainModule);
    const { BrowserWindow, app } = local("electron");
    const fs = local("node:fs");
    const path = local("node:path");
    const workflow = local("./workflow");
    const stats = globalThis.relayQA = { version: app.getVersion(), scans: 0, snapshots: 0, deltas: 0, chunks: 0 };
    const readdir = fs.readdirSync;
    fs.readdirSync = function (directory, options) {
      if (typeof directory === "string" && path.basename(directory) === "tasks" && options?.withFileTypes) stats.scans++;
      return readdir.apply(this, arguments);
    };
    const web = BrowserWindow.getAllWindows()[0].webContents;
    const send = web.send.bind(web);
    web.send = function (channel, payload) {
      if (channel === "relay:update") stats.snapshots++;
      if (channel === "relay:stream" && payload.kind === "delta") stats.deltas++;
      return send(channel, payload);
    };
    workflow.simulate = async (run, hooks) => {
      hooks.tracked({ actualModel: run.job.role.model, sent: true });
      hooks.activity("读取了交接材料");
      const part = "样本正文包含清晰条目、可查来源和可核对的交接条件。\\n\\n";
      for (let index = 0; index < 120; index++) {
        stats.chunks++;
        hooks.delta(part);
        await new Promise(resolve => setTimeout(resolve, 22));
      }
      return part.repeat(120);
    };
    return true;
  })()`);
  assert.equal(injected, true);
  assert.equal(await app.js('relay.call("demo").then(reply => reply.ok)'), true);
  await wait(300);
  const before = await app.main("relayQA");
  assert.equal(await app.js('relay.call("dispatch", ["lead"], "隔离流式基准").then(reply => reply.ok)'), true);
  await until(() => taskState().phase === "done", "benchmark result was not committed");
  await wait(240);
  const after = await app.main("relayQA");
  const result = { version: after.version };
  for (const key of ["chunks", "deltas", "scans", "snapshots"]) result[key] = after[key] - before[key];
  assert.equal(result.chunks, 120);
  if (result.version === "0.4.0" || result.version === "0.4.1" || result.version === "0.5.0") {
    assert.equal(result.deltas, result.chunks);
    assert.ok(result.scans <= 8, JSON.stringify(result));
  }
  console.log(JSON.stringify(result));
}

async function projectCreationSmoke(app, reopen) {
  const root = fs.realpathSync(profile);
  const parentA = fs.mkdtempSync(path.join(root, "folder-a-"));
  const parentB = fs.mkdtempSync(path.join(root, "folder-b-"));
  const a = path.join(parentA, "未命名项目");
  const b = path.join(parentB, "未命名项目");
  const blocked = path.join(parentB, "保存失败");
  const upper = '.sidebar-section-head [data-action="new-project"]';
  const row = (action, root) => '#task-list [data-action="' + action + '"][data-root=' + JSON.stringify(root) + ']';
  const prefs = () => JSON.parse(fs.readFileSync(preferencesFile, "utf8"));
  const pick = filePath => app.main("globalThis.qaProjectChoice = " + JSON.stringify({ filePath, canceled: !filePath }) + "; true");
  const active = () => app.js('relay.call("snapshot").then(reply => ({ root: reply.view.root, task: reply.view.task?.title }))');
  await app.main(`(() => {
    const { app, dialog, BrowserWindow } = process.mainModule.require("electron");
    const save = dialog.showSaveDialog.bind(dialog);
    app.setPath("documents", ${JSON.stringify(parentA)});
    dialog.showSaveDialog = (win, options) => {
      globalThis.qaProjectPicker = options;
      return globalThis.qaProjectChoice ? Promise.resolve(globalThis.qaProjectChoice) : save(win, options);
    };
    BrowserWindow.getAllWindows()[0].focus();
    return true;
  })()`);
  assert.equal(await app.js('document.querySelector(".sidebar-section-head button").getAttribute("aria-label")'), "新建项目");
  if (!process.env.RELAY_NATIVE_PROJECT_CONFIRM) await pick(a);
  assert.ok(await app.click(upper));
  if (process.env.RELAY_NATIVE_PROJECT_CONFIRM) {
    const pid = await app.main("process.pid");
    await until(() => app.main("Boolean(globalThis.qaProjectPicker)"), "native project dialog did not open");
    await wait(450);
    execFileSync(process.env.RELAY_NATIVE_PROJECT_CONFIRM, [String(pid)]);
  }
  await until(() => prefs().root === a && fs.existsSync(path.join(a, "tasks")), "project A was not created");
  assert.equal(await app.main("qaProjectPicker.nameFieldLabel"), "项目名称");
  assert.equal(await app.main("qaProjectPicker.defaultPath"), a);
  await until(() => app.js('!document.querySelector("#dashboard-view").hidden'), "new project did not open its dashboard");
  await pick(b);
  await app.click(upper);
  await until(() => prefs().root === b && fs.existsSync(path.join(b, "tasks")), "project B was not created");

  // Each button follows its own row even when the other project is active and the names are identical.
  const create = async (root, description) => {
    assert.ok(await app.click(row("new-task", root)));
    assert.equal(await app.js('document.querySelector("#dialog .project-location").textContent'), root);
    await app.input('#dialog [name="title"]', "同名对话");
    await app.input('#dialog [name="description"]', description);
    await app.click('#dialog [type="submit"]');
    await until(() => prefs().root === root && !!prefs().taskId, "conversation was not saved to the selected project");
    await until(() => app.js('!document.querySelector("#dialog").open'), "conversation dialog did not close");
    const id = prefs().taskId;
    assert.deepEqual(fs.readdirSync(path.join(root, "tasks")), [id]);
    assert.ok(fs.readFileSync(path.join(root, "tasks", id, "00-brief.md"), "utf8").includes(description));
    return id;
  };
  const idA = await create(a, "归属项目 A");
  const idB = await create(b, "归属项目 B");
  assert.notEqual(idA, idB);
  assert.ok(!fs.existsSync(path.join(a, "tasks", idB)) && !fs.existsSync(path.join(b, "tasks", idA)));
  assert.deepEqual(prefs().projects.map(project => project.root).sort(), [a, b].sort());

  await pick("");
  await app.click(upper);
  await wait(250);
  assert.equal(prefs().root, b);
  await pick(a);
  await app.click(upper);
  await until(() => app.js('document.querySelector("#toast").textContent.includes("同名")'), "same-folder error missing");
  assert.equal(prefs().root, b);
  assert.ok(fs.existsSync(path.join(a, "tasks", idA, "00-brief.md")));
  await app.main(`(() => {
    const files = process.mainModule.require("./files");
    const write = files.writeJson;
    files.writeJson = (destination, value) => {
      if (value.root === ${JSON.stringify(blocked)}) throw new Error("模拟保存位置失败");
      return write(destination, value);
    };
    return true;
  })()`);
  await pick(blocked);
  await app.click(upper);
  await until(() => app.js('document.querySelector("#toast").textContent.includes("模拟保存位置失败")'), "settings error missing");
  assert.equal(fs.existsSync(blocked), false);
  assert.deepEqual(await active(), { root: b, task: "同名对话" });
  assert.deepEqual(app.exceptions, []);

  app = await reopen(app);
  assert.deepEqual(await active(), { root: b, task: "同名对话" });
  assert.ok(await app.click(row("project", a)));
  await until(() => prefs().root === a && prefs().taskId === idA, "project A did not restore its own conversation");
  assert.ok(await app.click(row("project", b)));
  await until(() => prefs().root === b && prefs().taskId === idB, "project B did not restore its own conversation");
  assert.equal(await app.js('document.querySelectorAll(".project-name-button[aria-current=true]").length'), 1);
  assert.deepEqual(app.exceptions, []);
  await app.shot("项目与对话入口.png");
  console.log("project creation: correct upper control, separate folders and cancellation verified" +
    (process.env.RELAY_NATIVE_PROJECT_CONFIRM ? " with a confirmed native save dialog" : " with an isolated picker fixture"));
  console.log("project routing: same-name projects and conversations stayed separate and reopened at their own paths");
  console.log("project safety: collision preserved existing data and failed registration rolled back the empty folder");
  return app;
}

async function rowDeletionSmoke(app, reopen) {
  const [a, b, c] = deletionFixture;
  const row = (action, root, id) => '#task-list [data-action="' + action + '"][data-root=' +
    JSON.stringify(root) + ']' + (id ? '[data-value=' + JSON.stringify(id) + ']' : "");
  const dialog = action => '#dialog [data-action="' + action + '"]';
  const displayedPath = () => app.js('document.querySelector("#dialog .project-location").textContent');
  const brief = (root, id) => path.join(root, "tasks", id, "00-brief.md");
  const preferences = () => JSON.parse(fs.readFileSync(preferencesFile, "utf8"));
  const pathB = path.join(b, "tasks", "shared-id");
  await app.main('process.mainModule.require("electron").BrowserWindow.getAllWindows()[0].setSize(825,600); true');
  await until(() => app.js('innerWidth === 825 && innerHeight === 600'), "minimum window missing");
  assert.ok(await app.click(row("toggle-project", b)));
  assert.ok(await app.js('document.querySelector("#task-list").scrollWidth === document.querySelector("#task-list").clientWidth'));
  await app.shot("项目与对话删除入口.png");

  await app.input("#request", "保留当前项目草稿");
  assert.ok(await app.click(row("task-trash", b, "shared-id")));
  assert.equal(await displayedPath(), pathB);
  await app.shot("确认对话删除.png");
  assert.ok(await app.click(dialog("close-dialog")));
  assert.ok(fs.existsSync(brief(b, "shared-id")));

  assert.ok(await app.click(row("task-trash", b, "shared-id")));
  assert.ok(await app.click(dialog("confirm-task-trash")));
  await until(() => !fs.existsSync(pathB), "background conversation was not moved to Trash");
  await until(() => app.js('!document.querySelector("#dialog").open'), "conversation confirmation did not close");
  assert.ok(fs.existsSync(brief(a, "shared-id")) && fs.existsSync(brief(b, "keep")));
  assert.equal(preferences().root, a);
  assert.equal(preferences().taskId, "shared-id");

  assert.ok(await app.click(row("delete-project", b)));
  assert.equal(await displayedPath(), b);
  assert.ok(await app.click(dialog("project-remove")));
  await until(() => !preferences().projects.some(project => project.root === b), "project B was not removed from list");
  await until(() => app.js('!document.querySelector("#dialog").open'), "project removal dialog remained open");
  assert.ok(fs.existsSync(brief(b, "keep")));
  assert.ok(await app.click(row("delete-project", c)));
  assert.equal(await displayedPath(), c);
  await app.shot("项目删除选项.png");
  assert.ok(await app.click(dialog("project-trash")));
  assert.equal(await displayedPath(), c);
  assert.ok(await app.click(dialog("confirm-project-trash")));
  await until(() => !fs.existsSync(c) && !preferences().projects.some(project => project.root === c), "project C was not moved to Trash");
  await until(() => app.js('!document.querySelector("#dialog").open'), "project confirmation did not close");
  assert.ok(fs.existsSync(brief(a, "shared-id")) && fs.existsSync(brief(b, "keep")));
  assert.equal(preferences().root, a);
  assert.equal(await app.js('document.querySelector("#request").value'), "保留当前项目草稿");
  assert.deepEqual(app.exceptions, []);

  app = await reopen(app);
  assert.equal(preferences().root, a);
  assert.deepEqual(preferences().projects, [{ root: a, taskId: "shared-id" }]);
  assert.ok(await app.js('document.querySelector("#transcript h1").textContent === "同名对话"'));
  assert.deepEqual(app.exceptions, []);
  console.log("row deletion: exact path, cancellation, native Trash and list-only removal passed");
  console.log("project isolation: background operations preserved the current task, draft and unrelated folders");
  console.log("restart: retained project restored and removed projects stayed out of the list");
  return app;
}

async function panelLayoutSmoke(app, reopen) {
  await app.media([{ name: "prefers-reduced-motion", value: "no-preference" }]);
  const width = (selector) => app.js('document.querySelector(' + JSON.stringify(selector) + ').getBoundingClientRect().width');
  const left = () => width("#project-sidebar");
  const right = () => width("#inspector");
  const prefs = () => JSON.parse(fs.readFileSync(preferencesFile, "utf8")).panels;
  const resize = async (width, height) => {
    await app.main(`process.mainModule.require("electron").BrowserWindow.getAllWindows()[0].setSize(${width}, ${height}); true`);
    await until(() => app.js(`innerWidth === ${width} && innerHeight === ${height}`), "native resize did not settle");
  };
  const mouseAtSplitter = async (name, delta, verify, cancel = false) => {
    const bounds = await app.js(`document.querySelector("#${name}-splitter").getBoundingClientRect().toJSON()`);
    const x = Math.round(bounds.x + bounds.width / 2);
    const y = Math.round(bounds.y + bounds.height / 2);
    await app.mouse("mouseMoved", x, y);
    await app.mouse("mousePressed", x, y, { button: "left", buttons: 1, clickCount: 1 });
    await app.mouse("mouseMoved", x + delta, y, { button: "left", buttons: 1 });
    try { await until(verify, "panel did not track pointer before release", 4000); }
    catch (error) {
      const state = await app.js(`({
        hit: document.elementFromPoint(${x}, ${y})?.className,
        dragging: document.querySelector("#layout").hasAttribute("data-panel-dragging"),
        width: document.querySelector("#${name}-splitter").getAttribute("aria-valuenow")
      })`);
      throw new Error(error.message + ": " + JSON.stringify({ name, bounds, state }), { cause: error });
    }
    if (cancel) await app.key("Escape");
    await app.mouse("mouseReleased", x + delta, y, { button: "left", buttons: 0, clickCount: 1 });
  };
  const toggle = name => app.click('[data-action="toggle-' + name + '"]');
  await resize(1180, 704);
  assert.equal(await left(), 240);
  assert.equal(await right(), 272);
  await mouseAtSplitter("sidebar", 100, async () => await left() === 340);
  await until(() => prefs()?.sidebar.width === 340, "left width was not saved");
  await mouseAtSplitter("inspector", -104, async () => await right() === 376);
  await until(() => prefs()?.inspector.width === 376, "right width was not saved");
  assert.equal(await left(), 340);
  await mouseAtSplitter("sidebar", -40, async () => await left() === 300, true);
  await until(async () => await left() === 340, "Escape did not restore the drag start");
  assert.equal(prefs().sidebar.width, 340);
  await app.shot("两栏宽度调整.png");

  assert.ok(await toggle("sidebar"));
  assert.ok(await toggle("inspector"));
  await until(() => prefs()?.sidebar.visible === false && prefs()?.inspector.visible === false, "collapse was not persisted");
  await until(async () => await left() === 0 && await right() === 0, "collapsed layout did not settle");
  assert.equal(await width(".main"), 1116);
  assert.ok(await app.js('document.querySelector("[data-action=toggle-sidebar]").getBoundingClientRect().left >= 152'));
  assert.deepEqual(await app.main('process.mainModule.require("electron").BrowserWindow.getAllWindows()[0].getWindowButtonPosition()'), { x: 76, y: 20 });
  await app.shot("收起两侧栏.png");
  assert.deepEqual(app.exceptions, []);
  app = await reopen(app);
  await app.media([{ name: "prefers-reduced-motion", value: "no-preference" }]);
  await resize(1180, 704);
  assert.equal(await left(), 0);
  assert.equal(await right(), 0);
  assert.ok(await toggle("inspector"));
  assert.ok(await toggle("sidebar"));
  await until(async () => await left() === 340 && await right() === 376, "reopened widths were not restored");

  await resize(825, 600);
  assert.equal(await left(), 180);
  assert.equal(await right(), 196);
  assert.equal(await width(".main"), 385);
  assert.ok(await app.js('[...document.querySelectorAll(".layout, .sidebar, .main, #history, .inspector")].every(node => node.scrollWidth <= node.clientWidth + 1)'));
  assert.equal(prefs().sidebar.width, 340);
  assert.equal(prefs().inspector.width, 376);
  await app.shot("两栏最小窗口.png");
  await wait(180);
  const dragToCollapse = async (name, delta, minWidth) => {
    await app.js(`document.addEventListener('pointerup', () => {
      window.panelReleaseFrames = document.querySelector('#layout').getAnimations()[0]?.effect.getKeyframes();
    }, { once: true })`);
    await mouseAtSplitter(name, delta, () => app.js(`document.querySelector('#${name}-splitter').hasAttribute('data-collapse') &&
      document.querySelector('#layout').getAnimations().length === 0`));
    const frames = await app.js('window.panelReleaseFrames');
    assert.deepEqual(frames?.map(item => item[`--panel-${name}`]), [minWidth + "px", "0px"]);
  };
  await dragToCollapse("sidebar", -60, 180);
  await until(() => prefs().sidebar.visible === false, "drag-to-collapse was not persisted");
  await until(async () => await left() === 0, "left drag collapse did not settle");
  assert.equal(prefs().sidebar.width, 340);
  assert.ok(await toggle("sidebar"));
  await until(async () => await left() === 180 && await right() === 196, "left panel did not return at minimum size");
  await dragToCollapse("inspector", 60, 196);
  await until(() => prefs().inspector.visible === false, "right drag-to-collapse was not persisted");
  await until(async () => await right() === 0, "right drag collapse did not settle");
  assert.equal(prefs().inspector.width, 376);
  await resize(1180, 704);
  assert.ok(await toggle("inspector"));
  await until(async () => await left() === 340 && await right() === 376, "larger window did not restore requested widths");
  await app.js('document.querySelector("#inspector-splitter").focus()');
  await app.key("ArrowLeft");
  await until(() => prefs().inspector.width === 384, "keyboard resize did not persist");
  const splitter = await app.js('document.querySelector("#inspector-splitter").getBoundingClientRect().toJSON()');
  const x = Math.round(splitter.x + splitter.width / 2);
  const y = Math.round(splitter.y + splitter.height / 2);
  for (const clickCount of [1, 2]) {
    await app.mouse("mousePressed", x, y, { button: "left", buttons: 1, clickCount });
    await app.mouse("mouseReleased", x, y, { button: "left", buttons: 0, clickCount });
  }
  await until(() => prefs().inspector.width === undefined, "double click did not reset the width");
  assert.equal(await right(), 272);

  await wait(180);
  const frame = (name, time) => app.js(`(() => {
    const selected = ${JSON.stringify(name)};
    const slot = document.querySelector('#' + selected + '-slot');
    const panel = slot.firstElementChild;
    const splitter = document.querySelector('#' + selected + '-splitter');
    const layout = document.querySelector('#layout');
    const dimensions = () => ({
      width: slot.getBoundingClientRect().width, content: panel.getBoundingClientRect().width,
      main: document.querySelector('.main').getBoundingClientRect().width,
      toolbar: document.querySelector('[data-action="toggle-sidebar"]').getBoundingClientRect().left,
      opacity: Number(getComputedStyle(panel).opacity), inert: panel.inert,
      divider: splitter.hidden ? null : splitter.getBoundingClientRect().x + splitter.offsetWidth / 2,
    });
    const before = dimensions();
    document.querySelector('[data-action="toggle-' + selected + '"]').click();
    const animations = [...layout.getAnimations(), ...panel.getAnimations()];
    for (const animation of animations) {
      animation.pause();
      animation.currentTime = 0;
    }
    const first = dimensions();
    for (const animation of animations) animation.currentTime = ${time};
    return { before, first, current: dimensions(), count: animations.length };
  })()`);
  const play = () => app.js(`for (const node of document.querySelectorAll('#layout, #project-sidebar, #inspector'))
    for (const animation of node.getAnimations()) animation.play()`);
  const closeEnough = (a, b) => assert.ok(Math.abs(a - b) < 1, `${a} differs from ${b}`);
  for (const [name, openWidth] of [["sidebar", 340], ["inspector", 272]]) {
    const readWidth = () => width(`#${name}-slot`);
    const closing = await frame(name, 50);
    assert.equal(closing.before.width, openWidth);
    assert.equal(closing.first.width, openWidth, JSON.stringify({ name, closing }));
    assert.equal(closing.current.content, openWidth);
    assert.ok(closing.count === 1 && closing.current.width > 0 && closing.current.width < openWidth);
    assert.ok(closing.current.inert && closing.current.opacity === 1 && closing.current.toolbar >= 152);
    closeEnough(closing.current.main - closing.before.main, openWidth - closing.current.width);
    assert.notEqual(closing.current.divider, null);
    closeEnough(Math.abs(closing.current.divider - closing.before.divider), openWidth - closing.current.width);
    await until(() => prefs()[name].visible === false, "paused collapse should persist");
    await app.shot(name === "sidebar" ? "项目栏收起中.png" : "任务详情收起中.png");
    const reversing = await frame(name, 50);
    closeEnough(reversing.first.width, closing.current.width);
    assert.ok(reversing.current.width > reversing.first.width && reversing.current.width < openWidth);
    assert.equal(reversing.current.content, openWidth);
    const closingAgain = await frame(name, 50);
    closeEnough(closingAgain.first.width, reversing.current.width);
    assert.equal(closingAgain.current.content, openWidth);
    await play();
    await until(async () => await readWidth() === 0, "rapid second collapse did not finish");
    const opening = await frame(name, 50);
    assert.equal(opening.first.width, 0);
    assert.ok(opening.current.width > 0 && opening.current.width < openWidth && !opening.current.inert);
    closeEnough(opening.before.main - opening.current.main, opening.current.width);
    await app.shot(name === "sidebar" ? "项目栏展开中.png" : "任务详情展开中.png");
    await play();
    await until(async () => await readWidth() === openWidth, "open animation did not finish");
  }
  assert.equal((await frame("sidebar", 50)).count, 1);
  await app.js('window.panelResizes = 0; window.addEventListener("resize", () => window.panelResizes++)');
  await resize(825, 600);
  try {
    await until(async () => await left() === 0 &&
      await app.js('document.querySelector("#layout").getAnimations().length === 0'), "native resize did not settle the sidebar motion", 5000);
  } catch (error) {
    const state = await app.js(`(() => {
      const layout = document.querySelector('#layout');
      const slot = document.querySelector('#sidebar-slot');
      return { resizes: window.panelResizes, hidden: slot.hidden,
        expanded: document.querySelector('[data-action="toggle-sidebar"]').getAttribute('aria-expanded'),
        widths: [layout.style.getPropertyValue('--panel-sidebar'), getComputedStyle(layout).getPropertyValue('--panel-sidebar')],
        animations: layout.getAnimations().map(animation => [animation.playState, animation.currentTime]) };
    })()`);
    throw new Error(error.message + " · " + JSON.stringify({ state, exceptions: app.exceptions }), { cause: error });
  }
  await resize(1180, 704);
  await wait(180);
  await toggle("sidebar");
  await until(async () => await left() === 340, "sidebar failed to reopen after native resize");

  const checkFade = async (name, openedWidth) => {
    const closing = await frame(name, 50);
    assert.equal(closing.current.width, openedWidth);
    assert.equal(closing.current.main, closing.before.main);
    assert.ok(closing.current.opacity > 0 && closing.current.opacity < 1);
    await play();
    await until(async () => await width(`#${name}-slot`) === 0, "fade-out did not finish");
    const opening = await frame(name, 50);
    assert.equal(opening.first.width, openedWidth);
    assert.equal(opening.current.width, openedWidth);
    assert.ok(opening.current.opacity > 0 && opening.current.opacity < 1);
    await play();
    await until(() => app.js(`document.querySelector('#${name}-slot aside').getAnimations().length === 0`), "fade-in did not finish");
  };
  await frame("inspector", 50);
  await app.media([{ name: "prefers-reduced-motion", value: "reduce" }]);
  await until(async () => await right() === 0, "motion preference change left a stale animation");
  await toggle("inspector");
  await until(() => app.js('document.querySelector("#inspector").getAnimations().length === 0'), "system fade-in did not finish");
  await checkFade("sidebar", 340);
  await app.media([{ name: "prefers-reduced-motion", value: "no-preference" }]);
  await app.click('[data-action="settings"]');
  await app.select("#pref-reduceMotion", "reduce");
  await until(() => app.js('document.documentElement.dataset.reduceMotion === "reduce"'), "app motion preference did not save");
  await app.key("Escape");
  await until(() => app.js('!document.querySelector("#settings-dialog").open'), "settings did not close");
  await checkFade("inspector", 272);
  assert.deepEqual(app.exceptions, []);
  console.log("panels: both dividers track the pointer, Escape cancels, keyboard and double-click work");
  console.log("panels: hide and reopen controls, preferred widths and visibility survive restart");
  console.log("panels: native 825x600 preserves 385px conversation width; drag collapse preserves preferred width");
  console.log("panels: both columns animate layout, maintain content width, reverse from the current frame and settle on native resize");
  console.log("panels: system and app reduce-motion preferences fade without interpolating column widths");
  return app;
}

async function sixthRoundSmoke(app, reopen) {
  const roles = () => JSON.parse(fs.readFileSync(preferencesFile, "utf8")).roles;
  const savedRole = id => roles().find(role => role.id === id);
  const edit = id => app.click(`.role-edit-fab[data-value="${id}"]`);
  const form = 'dialog[open] form[data-form="role"]';
  const submit = form + ' button[type="submit"]';
  const checked = () => app.js(`document.querySelector('${form} [name="avatar"]:checked')?.value`);
  const loaded = (selector, count) => until(() => app.js(`(() => {
    const images = [...document.querySelectorAll(${JSON.stringify(selector + " .avatar-img")})];
    return images.length === ${count} && images.every(img => img.complete && img.naturalWidth === 256);
  })()`), `avatar images missing in ${selector}`);
  const save = async () => {
    assert.ok(await app.click(submit));
    await until(() => app.js('!document.querySelector("#dialog").open'), "role save did not close the dialog");
  };
  const applyRole = (role, updateView = false) => app.js(`(async () => {
    const result = await relay.call('role', ${JSON.stringify(role)});
    if (result.ok && ${updateView}) (await import('../dist/ui/state.mjs')).update(result.view);
    return { ok: result.ok, error: result.error };
  })()`);
  const theme = async value => {
    assert.ok(await app.js(`relay.call('preference', 'theme', '${value}').then(reply => reply.ok)`));
    await until(() => app.js(`matchMedia('(prefers-color-scheme: ${value})').matches`), "theme did not change");
    await wait(200);
  };

  await app.main(`(() => {
    const win = process.mainModule.require('electron').BrowserWindow.getAllWindows()[0];
    win.setSize(825, 600);
    win.center();
    return true;
  })()`);
  await until(() => app.js('innerWidth === 825 && innerHeight === 600'), "native window is not 825×600");
  assert.equal(await app.js('document.title'), "Loom");
  assert.equal(await app.js('document.querySelector(".rail-brand").getAttribute("aria-label")'), "Loom");
  assert.deepEqual(await app.main(`(() => {
    const { app, Menu } = process.mainModule.require('electron');
    return [app.getName(), Menu.getApplicationMenu().items[0].label];
  })()`), ["Loom", "Loom"]);
  await app.click('.rail [data-action="roles"]');
  await loaded(".role-card", 7);
  assert.deepEqual(await app.js('[...document.querySelectorAll(".role-card .avatar")].map(a => a.dataset.avatar)'),
    ["lead", "research", "ideas", "review", "final", "build", "claude"]);
  await theme("light");
  await app.shot("职位工牌-浅色.png");
  await theme("dark");
  await app.shot("职位工牌-深色.png");
  await app.click('[data-action="role-filter"][data-value="codex"]');
  await loaded(".role-card", 2);
  await app.click('[data-action="role-filter"][data-value="agy"]');
  await loaded(".role-card", 5);
  await app.click('[data-action="role-filter"][data-value="all"]');

  assert.ok(await edit("lead"));
  await loaded(".avatar-grid", 8);
  assert.equal(await checked(), "lead");
  assert.ok(await app.js(`document.activeElement.name === 'name'`));
  await app.key("Tab");
  assert.equal(await app.js('document.activeElement.value'), "lead");
  assert.equal(await app.js('getComputedStyle(document.activeElement.parentElement).outlineStyle'), "solid");
  await app.key("ArrowRight");
  assert.equal(await checked(), "research");
  assert.equal(await app.js('document.activeElement.value'), "research");
  await app.key("ArrowLeft");
  assert.equal(await checked(), "lead");
  for (const scheme of ["light", "dark"]) {
    await theme(scheme);
    assert.deepEqual(await app.js(`Array.from(document.querySelectorAll('#dialog, ${form}, .avatar-grid, .role-card'))
      .filter(node => node.clientWidth && node.scrollWidth > node.clientWidth + 1).map(node => node.className || node.id)`), []);
    await app.shot(`头像选择器-${scheme === "light" ? "浅色" : "深色"}.png`);
  }
  for (let i = 0; i < 16 && !await app.js('document.activeElement.type === "submit"'); i++) await app.key("Tab");
  assert.ok(await app.js(`(() => {
    const button = document.activeElement;
    const dialog = document.querySelector('#dialog').getBoundingClientRect();
    return button.type === 'submit' && button.getBoundingClientRect().bottom <= dialog.bottom;
  })()`));
  await app.input(form + ' [name="duty"]', "验收样本职责，旧档保持原有头像规则。");
  await save();
  assert.equal(Object.hasOwn(savedRole("lead"), "avatar"), false);

  assert.ok(await edit("lead"));
  await app.click(form + ' label:has([value="ideas"])');
  await save();
  assert.equal(savedRole("lead").avatar, "ideas");
  assert.ok(await edit("lead"));
  assert.equal(await checked(), "ideas");
  await app.input(form + ' [name="duty"]', "验收样本职责，再次保存仍保留已选的头像。");
  await save();
  assert.equal(savedRole("lead").avatar, "ideas");
  const before = fs.readFileSync(preferencesFile, "utf8");
  assert.deepEqual(await applyRole({ ...savedRole("lead"), avatar: "../missing" }),
    { ok: false, error: "请选择有效的职位头像。" });
  assert.equal(fs.readFileSync(preferencesFile, "utf8"), before);

  await app.click('[data-action="new-role"]');
  assert.equal(await checked(), "custom");
  for (const [name, value] of Object.entries({ name: "验收伙伴", duty: "核验新职位", voice: "直截了当", forbidden: "只处理样例" }))
    await app.input(`${form} [name="${name}"]`, value);
  await save();
  assert.equal(roles().find(role => role.name === "验收伙伴").avatar, "custom");
  console.log("avatars: seven roles, eight choices, five Antigravity / two Codex, keyboard, legacy save, valid swap, invalid rejection and new custom role");

  await app.click('.rail [data-action="tasks"]');
  await loaded("article.run", 5);
  const lead = 'article[data-run-key="demo-task-1"]';
  assert.equal(await app.js(`document.querySelector('${lead} .avatar').dataset.avatar`), "ideas");
  assert.ok(await app.js(`(() => {
    const article = document.querySelector('${lead}');
    const body = article.querySelector('.output');
    const paragraph = body.querySelector(':scope > p');
    const pre = body.querySelector('pre');
    paragraph.scrollIntoView({ block: 'start' });
    const range = document.createRange();
    range.selectNodeContents(paragraph);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    pre.scrollLeft = 150;
    window.avatarQA = { article, body, paragraph, pre, scroll: pre.scrollLeft, text: getSelection().toString() };
    return pre.scrollLeft > 0 && avatarQA.text.includes('保留正文');
  })()`));
  assert.ok((await applyRole({ ...savedRole("lead"), avatar: "review" }, true)).ok);
  await loaded(lead, 1);
  assert.ok(await app.js(`(() => {
    const { article, body, paragraph, pre, scroll, text } = avatarQA;
    return article === document.querySelector('${lead}') && article.querySelector('.avatar').dataset.avatar === 'review' &&
      article.querySelector('.output') === body && body.querySelector(':scope > p') === paragraph && body.querySelector('pre') === pre &&
      getSelection().toString() === text && pre.scrollLeft === scroll;
  })()`));
  await app.js('getSelection().removeAllRanges(); document.querySelector("#history").scrollTop = 0');
  await theme("light");
  assert.ok(await app.click('[data-action="mention"]'));
  await loaded(".mention-option", 8);
  await app.shot("对话与派活-浅色.png");
  await theme("dark");
  await app.shot("对话与派活-深色.png");

  const breakImage = async selector => {
    await app.js(`document.querySelector('${selector} .avatar-img').src = 'avatars/absent-qa.png'`);
    await until(() => app.js(`(() => {
      const avatar = document.querySelector('${selector} .avatar');
      return avatar.dataset.broken === 'true' && getComputedStyle(avatar.querySelector('.avatar-img')).display === 'none' &&
        getComputedStyle(avatar.querySelector('.avatar-fallback')).display === 'grid';
    })()`), `broken avatar did not fall back in ${selector}`);
  };
  await breakImage(lead);
  await breakImage(".mention-option");
  await app.key("Escape");
  await app.click('.rail [data-action="roles"]');
  await breakImage(".role-card");
  await app.shot("断图兜底-深色.png");
  assert.deepEqual(app.exceptions, []);
  app = await reopen(app);
  await app.click('.rail [data-action="roles"]');
  await loaded(".role-card", 8);
  assert.ok(await edit("lead"));
  assert.equal(await checked(), "review");
  assert.deepEqual(app.exceptions, []);
  console.log("avatars: run selection and code scroll preserved; missing images fall back in cards, runs and mentions; restart restores choice");
  return app;
}

async function fifthRoundSmoke(app, reopen) {
  const action = name => '.rail [data-action="' + name + '"]';
  const visible = page => app.js('!document.querySelector("#' + page + '-view").hidden');
  const desktop = statement => app.main(`(() => {
    const win = process.mainModule.require("electron").BrowserWindow.getAllWindows()[0];
    ${statement}
  })()`);
  const resize = async (width, height) => {
    assert.deepEqual(await desktop(`win.setSize(${width}, ${height}); win.center(); return win.getSize();`), [width, height]);
    await until(() => app.js(`innerWidth === ${width} && innerHeight === ${height}`), "unexpected native window size");
  };
  const setTheme = async theme => {
    const result = await app.js(`relay.call("preference", "theme", "${theme}").then(({ok, error}) => ({ok, error}))`);
    assert.equal(result.ok, true, result.error);
    await until(() => app.js(`matchMedia("(prefers-color-scheme: ${theme})").matches`), "theme did not reach renderer");
  };
  const shot = async name => {
    await wait(300);
    await app.shot(name);
    if (screenshotDirectory && process.env.RELAY_NATIVE_CAPTURE) {
      const pid = await app.main("process.pid");
      execFileSync(process.env.RELAY_NATIVE_CAPTURE, [String(pid), path.join(screenshotDirectory, name.replace(".png", "-原生.png"))]);
    }
  };
  const shortcut = key => app.key(key, { code: "Digit" + key, modifiers: 4 });
  const noOverflow = async selectors => {
    const overflow = await app.js(`Array.from(document.querySelectorAll(${JSON.stringify(selectors)})).filter(node =>
      node.getClientRects().length && node.clientWidth && node.scrollWidth > node.clientWidth + 1)
      .map(node => [node.id || node.className, node.clientWidth, node.scrollWidth])`);
    assert.deepEqual(overflow, []);
  };
  const dashboard = () => app.js('relay.call("snapshot").then(reply => reply.view.dashboard)');
  assert.ok(await visible("task"));
  await resize(1200, 704);
  assert.deepEqual(await desktop("return win.getWindowButtonPosition();"), { x: 76, y: 20 });
  assert.equal(await app.js('getComputedStyle(document.querySelector(".sidebar-traffic")).webkitAppRegion'), "drag");
  assert.equal(await app.js('getComputedStyle(document.querySelector(".rail .nav")).webkitAppRegion'), "no-drag");
  if (process.env.RELAY_NATIVE_CAPTURE) {
    const bounds = await desktop("win.show(); win.focus(); return win.getBounds();");
    await wait(300);
    const pid = await app.main("process.pid");
    try {
      execFileSync(process.env.RELAY_NATIVE_CAPTURE, [String(pid), "--drag"]);
      await until(() => desktop(`return win.getBounds().x !== ${bounds.x};`), "native title-area drag did not move the window");
      await desktop("win.center(); return true;");
      console.log("window: native title-area drag moved the window");
    } catch (error) {
      if (error.status !== 3) throw error;
      console.log("window: system permission prevented sending a native mouse drag");
    }
  }
  assert.ok(await app.click(action("dashboard")));
  await until(() => visible("dashboard"), "dashboard missing");
  const summary = await dashboard();
  assert.equal(summary.totalTasks, 4);
  assert.equal(summary.totalRuns, 12);
  assert.equal(summary.totalArtifacts, 12);
  assert.equal(summary.unknownArtifactCount, 0);
  assert.equal(summary.doneTasks, 2);
  assert.equal(summary.attentionTasks, 1);
  assert.equal(summary.pulses.length, 12);
  assert.equal(await app.js('document.querySelector(".gauge-center strong").textContent'), "50%");
  assert.equal(await app.js('document.querySelectorAll(".bento-meters .meter-thumb").length'), 0);
  assert.equal(await app.js('document.querySelectorAll(".quota-reading span:not(.number)").length'), 2);
  assert.equal(await app.js('document.querySelectorAll(".bento-card").length'), 4);
  assert.equal(await app.js('document.querySelector("#sidebar-attention").textContent'), "1");
  assert.ok(await app.js('[...document.querySelectorAll("#task-list .task-title")].some(node => node.textContent.includes("Claude"))'));
  assert.ok(await app.js('!document.querySelector(".workflow-list").textContent.includes("Claude")'));
  await noOverflow(".layout, .sidebar, .stage-body, .dashboard-view, .bento-grid, .bento-card, .workflow-row");
  await shot("第五轮-仪表盘-浅色.png");
  await setTheme("dark");
  await shot("第五轮-仪表盘-深色.png");
  await setTheme("light");
  assert.ok(await app.click('[data-action="jump-attention"]'));
  assert.equal(await app.js('document.activeElement.id'), "workflows-heading");
  assert.equal(await app.js('document.querySelectorAll(".workflow-row").length'), 1);
  assert.ok(await app.js('document.querySelector(".workflow-row").textContent.includes("绘本活动材料核对")'));
  assert.ok(await app.click(".workflow-open"));
  await until(() => app.js('!document.querySelector("#task-view").hidden && document.querySelector("#transcript h1").textContent === "绘本活动材料核对"'),
    "workflow did not open the requested conversation");
  assert.ok(await app.js('document.querySelector("#task-list").contains(document.activeElement)'));
  await app.input("#request", "切到总览再回来，保留这行草稿");
  await shortcut("1");
  await until(() => visible("dashboard"), "Cmd+1 failed");
  await shortcut("3");
  await until(() => visible("role"), "Cmd+3 failed");
  assert.equal(await app.js('document.querySelectorAll(".role-card").length'), 7);
  assert.ok(await app.js('Array.from(document.querySelectorAll(".role-edit-fab")).every(button => getComputedStyle(button).opacity === "1")'));
  await shot("第五轮-职位工牌-浅色.png");
  assert.ok(await app.click('[data-action="role-filter"][data-value="codex"]'));
  assert.equal(await app.js('document.querySelectorAll(".role-card").length'), 2);
  assert.ok(await app.click('[data-action="role-filter"][data-value="agy"]'));
  assert.equal(await app.js('document.querySelectorAll(".role-card").length'), 5);
  assert.ok(await app.click('.role-edit-fab[data-value="claude"]'));
  assert.ok(await app.js('document.querySelector("#dialog").open'));
  await app.key("Escape");
  await shortcut("2");
  await until(() => visible("task"), "Cmd+2 failed");
  assert.equal(await app.js('document.querySelector("#request").value'), "切到总览再回来，保留这行草稿");
  assert.equal(await app.js('document.querySelectorAll(".inspector-card").length'), 3);
  await shot("第五轮-对话与详情-浅色.png");
  assert.ok(await app.click(action("command-palette")));
  await app.input("#command-search", "打开项目仪表盘");
  await app.key("Enter");
  await until(() => visible("dashboard"), "palette did not open dashboard");
  await app.click('.sidebar-overview [data-value="all"]');
  await app.js('document.querySelector("#dashboard-view").scrollTop = 0');
  await app.js('document.querySelector(".bento-meters [data-action=settings]").focus({preventScroll:true})');
  assert.ok(await app.click('.bento-meters [data-action="settings"]'));
  await until(() => app.js('document.querySelector("#settings-dialog").open && !document.querySelector("#settings-connection").hidden'),
    "engine link did not open connection settings");
  await shortcut("2");
  assert.ok(await visible("dashboard"));
  await app.key("Escape");
  await until(() => app.js('!document.querySelector("#settings-dialog").open'), "settings did not close");
  await until(() => app.js('document.activeElement.closest(".bento-meters") !== null'), "focus did not return to connection link");

  await resize(825, 600);
  assert.deepEqual(await desktop("return win.getWindowButtonPosition();"), { x: 76, y: 20 });
  await app.js('document.querySelector("#dashboard-view").scrollTop = 0');
  for (const theme of ["light", "dark"]) {
    await setTheme(theme);
    await noOverflow(".layout, .sidebar, .stage-body, .dashboard-view, .bento-grid, .bento-card, .workflow-row");
    assert.equal(await app.js('getComputedStyle(document.querySelector("#stage-body")).gridTemplateColumns'), "581px");
    await shot("第五轮-最小窗仪表盘-825x600-" + (theme === "light" ? "浅色" : "深色") + ".png");
  }
  await app.js('document.querySelector(".rail [data-action=dashboard]").focus()');
  await app.key("Tab");
  assert.ok(await app.js('document.activeElement.matches(".rail [data-action=tasks]:focus-visible")'));
  assert.equal(await app.js('getComputedStyle(document.activeElement).outlineStyle'), "solid");
  await app.media([{ name: "prefers-reduced-transparency", value: "reduce" }]);
  assert.equal(await app.js('getComputedStyle(document.querySelector(".workspace"), "::before").display'), "none");
  await app.media([{ name: "prefers-contrast", value: "more" }, { name: "prefers-reduced-motion", value: "reduce" }]);
  await until(() => app.js('document.documentElement.dataset.highContrast === "true"'), "contrast preference not reflected");
  assert.equal(await app.js('getComputedStyle(document.querySelector(".workspace"), "::before").display'), "none");
  await app.click(action("roles"));
  assert.equal(await app.js('document.querySelector(".selection-pill").getAnimations().length'), 0);
  await noOverflow(".role-view, .role-grid, .role-card");
  await app.media([]);
  for (const page of ["dashboard", "tasks", "roles", "dashboard"])
    assert.ok(await app.click(action(page)));
  assert.ok(await visible("dashboard"));
  assert.equal(await app.js('document.querySelector(".rail .nav[aria-pressed=true]").dataset.action'), "dashboard");
  await app.click(action("tasks"));
  await noOverflow(".task-view, #history, #transcript, .run, .card, .inspector, .inspector-card, .compose-box");
  await shot("第五轮-最小窗对话与详情-825x600-深色.png");
  await setTheme("light");
  await shot("第五轮-最小窗口-825x600.png");
  await desktop("win.setFullScreen(true); return true;");
  await until(() => desktop("return win.isFullScreen();"), "full screen not entered");
  await desktop("win.setFullScreen(false); return true;");
  await until(() => desktop("return !win.isFullScreen() && win.getSize().join() === '825,600';"), "full screen did not restore");
  assert.deepEqual(await desktop("return win.getWindowButtonPosition();"), { x: 76, y: 20 });
  console.log("dashboard: shared counts, accurate gauges, independent consultation, filters and workflow navigation passed");
  console.log("window: native size and traffic-light position, fullscreen/restore, keyboard focus and two themes passed");

  await app.main(`(() => {
    const workflow = process.mainModule.require("./workflow");
    workflow.simulate = async (run, hooks) => {
      hooks.quota([{ label: "5 小时", used: 100 }, { label: "每周", used: 18 }]);
      await new Promise(resolve => { globalThis.finishQuotaQA = resolve; });
      hooks.quota([{ label: "5 小时", used: 50 }]);
      return "这是隔离验收样本，记录了程序路径更换前后的额度回报及结果。";
    };
    return true;
  })()`);
  await app.click(action("demo"));
  await until(() => visible("task"), "demo conversation did not reopen");
  await app.input("#request", "@后端大师 测试双窗口额度");
  await app.click("#send");
  await app.click(action("dashboard"));
  await until(() => app.js('document.querySelector(".bento-meters").textContent.includes("每周剩余 82%")'), "quota was not presented");
  assert.ok(await app.js('document.querySelector(".bento-meters").textContent.includes("5 小时剩余 0%")'));
  assert.equal(await app.js('document.querySelectorAll(".bento-meters .meter-thumb").length'), 2);
  assert.equal((await dashboard()).activeTasks, 1);
  assert.ok(await app.js('relay.call("automaticBinary", "codex").then(reply => reply.ok)'));
  assert.ok(await app.main("finishQuotaQA(); true"));
  await until(async () => (await dashboard()).activeTasks === 0, "simulated run did not finish");
  await until(() => app.js('document.querySelectorAll(".bento-meters .meter-thumb").length === 0'), "old quota remained after path switch");
  assert.equal(await app.js('relay.call("snapshot").then(reply => reply.view.quotas.codex === undefined)'), true);
  console.log("quotas: multiple windows, zero remaining, unknown and late report from old path passed");

  await app.click(action("command-palette"));
  await app.input("#command-search", "空项目");
  await app.key("Enter");
  await until(() => app.js('!document.querySelector("#dashboard-view").hidden && document.querySelector("#project-name").textContent === "空项目"'),
    "empty project dashboard not shown");
  assert.equal((await dashboard()).totalTasks, 0);
  app = await reopen(app);
  await until(() => app.js('document.querySelector(".gauge-center strong").textContent === "暂无任务"'), "empty project did not launch into dashboard");
  assert.ok(await app.click('.dashboard-header [data-action="new-task"]'));
  await app.input('#dialog input[name="title"]', "总览新建验收");
  await app.click('#dialog button[type="submit"]');
  await until(() => app.js('!document.querySelector("#task-view").hidden && document.querySelector("#transcript h1").textContent === "总览新建验收"'),
    "dashboard creation did not open conversation");
  assert.equal((await dashboard()).totalTasks, 1);
  assert.ok(await app.js('relay.call("snapshot").then(reply => reply.view.root.includes("空项目"))'));
  assert.deepEqual(app.exceptions, []);
  console.log("empty project: project switch, cold start, new conversation and zero renderer exceptions passed");
  return app;
}

async function fourthRoundSmoke(app, createTask) {
  const send = async value => {
    await app.input("#request", value);
    assert.equal(await app.click("#send"), true);
  };
  const invokePalette = async () => {
    await app.key("k", { code: "KeyK", modifiers: 4 });
    await until(() => app.js('document.activeElement?.id === "command-search"'), "command palette did not focus search");
  };
  const searchAndRun = async (query, cycle = false) => {
    await invokePalette();
    await app.input("#command-search", query);
    await app.key("ArrowDown");
    if (cycle) await app.key("ArrowUp");
    await app.key("Enter");
    await until(() => app.js('!document.querySelector("#command-dialog").open'), "command did not execute");
  };
  const light = await app.js('relay.call("preference", "theme", "light").then(reply => reply.ok)');
  assert.equal(light, true);
  // Pause the sample mid-stream so the DOM selection is taken before the remaining chunks.
  await app.main(`(() => {
    const workflow = process.mainModule.require("./workflow");
    const simulate = workflow.simulate;
    workflow.simulate = async (run, hooks, ...args) => {
      if (!run.job.text.startsWith("[模拟:长流]")) return simulate(run, hooks, ...args);
      const held = [];
      let prefix = "";
      let released = false;
      const gate = new Promise(resolve => {
        globalThis.relayReleaseStream = () => {
          released = true;
          for (const chunk of held.splice(0)) hooks.delta(chunk);
          resolve();
        };
      });
      const result = await simulate(run, { ...hooks, delta(chunk) {
        if (!released && prefix.includes("第 12 段")) held.push(chunk);
        else {
          hooks.delta(chunk);
          if (!released) prefix += chunk;
        }
      } }, ...args);
      await gate;
      return result;
    };
    return true;
  })()`);
  assert.ok(await app.js('relay.call("demo").then(reply => reply.ok)'));
  await createTask("第四轮审查样本");
  await send("@项目经理 [模拟:长流] 交付可审查长稿");
  await until(() => app.js('document.querySelectorAll(".run .output p").length >= 7'), "stream never passed stable blocks");
  const geometry = await app.js(`(() => {
    const article = document.querySelector("article.run");
    const paragraph = article.querySelector(".output p");
    const pre = article.querySelector(".output pre");
    paragraph.scrollIntoView({ block: "start" });
    const range = document.createRange();
    range.selectNodeContents(paragraph);
    const selection = getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    pre.scrollLeft = 150;
    window.relayStreamQA = { article, paragraph, pre, scroll: pre.scrollLeft, text: selection.toString(),
      count: article.querySelectorAll(".output p").length };
    return { scroll: pre.scrollLeft, text: selection.toString() };
  })()`);
  assert.ok(geometry.scroll > 0 && geometry.text.includes("已稳定的段落"));
  assert.ok(await app.main("relayReleaseStream(); true"));
  await until(() => app.js('document.querySelectorAll(".run .output p").length >= relayStreamQA.count + 4'), "stream did not continue");
  assert.equal(await app.js(`(() => {
    const { article, paragraph, pre, scroll, text } = relayStreamQA;
    return document.querySelector("article.run") === article && article.querySelector(".output p") === paragraph &&
      article.querySelector(".output pre") === pre && pre.scrollLeft === scroll && getSelection().toString() === text;
  })()`), true);
  await app.shot("第四轮-流式选区.png");
  await phase(["done"]);
  assert.equal(await app.js('document.querySelector("article.run .output pre").scrollLeft === relayStreamQA.scroll'), true);
  console.log("streaming: same article, paragraph and code node, preserved selection and horizontal scroll");
  await app.js("getSelection().removeAllRanges()");
  await send("@项目经理 @核查员 [模拟:拍板] 提交开放时间修订版");
  await phase(["decision"]);
  await until(() => app.js('document.querySelectorAll("[data-action=decision-option]").length === 2'), "decision options missing");
  await app.js('document.querySelector(".decision-options").scrollIntoView({ block: "center" })');
  assert.equal(await app.click('[data-action=decision-option][data-value="1"]'), true);
  assert.equal(await app.js('document.querySelector("#decision-note").value'), "改到周日：需要重新确认志愿者时间");
  assert.equal(taskState().phase, "decision");
  await app.shot("第四轮-拍板选项.png");
  await app.click("[data-action=decision-accept]");
  await phase(["handoff"]);
  assert.match(taskState().notes.at(-1), /改到周日/);
  assert.equal(taskState().queue.length, 1);
  const evidence = await until(() => app.js('document.querySelector(".evidence-bar")?.textContent'), "evidence missing");
  assert.match(evidence, /交接检查通过.*总耗时/);
  assert.match(await app.js('document.querySelector(".activity summary")?.textContent'), /\d+\.\ds/);

  const native = await app.main(`(() => {
    const window = process.mainModule.require("electron").BrowserWindow.getAllWindows()[0];
    window.setSize(825, 600);
    return window.getSize();
  })()`);
  assert.deepEqual(native, [825, 600]);
  await until(() => app.js('innerWidth === 825 && innerHeight === 600'), "native window is not 825x600");
  const first = taskState().artifacts[0].name;
  const second = taskState().artifacts[1].name;
  const firstButton = '#transcript .file-button[data-value="' + first + '"]';
  await app.js(`document.querySelector(${JSON.stringify(firstButton)}).focus()`);
  assert.equal(await app.click(firstButton), true);
  await until(async () => {
    if (await app.js('!document.querySelector(".artifact-drawer").hidden')) return true;
    const toast = await app.js('document.querySelector("#toast[data-visible=true]")?.textContent');
    if (toast) throw new Error(toast);
  }, "drawer missing");
  const drawerGeometry = () => app.js(`(() => {
    const drawer = document.querySelector(".artifact-drawer");
    const body = document.querySelector("#artifact-body");
    const width = document.querySelector("#transcript").offsetWidth;
    const before = drawer.hidden;
    const background = getComputedStyle(drawer).backgroundColor;
    const bounds = drawer.getBoundingClientRect();
    return { before, width, background, drawer: Math.round(bounds.width), right: Math.round(bounds.right),
      viewport: innerWidth, page: document.body.scrollWidth,
      content: body.scrollWidth, reading: body.clientWidth };
  })()`);
  await until(() => app.js('document.querySelector(".artifact-drawer").getAnimations().length === 0'), "drawer animation did not settle");
  const lightDrawer = await drawerGeometry();
  assert.deepEqual([lightDrawer.drawer, lightDrawer.viewport, lightDrawer.page], [440, 825, 825]);
  assert.equal(lightDrawer.content, lightDrawer.reading);
  assert.equal(lightDrawer.background, "rgb(255, 255, 255)");
  assert.equal(await app.js('document.querySelector("#artifact-diff").disabled'), true);
  await app.shot("第四轮-审查抽屉-浅色-825x600.png");
  assert.equal(await app.click('#artifact-outline button[data-level="2"]'), true);
  await until(() => app.js('document.querySelector("#artifact-body").scrollTop > 0'), "outline did not scroll");
  await app.key("Escape");
  assert.equal(await app.js('document.activeElement?.dataset.value'), first);
  const closedWidth = await app.js('document.querySelector("#transcript").offsetWidth');
  assert.equal(closedWidth, lightDrawer.width);

  await searchAndRun(second, true);
  await until(() => app.js('document.querySelector("#artifact-title").textContent === ' + JSON.stringify(second) +
    ' && !document.querySelector(".artifact-drawer").hidden'), "command did not open the current artifact");
  assert.equal(await app.click("#artifact-diff"), true);
  assert.ok(await app.js('document.querySelectorAll(".diff-line.added").length > 0 && document.querySelectorAll(".diff-line.removed").length > 0'));
  await searchAndRun("深色");
  await until(() => app.js('matchMedia("(prefers-color-scheme: dark)").matches'), "theme command did not switch");
  await until(() => app.js('document.querySelector(".artifact-drawer").getAnimations().length === 0'), "drawer animation did not settle");
  const darkDrawer = await drawerGeometry();
  assert.equal(darkDrawer.background, "rgb(30, 36, 46)");
  assert.deepEqual([darkDrawer.page, darkDrawer.right], [825, 825]);
  await app.js('document.querySelector(".diff-line.removed").scrollIntoView({ block: "center" })');
  await app.shot("第四轮-版本对比-深色-825x600.png");
  assert.equal(await app.click("#artifact-read"), true);
  await app.input("#request", "先补充说明");
  await app.js(`(() => {
    const p = document.querySelector("#artifact-body p");
    const range = document.createRange();
    range.selectNodeContents(p);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    document.dispatchEvent(new Event("selectionchange"));
  })()`);
  await until(() => app.js('!document.querySelector("#artifact-quote").hidden'), "quote action missing");
  await app.shot("第四轮-划词引用.png");
  assert.equal(await app.click("#artifact-quote"), true);
  const quote = await app.js('document.querySelector("#request").value');
  assert.match(quote, /^先补充说明\n\n针对「.*」片段：/);
  assert.match(quote, /→ 请修改：$/);
  assert.equal(await app.js('document.activeElement?.id'), "request");
  assert.equal(taskState().runs.length, 2);

  const file = path.join(target, second);
  fs.appendFileSync(file, "\n外部更新内容：需实时读取最新的产物版本。\n");
  await searchAndRun(second);
  await until(() => app.js('document.querySelector("#artifact-notice").textContent.includes("文件已在外部修改")'),
    "externally changed file was not detected");
  assert.match(await app.js('document.querySelector("#artifact-body").textContent'), /外部更新内容/);
  await app.key("Escape");
  assert.equal(await app.click("[data-action=next]"), true);
  await until(() => app.js('document.querySelector("#transcript").textContent.includes("文件冲突")'), "handoff failed to guard edited artifact");
  await app.click('[data-action="reload"]');
  await until(() => app.js('!!document.querySelector("[data-action=next]")'), "reload did not restore handoff");
  assert.equal(await app.click('#queued-jobs button'), true);
  await phase(["done"]);
  assert.equal(taskState().queue.length, 0);
  assert.equal(taskState().runs.length, 2);
  console.log("drawer: native 825x600 on two themes, outline, diff, external changes, focus and quote verified");

  await searchAndRun("社区图书角");
  await until(() => app.js('document.querySelector("#transcript h1").textContent.includes("社区图书角")'), "palette task jump failed");
  await app.js('document.querySelector("#request").focus()');
  await invokePalette();
  await app.key("Escape");
  await until(() => app.js('document.activeElement?.id === "request"'), "palette did not restore input focus");
  await app.media([{ name: "prefers-reduced-motion", value: "reduce" }]);
  await invokePalette();
  assert.equal(await app.js('getComputedStyle(document.querySelector("#command-dialog")).transform'), "none");
  await app.input("#command-search", "@核查员");
  await app.key("ArrowUp");
  await until(() => app.js('document.querySelector(".command-content").getAnimations().length === 0 && ' +
    'document.querySelector("#toast").dataset.visible === "false"'), "command palette did not settle");
  await app.shot("第四轮-命令面板.png");
  await app.key("Enter");
  await until(() => app.js('document.querySelector("#request").value.includes("@核查员")'), "role prefill missing");
  assert.equal(await app.js('document.activeElement?.id === "request"'), true);
  await app.media([]);
  console.log("palette: keyboard task jump, artifact, role, theme, Esc focus and reduced motion");

  await createTask("第四轮审批样本");
  await send("@后端大师 [模拟:审批] 验证允许一次");
  await phase(["approval"]);
  await until(() => app.js('document.querySelector(".risk-label")?.textContent === "常规"'), "routine approval visual missing");
  assert.match(await app.js('document.querySelector(".approval-fields").textContent'), /操作类型.*写入.*目标.*approval-demo.txt.*作用范围/s);
  await app.shot("第四轮-审批常规.png");
  assert.equal(await app.click("[data-action=allow]"), true);
  await phase(["done"]);
  const eventFile = path.join(target, ".client/events.jsonl");
  assert.equal(fs.readFileSync(eventFile, "utf8").split("\n").filter(Boolean).map(JSON.parse)
    .find(entry => entry.type === "tool.resolved").data.allowed, true);
  await send("@后端大师 [模拟:需留意审批] 验证权限提示");
  await phase(["approval"]);
  await until(() => app.js('document.querySelector(".risk-label")?.textContent === "需留意"'), "attention approval visual missing");
  assert.equal(await app.js('document.querySelector("[data-action=allow]") === null && !!document.querySelector("[data-action=official]")'), true);
  await app.shot("第四轮-审批需留意.png");
  await app.click("[data-action=reject]");
  await phase(["done"]);

  const exportPath = path.join(profile, "diagnostic.jsonl");
  await app.main(`(() => {
    process.mainModule.require("electron").dialog.showSaveDialog = async () => ({ canceled: false, filePath: ${JSON.stringify(exportPath)} });
    return true;
  })()`);
  await searchAndRun("导出脱敏");
  const exported = await until(() => fs.existsSync(exportPath) && fs.readFileSync(exportPath, "utf8"), "export did not save");
  assert.ok(!exported.includes(os.homedir()) && !exported.includes(os.tmpdir()) && !exported.includes("验证允许一次"));
  assert.match(exported, /"type":"tool.resolved"/);
  console.log("approval: both risk labels, explicit allow/reject, queue removal and redacted export verified");
}

const taskState = () => JSON.parse(fs.readFileSync(path.join(target, ".client/state.json"), "utf8"));
const phase = async (expected, timeout) => until(() => {
  const value = taskState();
  if (["model", "limit", "interrupted", "login", "connection"].includes(value.phase) && !expected.includes(value.phase))
    throw new Error(value.phase + " · " + value.detail);
  return expected.includes(value.phase) && value;
}, "expected phase " + expected.join("/") + ", got " + taskState().phase, timeout);

async function checkClipboard(app, pathToHelper) {
  const archive = path.join(profile, ".clipboard-qa.plist");
  const helper = (...args) => execFileSync(pathToHelper, args, { encoding: "utf8" }).trim();
  const original = Number(helper("save", archive));
  let expected = original;
  try {
    await app.click("#brief-document .copy-code");
    await until(() => Number(helper("count", archive)) === expected + 1, "code was not copied");
    expected++;
    assert.equal(execFileSync("/usr/bin/pbpaste", { encoding: "utf8" }), COPY_SAMPLE);
    await app.click('[data-action="settings"]');
    await app.click('[data-settings-group="general"]');
    await app.click('[data-settings-action="diagnostics"]');
    await until(() => Number(helper("count", archive)) === expected + 1, "diagnostics were not copied");
    expected++;
    const report = execFileSync("/usr/bin/pbpaste", { encoding: "utf8" });
    const appVersion = await app.js('relay.call("snapshot").then(result => result.view.version)');
    assert.equal(report.split("\n")[0], "Loom " + appVersion);
    assert.match(report, /^(Antigravity|Codex) · (?:版本未检测|[\d.]+) · 路径(?:可用|不可用) · [a-z-]+$/m);
    assert.ok(!report.includes("MARKER") && !report.includes(settingsFixture.missing) && !report.includes(COPY_SAMPLE));
    await app.click("[data-settings-close]");
    console.log("clipboard: exact code and allow-listed diagnostics verified");
  } finally {
    try { helper("restore", archive, String(expected)); }
    finally { fs.unlinkSync(archive); }
  }
}

async function settingsSmoke(app, reopen) {
  const preference = name => "#pref-" + name;
  const group = name => '[data-settings-group="' + name + '"]';
  const command = (name, engine) => '[data-program="' + engine + '"] [data-settings-action="' + name + '"]';
  const read = () => JSON.parse(fs.readFileSync(preferencesFile, "utf8"));
  const settingsOpen = () => app.js('document.querySelector("#settings-dialog").open');
  const connection = engine => app.js('relay.call("snapshot").then(result => result.view.connections.' + engine + ')');
  const shown = text => app.js('document.querySelector("#transcript h1").textContent === ' + JSON.stringify(text));
  const choose = async (name, value, saved = value) => {
    await app.select(preference(name), value);
    await until(() => read()[name] === saved, name + " not saved");
  };
  const invoke = (action, ...args) => app.js('relay.call(' + [action, ...args].map(v => JSON.stringify(v)).join(", ") + ')');

  // Existing profile, real project path and source-backed Markdown document.
  assert.ok(await shown("第二轮验收样本"));
  assert.deepEqual(read().unrecognized, { retained: true });
  assert.equal(read().lastProject.taskId, "scratch");
  assert.equal(read().roles[1].effort, "high");
  assert.equal(read().binaries.agy, settingsFixture.missing);
  const doc = await app.js(`(() => {
    const body = document.querySelector("#brief-document");
    const testTable = [...body.querySelectorAll("table")].at(-1);
    return { headings: body.querySelectorAll("h3,h4,h5,h6").length, tables: body.querySelectorAll("table").length,
      emphasis: body.querySelectorAll("em,strong").length,
      literal: body.textContent.includes('<script>MARKER</script>') && body.textContent.includes('<br>'),
      active: body.querySelectorAll("script,img,a").length, pipe: testTable.tBodies[0].rows[0].cells[0].textContent,
      code: body.querySelector("pre code").textContent,
      historyWidth: document.querySelector("#history").scrollWidth - document.querySelector("#history").clientWidth,
      pageHeight: document.scrollingElement.scrollHeight - window.innerHeight,
      composerBottom: document.querySelector("#composer").getBoundingClientRect().bottom - window.innerHeight };
  })()`);
  assert.ok(doc.headings > 4 && doc.tables > 2 && doc.emphasis > 3);
  assert.equal(doc.literal, true);
  assert.equal(doc.active, 0);
  assert.equal(doc.pipe, "left|right");
  assert.equal(doc.code, COPY_SAMPLE);
  assert.ok(doc.historyWidth <= 1 && doc.pageHeight <= 1 && doc.composerBottom <= 1,
    JSON.stringify({ historyWidth: doc.historyWidth, pageHeight: doc.pageHeight, composerBottom: doc.composerBottom,
      layout: await app.js(`["body",".app",".layout",".main",".task-view",".history"].map(s => {
        const n = document.querySelector(s), x = getComputedStyle(n); return [s,n.clientHeight,x.display,x.gridTemplateRows];
      })`) }));
  await app.shot("浅色-Markdown.png");
  if (process.env.RELAY_CLIPBOARD_TEST) await checkClipboard(app, process.env.RELAY_CLIPBOARD_TEST);

  // Keyboard access, focus, draft preservation and workarounds for keyboard composing.
  await app.input("#request", "待提交的文字");
  await app.js('document.querySelector("#request").focus()');
  await app.key(",", { modifiers: 4, code: "Comma" });
  assert.ok(await until(settingsOpen, "Cmd+, did not open settings"));
  await app.key("Tab");
  assert.equal(await app.js('document.activeElement.dataset.settingsGroup'), "connection");
  await app.key("Escape");
  assert.ok(await until(async () => !await settingsOpen(), "Escape did not close"));
  assert.equal(await app.js('document.activeElement.id'), "request");
  assert.equal(await app.js('document.querySelector("#request").value'), "待提交的文字");
  await app.click('[data-action="settings"]');
  assert.ok(await settingsOpen());
  await choose("theme", "light");
  assert.equal(await app.js('matchMedia("(prefers-color-scheme: dark)").matches'), false);
  await choose("density", "compact");
  await choose("fontSize", "small");
  assert.equal(await app.js('getComputedStyle(document.querySelector(".markdown")).fontSize'), "14px");
  assert.equal(await app.js('getComputedStyle(document.querySelector(".markdown")).lineHeight'), "20px");
  await choose("fontSize", "standard");
  assert.equal(await app.js('getComputedStyle(document.querySelector(".markdown")).fontSize'), "16px");
  assert.equal(await app.js('getComputedStyle(document.querySelector(".markdown")).lineHeight'), "24px");
  await choose("fontSize", "large");
  assert.equal(await app.js('getComputedStyle(document.querySelector(".markdown")).fontSize'), "18px");
  assert.equal(await app.js('getComputedStyle(document.querySelector(".markdown")).lineHeight'), "28px");
  await app.js(`(() => {
    const control = document.querySelector("#pref-fontSize");
    for (const value of ["small", "standard", "large"]) {
      control.value = value;
      control.dispatchEvent(new Event("change", { bubbles: true }));
    }
  })()`);
  await until(async () => read().fontSize === "large" &&
    await app.js('document.querySelector("#pref-fontSize").value === "large"'),
    "last of the rapid preference changes was not retained");
  await choose("reduceMotion", "reduce");
  assert.equal(await app.js('getComputedStyle(document.querySelector("#send")).transform'), "none");
  await app.shot("浅色-外观.png");
  await app.size(825, 600);
  await until(() => app.js("innerWidth <= 825 && innerHeight <= 600"), "minimum window did not resize");
  await app.media([{ name: "prefers-reduced-transparency", value: "reduce" },
    { name: "prefers-reduced-motion", value: "reduce" }]);
  assert.ok(await app.js('getComputedStyle(document.querySelector(".sidebar")).backgroundColor.startsWith("rgb(")'));
  assert.equal(await app.js('getComputedStyle(document.querySelector("#send")).transform'), "none");
  await app.shot("最小窗口-减少透明度.png");
  await app.media([]);
  await app.size(1080, 700);
  await choose("theme", "dark");
  await until(() => app.js('matchMedia("(prefers-color-scheme: dark)").matches'), "theme not applied");
  await app.shot("深色-外观.png");
  await app.click(group("connection"));
  assert.equal((await connection("agy")).state, "missing");
  await app.click(command("detectConnection", "codex"));
  await until(async () => (await connection("codex")).state === "version", "fake version check did not finish");
  const version = (await connection("codex")).version;
  assert.equal(version, "99.7.5");
  await app.click(command("refreshModels", "codex"));
  await until(async () => (await connection("codex")).state === "live", "first model refresh failed");
  assert.ok(fs.readFileSync(settingsFixture.calls, "utf8").includes("model/list"));
  fs.writeFileSync(settingsFixture.mode, "second");
  await app.click(command("refreshModels", "codex"));
  const models = () => app.js('relay.call("snapshot").then(result => result.view.models.codex.map(model => model.id))');
  await until(async () => (await models()).includes("gpt-fixture-second"), "refresh did not bypass cache");
  const validCatalog = (await connection("codex")).updatedAt;
  fs.writeFileSync(settingsFixture.mode, "error");
  await app.click(command("refreshModels", "codex"));
  await until(async () => (await connection("codex")).state === "login", "login message was not classified");
  assert.equal((await connection("codex")).updatedAt, validCatalog);
  assert.ok((await models()).includes("gpt-fixture-second"));
  await app.shot("深色-连接.png");
  fs.writeFileSync(settingsFixture.mode, "broken-version");
  await app.click(command("detectConnection", "codex"));
  await until(async () => (await connection("codex")).state === "invalid-version", "bad version did not fail");

  // A late reply from a former custom path must never replace the current catalog.
  fs.writeFileSync(settingsFixture.mode, "slow");
  const beforeRequests = fs.readFileSync(settingsFixture.calls, "utf8").split("model/list").length;
  await app.js('window.qaRefresh = relay.call("refreshModels", "codex"); true');
  await until(() => fs.readFileSync(settingsFixture.calls, "utf8").split("model/list").length > beforeRequests,
    "slow model request was not sent");
  assert.equal((await invoke("automaticBinary", "codex")).ok, true);
  await app.js("window.qaRefresh");
  assert.equal((await connection("codex")).custom, false);
  assert.ok(!(await models()).includes("gpt-fixture-slow"));
  assert.ok(!/turn\/start|session\/prompt/.test(fs.readFileSync(settingsFixture.calls, "utf8")));

  await app.click(group("general"));
  await choose("sendOnEnter", "true", true);
  await app.click("#pref-notifications");
  await until(() => read().notifications === false, "notifications choice did not persist");
  await choose("openOnLaunch", "demo");
  assert.ok(await shown("第二轮验收样本"));
  assert.equal(read().lastProject.taskId, "scratch");
  await app.shot("深色-通用.png");

  // Failed atomic write is returned to the individual control.
  fs.renameSync(preferencesFile, preferencesFile + ".qa-saved");
  fs.mkdirSync(preferencesFile);
  try {
    await app.select("#pref-openOnLaunch", "last");
    await until(() => app.js('document.querySelector("#pref-openOnLaunch-error").textContent.length > 0'),
      "failed write did not show inline");
    assert.equal(await app.js('document.querySelector("#pref-openOnLaunch").value'), "demo");
  } finally {
    fs.rmdirSync(preferencesFile);
    fs.renameSync(preferencesFile + ".qa-saved", preferencesFile);
  }

  app = await reopen(app);
  assert.ok(await shown("社区图书角试运行"));
  assert.equal(read().lastProject.taskId, "scratch");
  assert.equal(await app.js('matchMedia("(prefers-color-scheme: dark)").matches'), true);
  await app.click('[data-action="settings"]');
  await app.click(group("general"));
  await choose("openOnLaunch", "last");
  await app.key("Escape");
  await until(async () => !await settingsOpen(), "settings blocked input after escape");
  await wait(210);
  await app.input("#request", "@调研员 写一份示例");
  await app.js('document.querySelector("#request").focus()');
  await app.js('document.querySelector("#request").dispatchEvent(new KeyboardEvent("keydown", {key:"Enter", isComposing:true, bubbles:true, cancelable:true}))');
  assert.equal(await app.js('relay.call("snapshot").then(result => result.view.task.runs.length)'), 0);
  assert.equal(await app.js('document.activeElement.id'), "request");
  await app.key("Enter", { modifiers: 8, text: "\r", unmodifiedText: "\r" });
  assert.match(await app.js('document.querySelector("#request").value'), /\n/);
  await app.input("#request", "@调");
  await app.js(`(() => {
    const field = document.querySelector("#request");
    field.focus(); field.selectionStart = field.selectionEnd = field.value.length;
    field.dispatchEvent(new Event("input", { bubbles: true }));
  })()`);
  await until(() => app.js('!document.querySelector("#mentions").hidden && !!document.querySelector(".mention-option")'),
    "mention candidates were not visible");
  await app.key("ArrowDown");
  assert.ok(await until(() => app.js('document.activeElement.classList.contains("mention-option")'), "mention option did not receive focus"));
  await app.key("Enter");
  await until(() => app.js('document.querySelector("#request").value.startsWith("@调研员 ")'),
    "Enter did not insert the selected mention");
  assert.equal(await app.js('relay.call("snapshot").then(result => result.view.task.runs.length)'), 0);
  await app.input("#request", "@后端大师 [模拟:审批] 测试审批");
  await app.js('document.querySelector("#request").focus()');
  await app.key("Enter");
  await phase(["approval"]);
  await app.click('[data-action="settings"]');
  await app.click(group("connection"));
  await app.click(command("detectConnection", "agy"));
  assert.equal((await connection("agy")).state, "missing");
  await app.key("Escape");
  await until(async () => !await settingsOpen(), "settings remained modal before approval action");
  await app.click('[data-action="reject"]');
  await phase(["done"]);
  await app.click('[data-action="settings"]');
  await app.click(group("general"));
  await choose("sendOnEnter", "false", false);
  await app.key("Escape");
  await until(async () => !await settingsOpen(), "settings blocked the default shortcut");
  await wait(210);
  await until(() => app.js('document.querySelector("#send").getAttribute("aria-keyshortcuts") === "Meta+Enter"'),
    "default keyboard shortcut not reflected");
  await app.input("#request", "@调研员 验收默认派活键");
  await app.js('document.querySelector("#request").focus()');
  await app.key("Enter", { text: "\r", unmodifiedText: "\r" });
  assert.match(await app.js('document.querySelector("#request").value'), /\n/);
  assert.equal(taskState().runs.length, 1);
  await app.key("Enter", { modifiers: 4 });
  await until(() => taskState().runs.length === 2 && taskState().phase === "done", "Cmd+Return did not dispatch");

  app = await reopen(app);
  assert.ok(await shown("第二轮验收样本"));
  assert.deepEqual(read().unrecognized, { retained: true });
  assert.equal(read().roles[1].effort, "high");
  assert.equal(read().binaries.agy, settingsFixture.missing);
  await app.shot("深色-Markdown.png");
  await app.close();
  fs.writeFileSync(preferencesFile, "{not json");
  app = await open();
  assert.ok(await shown("社区图书角试运行"));
  assert.equal(fs.readFileSync(preferencesFile, "utf8"), "{not json");
  await app.click('[data-action="settings"]');
  assert.match(await app.js('document.querySelector("#settings-warning").textContent'), /原文件已保留/);
  assert.deepEqual(app.exceptions, []);
  console.log("settings: three groups, focus, theme, motion, density, font, shortcut, rollback and startup passed");
  console.log("connections: missing path, version, cache bypass, failed refresh, stale replies and no dispatch passed");
  console.log("markdown: research sample, tables, inert content, raw code and width passed");
  return app;
}

(async () => {
  console.log("demo profile:", profile);
  let app = await open();
  try {
    if (benchmark) { await streamBenchmark(app); return; }
    if (roundFive || roundSix || projectCreation || rowDeletion || panelLayout) {
      let current = app;
      try {
        const smoke = roundSix ? sixthRoundSmoke : panelLayout ? panelLayoutSmoke : rowDeletion ? rowDeletionSmoke : projectCreation ? projectCreationSmoke : fifthRoundSmoke;
        app = await smoke(app, async previous => {
          await previous.close();
          await wait(550);
          current = await open();
          return current;
        });
      } finally { if (current !== app) await current.close(); }
      return;
    }
    if (checkSettings) {
      let current = app;
      try {
        app = await settingsSmoke(app, async next => {
          await next.close();
          await wait(550);
          current = await open();
          return current;
        });
      } finally { if (current !== app) await current.close(); }
      return;
    }
    if (manageProject) {
      const settings = () => JSON.parse(fs.readFileSync(preferencesFile, "utf8"));
      const action = name => '[data-action="' + name + '"]';
      const marker = path.join(managementRoot, "test-marker.txt");
      const scratch = path.join(managementRoot, "tasks", "scratch");
      await app.click(action("settings"));
      await app.click('[data-settings-group="connection"]');
      assert.equal(await app.js('document.querySelector("#pref-shareCodexHistory").checked'), false);
      await app.click("#pref-shareCodexHistory");
      await until(() => settings().shareCodexHistory === true, "history choice not saved");
      await app.click("#pref-shareCodexHistory");
      await until(() => settings().shareCodexHistory === false, "temporary history choice not saved");
      await app.click("[data-settings-close]");
      await app.click(action("project-options"));
      await app.shot("管理当前项目.png");
      await app.click(action("project-trash"));
      assert.ok(await app.js('document.querySelector("dialog").innerText.includes("废纸篓")'));
      await app.click(action("close-dialog"));
      assert.ok(fs.existsSync(marker));
      await app.click(action("project-options"));
      await app.click(action("project-remove"));
      await until(() => settings().root !== managementRoot, "project was not removed from Relay");
      assert.ok(fs.existsSync(marker) && fs.existsSync(scratch));
      console.log("removing a project from Relay preserves its folder and task");

      await app.close();
      fs.writeFileSync(preferencesFile, JSON.stringify({ ...settings(), root: managementRoot, taskId: "scratch" }));
      app = await open();
      await app.click("#inspector " + action("task-trash"));
      await app.click(action("confirm-task-trash"));
      await until(() => !fs.existsSync(scratch) && !settings().taskId, "task was not moved to Trash");
      assert.ok(fs.existsSync(marker));
      console.log("confirmed task move to macOS Trash preserves the parent folder");

      await app.click(action("project-options"));
      await app.click(action("project-trash"));
      await app.click(action("confirm-project-trash"));
      await until(() => !fs.existsSync(managementRoot) && settings().root !== managementRoot, "project was not moved to Trash");
      console.log("confirmed project move to macOS Trash returns to the demo project");

      await until(() => app.click("#inspector " + action("task-trash")), "demo task controls unavailable");
      await app.click(action("confirm-task-trash"));
      await until(() => !fs.existsSync(sample) && !settings().taskId, "demo task move to Trash failed");
      await app.close();
      app = await open();
      assert.equal(fs.existsSync(sample), false);
      assert.equal(settings().taskId, "");
      console.log("explicitly removed demo task does not come back after relaunch");
      assert.deepEqual(app.exceptions, []);
      return;
    }
    assert.equal(await app.click('[data-action="roles"]'), true);
    await until(() => app.js('document.querySelectorAll(".role-card").length === 7'), "role cards absent");
    if (process.argv.includes("--model-picker")) {
      if (simulate) {
        await app.click('[data-action="tasks"]');
        await app.input("#request", "@项目经理 [模拟:额度耗尽] 验证模型切换");
        await app.click("#send");
        await phase(["limit"]);
        assert.equal(taskState().runs[0].job.role.model, "gemini-4-neon");
        await app.click('[data-action="roles"]');
      }
      await app.click('[data-action="edit-role"][data-value="lead"]');
      const choices = () => app.js('[...document.querySelectorAll("select[name=model] option")].map(option => option.value)');
      const efforts = () => app.js('[...document.querySelectorAll("select[name=effort] option")].map(option => option.value)');
      await until(async () => (await choices()).some(id => id.startsWith("gemini-")), "Gemini catalog missing");
      if (simulate) {
        await app.select('select[name="model"]', "gemini-4-carbon");
        await until(async () => (await efforts()).includes("xhigh"), "Gemini thinking choices missing");
        await app.select('select[name="effort"]', "low");
        await app.click('dialog [type="submit"]');
        await until(() => app.js('!document.querySelector("dialog").open'), "new model did not save");
        const savedRole = JSON.parse(fs.readFileSync(preferencesFile, "utf8")).roles.find(role => role.id === "lead");
        assert.equal(savedRole.model, "gemini-4-carbon");
        assert.equal(savedRole.effort, "low");
        await app.click('[data-action="tasks"]');
        assert.match(await app.js('document.querySelector("[data-action=retry-model]").textContent'), /Gemini 4 Carbon/);
        await app.click('[data-action="retry-model"]');
        await until(() => taskState().runs.length === 2, "blocked Gemini run did not switch models");
        assert.equal(taskState().runs[1].job.role.model, "gemini-4-carbon");
        assert.equal(taskState().runs[1].job.role.effort, "low");
      }
      assert.deepEqual(app.exceptions, []);
      console.log("model picker: Gemini binding and alternate-model retry verified");
      return;
    }
    await app.shot("职位工牌.png");
    await app.click('[data-action="tasks"]');
    await app.shot("示例任务.png");
    if (!taskState().runs.length) {
      await app.click('[data-action="plan"]');
      assert.equal(await app.click("#send"), true);
    }
    await until(() => taskState().artifacts.length >= 1, "Gemini did not save a report", 150_000);
    const first = taskState();
    assert.equal(first.runs[0].job.role.id, "research");
    console.log("research:", first.runs[0].actualModel, first.runs[0].artifact);
    if (first.runs.length === 1) {
      assert.deepEqual(first.queue.map(job => job.role.id), ["lead", "review", "final", "build"]);
      await until(() => app.click('[data-action="next"]'), "handoff button unavailable");
    }
    await until(() => taskState().artifacts.length >= 2, "Gemini did not save a draft", 150_000);
    console.log("draft:", taskState().runs[1].actualModel, taskState().runs[1].artifact);
    assert.match(taskState().artifacts[1].name, /初稿/);
    if (taskState().phase === "decision") {
      await until(() => app.js('document.querySelector("[data-action=decision-accept]") !== null'), "project decision not visible");
      await app.shot("真实示例待拍板.png");
      await app.input("#decision-note", "示例中分配一人登记、提醒归还，一人摆书、解答问题。采用已保存的稿件继续核对。");
      assert.equal(await app.click('[data-action="decision-accept"]'), true);
      await phase(["handoff"]);
      console.log("live project decision persisted and relay was still waiting for confirmation");
    }
    if (taskState().runs.length === 2) await until(() => app.click('[data-action="next"]'), "review button unavailable");
    await until(() => taskState().runs.length === 3, "review did not start");
    const third = await phase(["done", "handoff", "decision"], 150_000);
    assert.equal(third.artifacts.length, 3);
    assert.equal(third.runs[2].job.role.id, "review");
    console.log("review:", third.runs[2].actualModel, third.runs[2].artifact, third.phase);
    await until(() => app.js('document.querySelectorAll(".file-button").length >= 3'), "artifacts absent");
    await app.shot(simulate ? "模拟交接.png" : "真实三棒.png");
    if (simulate && third.phase === "handoff") {
      for (const [role, label] of [["final", "定稿"], ["build", "执行"]]) {
        await until(() => app.click('[data-action="next"]'), label + " button unavailable");
        await until(() => taskState().runs.at(-1)?.job.role.id === role &&
          taskState().runs.at(-1).phase === "done", label + " not completed");
      }
      assert.deepEqual(taskState().runs.map(run => run.job.role.engine), ["agy", "agy", "codex", "agy", "codex"]);
      assert.deepEqual(taskState().runs.map(run => run.job.role.id), ["research", "lead", "review", "final", "build"]);
      assert.ok(!taskState().runs.some(run => /^claude-/i.test(run.job.role.model)));
      assert.equal(taskState().phase, "done");
      assert.match(fs.readFileSync(path.join(sample, "status.md"), "utf8"), /当前交接摘要[\s\S]*待决分歧：无/);
      console.log("default relay: Gemini research, draft and final, Codex review and build; handoff saved");
    }
    if (simulate) {
      const createTask = async (title, description = "模拟验收使用的示例任务。") => {
        await app.click('[data-action="new-task"]');
        await app.input('dialog [name="title"]', title);
        await app.input('dialog [name="description"]', description);
        await app.click('dialog [type="submit"]');
        const id = await until(async () => {
          const state = await app.js('window.relay.call("snapshot").then(r => r.view.task)');
          return state?.title === title && state.id;
        }, "new demo task not selected");
        target = path.join(profile, "demo-project/tasks", id);
      };
      if (process.argv.includes("--updated-policy")) {
        await app.click('[data-action="settings"]');
        assert.equal(await app.js('document.querySelector("#pref-manualClaude") === null'), true);
        await app.key("Escape");
        await until(() => app.js('!document.querySelector("#settings-dialog").open'), "settings remained open");
        const before = fs.readFileSync(path.join(sample, ".client/state.json"), "utf8");
        const mixed = await app.js('relay.call("dispatch", ["claude", "lead"], "仅供验收")');
        assert.equal(mixed.ok, false);
        const tooLong = await app.js('relay.call("dispatch", ["claude"], "甲".repeat(4001))');
        assert.equal(tooLong.ok, false);
        await app.input("#request", "@Claude 请依据这段摘要给图书角界面留白建议。");
        await app.click("#send");
        const consult = await until(() => app.js('relay.call("snapshot").then(reply => reply.view.task?.consultation && reply.view.task.id)'),
          "explicit consultation did not open a separate conversation");
        target = path.join(profile, "demo-project/tasks", consult);
        await phase(["done"]);
        assert.equal(taskState().runs[0].job.role.id, "claude");
        assert.equal(taskState().runs[0].job.role.readOnly, true);
        assert.equal(taskState().runs[0].job.attachments, undefined);
        assert.equal(taskState().queue.length, 0);
        assert.equal(fs.readFileSync(path.join(sample, ".client/state.json"), "utf8"), before);
        await app.click('[data-action="task"][data-value="demo-task"]');
        target = sample;
        await until(() => app.js('document.querySelector("h1")?.textContent.includes("社区图书角")'), "main task did not reopen");
        console.log("Claude: explicit isolated consultation kept the main task unchanged and rejected mixed or oversized requests");
      }
      for (const [marker, expected] of [["未登录", "login"], ["无法连接", "connection"],
        ["模型不可用", "model"], ["额度耗尽", "limit"]]) {
        await createTask("模拟" + marker);
        await app.input("#request", "@调研员 [模拟:" + marker + "] 检查状态");
        assert.equal(await app.click("#send"), true);
        await phase([expected]);
        await until(() => app.js('document.querySelector("[data-action=retry]") !== null'), "failure has no recovery button");
        console.log("simulated failure and recovery control:", marker);
      }
      await createTask("模拟两轮核对", "验收条件：连续两轮硬伤");
      await app.input("#request", "@核查员 [模拟:硬伤] 进行硬伤演练");
      await app.click("#send");
      await phase(["handoff"]);
      await until(() => app.click('[data-action="next"]'), "revision unavailable");
      await until(() => taskState().runs.length === 2 && taskState().phase === "handoff", "revision did not complete");
      await until(() => app.click('[data-action="next"]'), "second review unavailable");
      await phase(["decision"]);
      await until(() => app.js('document.querySelector("[data-action=decision-continue]") !== null'), "decision card missing");
      await app.shot("两轮核对待拍板.png");
      await app.input("#decision-note", "先保留原定试运行时间");
      await app.click('[data-action="decision-continue"]');
      await phase(["handoff"]);
      assert.match(taskState().notes[0], /保留原定试运行时间/);
      console.log("simulated second review: user decision persisted");
      await createTask("模拟工具审批");
      await app.input("#request", "@后端大师 [模拟:审批] 完成工具审批测试");
      await app.click("#send");
      await phase(["approval"]);
      await until(() => app.js('document.querySelector("[data-action=reject]") !== null'), "approval card missing");
      await app.shot("工具审批.png");
      await app.click('[data-action="reject"]');
      await phase(["done"]);
      console.log("simulated approval: rejected and completed");
      if (roundFour) await fourthRoundSmoke(app, createTask);
      await app.click('[data-action="task"][data-value="demo-task"]');
      target = sample;
      await until(() => app.js('document.querySelector("h1")?.textContent.includes("社区图书角")'), "switching back to sample failed");
    }
    assert.deepEqual(app.exceptions, []);
    await app.close();
    await wait(1100);
    app = await open();
    assert.equal(await app.js('document.querySelectorAll(".file-button").length >= 3'), true);
    console.log("reopen: selected task and three artifacts are visible");
    console.log("sample:", target);
    console.log("renderer exceptions:", app.exceptions.length);
  } finally { await app.close(); }
})().catch(error => { console.error(error.stack || error); process.exitCode = 1; });

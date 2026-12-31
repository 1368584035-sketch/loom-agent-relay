const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { runProvider } = require("../dist/providers");

function fakeProvider() {
  const fs = require("node:fs");
  const path = require("node:path");
  const readline = require("node:readline");
  const log = path.join(__dirname, "requests.jsonl");
  const acp = process.argv.includes("acp");
  let effort = "high";
  let mode = "default";
  const config = () => ({ configOptions: [
    { id: "model", category: "model", currentValue: "gemini-test" },
    { id: "mode", category: "mode", currentValue: mode },
    { id: "thought_level", category: "thought_level", currentValue: effort, options: [{ value: "low" }, { value: "high" }] },
  ] });
  const send = message => process.stdout.write(JSON.stringify(message) + "\n");
  readline.createInterface({ input: process.stdin }).on("line", raw => {
    const { id, method, params } = JSON.parse(raw);
    fs.appendFileSync(log, raw + "\n");
    if (id === undefined) return;
    const respond = result => send({ id, result });
    switch (method) {
      case "initialize": respond(acp ? { protocolVersion: 1, agentCapabilities: { promptCapabilities: { image: true } } } : {}); break;
      case "session/new": respond({ sessionId: "s1", ...config() }); break;
      case "session/set_config_option":
        if (params.configId === "mode") mode = params.value;
        if (params.configId === "thought_level") effort = params.value;
        respond(config());
        break;
      case "session/prompt":
        send({ method: "session/update", params: { sessionId: "s1", update: {
          sessionUpdate: "agent_message_chunk", content: { type: "text", text: "ok" },
        } } });
        respond({ stopReason: "end_turn" });
        break;
      case "account/read": respond({ account: { type: "chatgpt" } }); break;
      case "account/rateLimits/read": respond({ ordinaryUsageAllowed: true }); break;
      case "thread/start":
        respond({ thread: { id: "t1", ephemeral: params.ephemeral && params.model !== "gpt-no-ephemeral" }, model: params.model });
        break;
      case "thread/resume": respond({ thread: { id: params.threadId, ephemeral: false }, model: params.model }); break;
      case "turn/start":
        respond({ turn: { id: "r1" } });
        send({ method: "item/agentMessage/delta", params: { threadId: params.threadId, delta: "ok" } });
        send({ method: "turn/completed", params: { threadId: params.threadId, turn: { id: "r1", status: "completed" } } });
        break;
      default: send({ id, error: { code: -32601, message: "Unexpected fixture request" } });
    }
  });
}

function workFixture(t, engine, effort) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "relay-effort-provider-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 30 }));
  const workspace = path.join(root, "workspace");
  fs.mkdirSync(workspace);
  const script = path.join(root, "fixture.cjs");
  fs.writeFileSync(script, "(" + fakeProvider.toString() + ")();\n");
  const executable = path.join(root, "fixture");
  const literal = value => "'" + value.replaceAll("'", "'\"'\"'") + "'";
  fs.writeFileSync(executable, "#!/bin/sh\nexec " + literal(process.execPath) + " " + literal(script) + ' "$@"\n', { mode: 0o700 });
  const run = { id: "sample", attempt: 1, job: { role: { engine, effort,
    model: engine === "agy" ? "gemini-test" : "gpt-test", readOnly: true } } };
  const work = { executable, workspace, configDirectory: path.join(root, "config"),
    project: path.join(root, "project"), run, prompt: "示例", signal: new AbortController().signal,
    hooks: { tracked: update => Object.assign(run, update), delta() {}, activity() {}, quota() {}, async approve() { return false; } } };
  const requests = () => fs.readFileSync(path.join(root, "requests.jsonl"), "utf8").trim().split("\n").map(line => JSON.parse(line));
  return { work, requests, run };
}

test("Antigravity receives the selected thinking option before the prompt", async t => {
  const { work, requests, run } = workFixture(t, "agy", "low");
  assert.equal(await runProvider(work), "ok");
  const calls = requests();
  const setting = calls.findIndex(request => request.params?.configId === "thought_level");
  assert.ok(setting >= 0 && setting < calls.findIndex(request => request.method === "session/prompt"));
  assert.equal(calls[setting].params.value, "low");
  assert.equal(run.effort, "low");
});

test("Antigravity stops before sending a prompt if the saved level disappeared", async t => {
  const { work, requests } = workFixture(t, "agy", "ultra");
  await assert.rejects(runProvider(work), { phase: "model" });
  assert.ok(!requests().some(request => request.method === "session/prompt"));
});

test("Codex sends the chosen effort with turn/start and inherits defaults for older roles", async t => {
  for (const effort of ["medium", undefined]) {
    const { work, requests, run } = workFixture(t, "codex", effort);
    assert.equal(await runProvider(work), "ok");
    const turn = requests().find(request => request.method === "turn/start");
    assert.equal(turn.params.effort, effort);
    assert.equal(run.effort, effort);
  }
});

test("Codex defaults to temporary threads even if an older task recorded a shared session", async t => {
  const { work, requests, run } = workFixture(t, "codex");
  run.session = "old-shared-thread";
  assert.equal(await runProvider(work), "ok");
  assert.equal(requests().find(request => request.method === "thread/start").params.ephemeral, true);
  assert.ok(!requests().some(request => request.method === "thread/resume"));
  assert.equal(run.session, undefined);
});

test("Codex stops before sending a task if temporary history was not confirmed", async t => {
  const { work, requests, run } = workFixture(t, "codex");
  run.job.role.model = "gpt-no-ephemeral";
  await assert.rejects(runProvider(work), /没有确认已启用临时会话/);
  assert.ok(!requests().some(request => request.method === "turn/start"));
});

test("Codex can resume an existing shared session after the user enables shared history", async t => {
  const { work, requests, run } = workFixture(t, "codex");
  work.shareCodexHistory = true;
  run.session = "old-shared-thread";
  assert.equal(await runProvider(work), "ok");
  assert.equal(requests().find(request => request.method === "thread/resume").params.threadId, run.session);
});

test("PNG attachments use the installed providers' image input shapes", async t => {
  for (const engine of ["agy", "codex"]) {
    const { work, requests } = workFixture(t, engine, "low");
    const png = path.join(work.workspace, "image.png");
    const data = Buffer.from("89504e470d0a1a0a0000000d", "hex");
    fs.writeFileSync(png, data);
    work.images = [{ path: png, mime: "image/png" }];
    await runProvider(work);
    if (engine === "agy") {
      const entry = requests().find(request => request.method === "session/prompt");
      assert.deepEqual(entry.params.prompt[1], { type: "image", mimeType: "image/png", data: data.toString("base64") });
    } else {
      const entry = requests().find(request => request.method === "turn/start");
      assert.deepEqual(entry.params.input[1], { type: "localImage", path: png });
    }
  }
});

test("stop terminates a descendant that ignores SIGTERM after the provider exits", async t => {
  if (process.platform === "win32") return t.skip("POSIX process groups");
  const { work } = workFixture(t, "agy");
  const root = path.dirname(work.workspace);
  const child = path.join(root, "child.cjs");
  fs.writeFileSync(child, `
    const fs = require("node:fs");
    process.on("SIGTERM", () => {});
    fs.writeFileSync(${JSON.stringify(path.join(root, "pid"))}, String(process.pid));
    setInterval(() => {}, 50);
  `);
  const script = path.join(root, "fixture.cjs");
  fs.writeFileSync(script, `
    require("node:child_process").spawn(process.execPath, [${JSON.stringify(child)}], { stdio: "ignore" }).unref();
    process.stdin.resume();
  `);
  const { setTimeout: wait } = require("node:timers/promises");
  const controller = new AbortController();
  work.signal = controller.signal;
  const result = assert.rejects(runProvider(work), /disconnected/);
  const pidFile = path.join(root, "pid");
  for (let attempts = 0; attempts < 100 && !fs.existsSync(pidFile); attempts++) await wait(20);
  const pid = Number(fs.readFileSync(pidFile, "utf8"));
  const alive = () => {
    try { return process.kill(pid, 0); } catch (error) {
      if (error.code === "ESRCH") return false;
      throw error;
    }
  };
  t.after(() => { if (alive()) process.kill(pid, "SIGKILL"); });
  assert.ok(alive());
  controller.abort();
  await result;
  for (let attempts = 0; attempts < 150 && alive(); attempts++) await wait(20);
  assert.equal(alive(), false);
});

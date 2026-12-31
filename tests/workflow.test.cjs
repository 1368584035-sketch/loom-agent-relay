const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { setTimeout: wait } = require("node:timers/promises");
const { TaskFiles, hash } = require("../dist/files");
const { defaultRoles } = require("../dist/types");
const { Workflow, simulate } = require("../dist/workflow");

function fixture(t, simulation = simulate) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "relay-test-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const files = new TaskFiles(root);
  files.create("demo", "图书角", "周六 10:00 开始。");
  const options = { files, binary: () => undefined, simulation,
    role: id => defaultRoles.find(role => role.id === id), publish() {}, quota() {} };
  return { files, make: () => new Workflow(options) };
}

const job = (id, text = "请按原始任务交付") => ({ role: defaultRoles.find(role => role.id === id), text });
async function until(predicate) {
  for (let index = 0; index < 200; index++) {
    if (predicate()) return;
    await wait(15);
  }
  assert.fail("timed out waiting for sample workflow");
}

test("a relay sends only one job per user confirmation, writes artifacts, and reopens", async t => {
  const { files, make } = fixture(t);
  const flow = make();
  flow.dispatch("demo", [job("research"), job("lead"), job("review")]);
  const task = flow.open("demo");
  await until(() => task.phase === "handoff" && !flow.active);
  assert.equal(task.runs.length, 1);
  assert.equal(task.queue.length, 2);
  assert.match(files.readArtifact("demo", task.artifacts[0]), /00-brief\.md/);
  flow.next("demo");
  assert.throws(() => flow.next("demo"), /仍在执行/);
  await until(() => task.phase === "handoff" && !flow.active);
  assert.match(files.readArtifact("demo", task.artifacts[1]), /01-调研\.md/);
  flow.next("demo");
  await until(() => task.phase === "done" && !flow.active);
  assert.equal(make().open("demo").artifacts.length, 3);
  assert.match(files.brief("demo"), /周六 10:00/);
});

test("a restart finalizes an already saved artifact without sending a job or overwriting it", t => {
  const { files, make } = fixture(t, async () => assert.fail("duplicate dispatch"));
  const task = files.read("demo");
  const first = job("research");
  const run = { id: "r1", job: first, phase: "running", attempt: 1, started: "", activity: [], sent: true };
  task.phase = "running";
  task.runs.push(run);
  const markdown = "完成的报告\n";
  task.pending = { markdown, artifact: { name: "01-调研.md", hash: hash(markdown), run: run.id, role: "research" } };
  files.saveJournal(task);
  files.commitArtifact(task);
  const recovered = make().open("demo");
  assert.equal(recovered.phase, "done");
  assert.equal(recovered.runs.length, 1);
  assert.equal(fs.readFileSync(files.artifactPath("demo", "01-调研.md"), "utf8"), markdown);
});

test("a restart invalidates a pending approval and asks the user before resending", t => {
  const { files, make } = fixture(t);
  const task = files.read("demo");
  task.phase = "approval";
  task.runs.push({ id: "r1", job: job("build"), phase: "approval", attempt: 1, started: "", activity: [],
    approvalPending: true, sent: true });
  files.save(task);
  const flow = make();
  const restored = flow.open("demo");
  assert.equal(restored.phase, "interrupted");
  assert.match(restored.detail, /审批已作废/);
  assert.equal(flow.approval, undefined);
  assert.throws(() => flow.retry("demo", false), /请先确认/);
  assert.throws(() => flow.answerApproval("old-key", true), /已结束/);
});

test("the independent role receives the brief and no previous draft", async t => {
  const { files, make } = fixture(t, async (run, hooks, prompt, workspace) => {
    if (run.job.role.id === "lead") return "仅在旧稿中的标记。图书角周六开放，志愿者准备登记与答疑。";
    assert.doesNotMatch(prompt, /仅在旧稿中的标记/);
    assert.deepEqual(fs.readdirSync(workspace), ["00-brief.md"]);
    return "独立方案建议安排两名志愿者，分别登记借阅、整理图书并解答问题。";
  });
  const flow = make();
  flow.dispatch("demo", [job("lead"), job("ideas")]);
  await until(() => flow.open("demo").phase === "handoff");
  flow.next("demo");
  await until(() => flow.open("demo").phase === "done");
  assert.equal(files.status("demo").includes("02-独立方案.md"), true);
});

test("the second blocking review presents a decision and remembers both rounds", async t => {
  const { make } = fixture(t, async run => run.job.role.id === "review" ? "结论：需修订\n\n缺少材料，尚未交代归还时间和两名志愿者各自的任务。" : "修订已保存，补充了两名志愿者现场的分工和图书归还时间。");
  const flow = make();
  flow.dispatch("demo", [job("review")]);
  await until(() => flow.open("demo").phase === "handoff");
  assert.equal(flow.open("demo").reviewRounds, 1);
  flow.next("demo");
  await until(() => flow.open("demo").phase === "handoff" && !flow.active);
  flow.next("demo");
  await until(() => flow.open("demo").phase === "decision");
  assert.equal(make().open("demo").reviewRounds, 2);
  flow.decision("demo", "continue", "保留原时间");
  assert.equal(flow.open("demo").queue[0].role.id, "final");
  assert.match(flow.open("demo").notes[0], /保留原时间/);
});

test("old manual Claude handoff is removed from the critical path and preserves its files", async t => {
  const { files, make } = fixture(t);
  const task = files.read("demo");
  const old = { ...job("lead"), manual: true, role: { ...job("lead").role, model: "claude-opus-5-5" } };
  const artifact = "01-claude-交接.md";
  task.runs.push({ id: "old", job: old, phase: "manual", attempt: 1, started: "", artifact, activity: [] });
  task.phase = "manual";
  task.queue.push(old, job("review"));
  files.save(task);
  fs.writeFileSync(files.artifactPath("demo", artifact), "旧版手动咨询内容仍然留在原文件里。");
  const flow = make();
  const migrated = flow.open("demo");
  assert.equal(migrated.phase, "handoff");
  assert.deepEqual(migrated.queue.map(next => next.role.id), ["review"]);
  assert.match(fs.readFileSync(files.artifactPath("demo", artifact), "utf8"), /仍然留在/);
  flow.next("demo");
  await until(() => migrated.phase === "done" && !flow.active);
  assert.equal(migrated.runs.at(-1).job.role.engine, "codex");
});

test("a previously interrupted Claude draft retries as Gemini without reusing the old session", async t => {
  const { files, make } = fixture(t);
  const task = files.read("demo");
  task.phase = "limit";
  task.runs.push({ id: "old", job: { ...job("lead"), role: { ...job("lead").role, model: "claude-opus-5-5", effort: "ultra" } },
    phase: "limit", attempt: 1, started: "", activity: [], session: "previous-claude", workspaceId: "previous-claude" });
  files.save(task);
  const flow = make();
  flow.retry("demo", true);
  await until(() => flow.open("demo").phase === "done" && !flow.active);
  const current = flow.open("demo");
  assert.equal(current.runs[0].job.role.model, "claude-opus-5-5");
  assert.equal(current.runs[1].job.role.model, "gemini-4-neon");
  assert.equal(current.runs[1].job.role.effort, undefined);
  assert.notEqual(current.runs[1].workspaceId, "previous-claude");
});

test("Claude sees only each consultation request and cannot create a decision gate", async t => {
  const { files, make } = fixture(t, async (run, hooks, prompt, workspace) => {
    assert.match(prompt, /本次摘要标记/);
    assert.doesNotMatch(prompt, /不应上传的简报|之前的咨询结果/);
    assert.deepEqual(fs.readdirSync(workspace), []);
    assert.equal(run.job.role.readOnly, true);
    return "之前的咨询结果。建议增大按钮留白并保留原主题。\n待拍板：不应阻塞主流程";
  });
  const flow = make();
  const selected = { ...job("claude", "本次摘要标记"), consultation: true };
  assert.throws(() => flow.dispatch("demo", [selected]), /独立咨询/);
  files.create("consult", "咨询", "不应上传的简报", true);
  assert.throws(() => flow.dispatch("consult", [{ ...selected, attachments: [{}] }]), /4,000/);
  flow.dispatch("consult", [selected]);
  await until(() => flow.open("consult").phase === "done" && !flow.active);
  flow.dispatch("consult", [selected]);
  await until(() => flow.open("consult").phase === "done" && !flow.active);
  assert.equal(flow.open("consult").artifacts.length, 2);
  assert.equal(flow.open("consult").decision, undefined);
  assert.equal(flow.open("demo").runs.length, 0);
});

test("Gemini writes a bounded three-field handoff to status", async t => {
  const { files, make } = fixture(t, async (run, hooks, prompt) => {
    assert.match(prompt, /DESIGN\.md/);
    assert.match(prompt, /300 字/);
    return "完整全栈方案包含前端布局、数据结构和失败恢复。\n\n## Handoff / 当前交接摘要\n" +
      "- 核心实现要点：" + "甲".repeat(330) + "\n- 文件变更清单：app/src/main.ts\n- 待决分歧：无";
  });
  const flow = make();
  flow.dispatch("demo", [job("lead")]);
  await until(() => flow.open("demo").phase === "done" && !flow.active);
  const status = files.status("demo");
  const handoff = status.split("## Handoff / 当前交接摘要")[1];
  assert.ok([...handoff.trim()].length <= 300);
  assert.match(handoff, /文件变更清单：app\/src\/main.ts/);
  assert.match(handoff, /待决分歧：无/);
  assert.match(fs.readFileSync(files.artifactPath("demo", "01-初稿.md"), "utf8"), /甲{330}/);
});

test("external status edits trigger conflict and can be reloaded", t => {
  const { files, make } = fixture(t);
  fs.writeFileSync(path.join(files.directory("demo"), "status.md"), "外部更新");
  const flow = make();
  assert.equal(flow.open("demo").phase, "conflict");
  flow.reload("demo");
  assert.equal(flow.open("demo").phase, "ready");
  assert.equal(files.status("demo"), "外部更新");
});

test("attachments are conversation-scoped, retained for the relay and staged as original bytes", async t => {
  const { Attachments } = require("../dist/attachments");
  const { files, make } = fixture(t, async (run, hooks, prompt, workspace) => {
    assert.match(prompt, /指定材料里的唯一标记/);
    assert.match(prompt, /阶段 2 · 验收/);
    assert.deepEqual(fs.readFileSync(path.join(workspace, "附件-2-截图.png")), png);
    return "已读取两份指定附件，并确认原始图片可以作为本棒的交接材料。";
  });
  const png = Buffer.from("89504e470d0a1a0a0000000d", "hex");
  const storage = new Attachments(files.directory("demo"));
  storage.add([{ name: "简报.txt", bytes: Buffer.from("指定材料里的唯一标记") }, { name: "截图.png", bytes: png }]);
  const attachments = new Attachments(files.directory("demo")).draft();
  assert.equal(attachments[1].image, "image/png");
  files.create("other", "另一条对话", "");
  assert.deepEqual(new Attachments(files.directory("other")).draft(), []);
  const status = files.status("demo");
  files.saveStages("demo", { names: ["阶段 1", "阶段 2 · 验收"], current: "阶段 2 · 验收" });
  assert.equal(files.status("demo"), status);
  assert.equal(files.stages("demo").current, "阶段 2 · 验收");
  const flow = make();
  flow.dispatch("demo", [{ ...job("lead"), attachments, stage: "阶段 2 · 验收" }]);
  storage.clearDraft();
  await until(() => flow.open("demo").phase === "done" && !flow.active);
  assert.deepEqual(make().open("demo").runs[0].job.attachments, attachments);
  assert.deepEqual(storage.read(attachments[1]), png);
});

test("an edited artifact blocks the next queued job until it is reloaded", async t => {
  const { files, make } = fixture(t);
  const flow = make();
  flow.dispatch("demo", [job("lead"), job("review")]);
  const task = flow.open("demo");
  await until(() => task.phase === "handoff" && !flow.active);
  const artifact = files.artifactPath(task.id, task.artifacts[0].name);
  fs.appendFileSync(artifact, "\n用户补充了借阅和归还的详细安排。\n");
  assert.throws(() => flow.next(task.id), /已被移动或修改/);
  assert.equal(task.phase, "conflict");
  assert.equal(task.queue.length, 1);
  flow.reload(task.id);
  assert.equal(task.phase, "handoff");
  flow.next(task.id);
  await until(() => task.phase === "done" && !flow.active);
});

test("queued jobs can be removed without touching the active run or artifact", async t => {
  const { make } = fixture(t);
  const flow = make();
  flow.dispatch("demo", [job("lead"), job("ideas"), job("review")]);
  const task = flow.open("demo");
  assert.throws(() => flow.removeQueued(task.id, 0, 2, "review"), /已变化/);
  flow.removeQueued(task.id, 0, 2, "ideas");
  await until(() => task.phase === "handoff" && !flow.active);
  assert.equal(task.runs.length, 1);
  flow.removeQueued(task.id, 0, 1, "review");
  assert.equal(task.phase, "done");
  assert.deepEqual(make().open(task.id).artifacts, task.artifacts);
});

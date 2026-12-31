const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { TaskFiles, dashboardSnapshot, hash } = require("../dist/files");
const { defaultRoles } = require("../dist/types");

const job = { role: defaultRoles[0], text: "核对样本" };
const run = (id, phase, started, output) => ({ id, job, phase, started, output, activity: [], attempt: 1 });

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "relay-dashboard-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return new TaskFiles(root);
}

test("dashboard shares counts with workflow rows and keeps consultations, partial output and unknown archives distinct", t => {
  const files = fixture(t);
  assert.deepEqual(dashboardSnapshot(files.summarize()).dashboard, {
    totalTasks: 0, doneTasks: 0, attentionTasks: 0, activeTasks: 0, totalRuns: 0, totalArtifacts: 0,
    knownArtifactCharacters: 0, unknownArtifactCount: 0, pulses: [], tasks: [],
  });
  const now = "2026-12-04T12:00:00Z";
  const done = files.create("done", "完成", "");
  const committed = run("committed", "done", now, "  中🙂a  ");
  committed.artifact = "01-交接.md";
  done.phase = "done";
  done.runs = [committed];
  done.artifacts = [
    { name: committed.artifact, hash: hash("中🙂a\n"), run: committed.id, role: job.role.id },
    { name: "02-旧产物.md", hash: "old", run: "existing", role: "existing" },
  ];
  files.save(done);
  const queue = files.create("queue", "仍有待发", "");
  queue.phase = "done";
  queue.queue = [job];
  files.save(queue);
  const busy = files.create("busy", "遗留的忙态", "");
  busy.phase = "approval";
  busy.runs = [run("busy-run", "approval", now, "仅部分输出")];
  files.save(busy);
  const consult = files.create("consult", "独立咨询", "", true);
  consult.runs = [run("separate", "done", now, "独立内容")];
  files.save(consult);
  const bad = files.create("bad", "损坏", "");
  fs.writeFileSync(path.join(files.directory(bad.id), ".client/state.json"), "{bad");
  const result = dashboardSnapshot(files.summarize());
  assert.equal(result.tasks.length, 4);
  assert.ok(result.tasks.some(task => task.id === "consult"));
  const { dashboard } = result;
  assert.equal(dashboard.totalTasks, 3);
  assert.equal(dashboard.doneTasks, 1);
  assert.equal(dashboard.attentionTasks, 2);
  assert.equal(dashboard.activeTasks, 0);
  assert.equal(dashboard.totalArtifacts, 2);
  assert.equal(dashboard.knownArtifactCharacters, 3);
  assert.equal(dashboard.unknownArtifactCount, 1);
  assert.equal(dashboard.totalRuns, 2);
  assert.equal(dashboard.tasks.find(task => task.id === queue.id).bucket, "attention");
  assert.equal(dashboard.tasks.find(task => task.id === busy.id).phase, "interrupted");
  assert.equal(dashboard.pulses.find(pulse => pulse.taskId === busy.id).characters, 5);
  assert.equal(dashboard.pulses.find(pulse => pulse.taskId === busy.id).phase, "interrupted");
});

test("cached task summaries merge live state, apply date ordering across tasks, and keep the most recent twelve", t => {
  const files = fixture(t);
  const a = files.create("a", "一号", "");
  const b = files.create("b", "二号", "");
  const time = hour => new Date(Date.UTC(2026, 11, 4, hour)).toISOString();
  for (let index = 0; index < 9; index++) {
    a.runs.unshift(run("a" + index, "done", time(2 * index), "甲"));
    b.runs.unshift(run("b" + index, "done", time(2 * index + 1), "乙"));
  }
  b.runs.push(run("old", "done", "", undefined));
  files.save(a);
  files.save(b);
  const cached = files.summarize(b.id);
  b.phase = "running";
  b.runs.push(run("latest", "running", time(20), undefined));
  const active = dashboardSnapshot(cached, b, true);
  assert.equal(active.dashboard.pulses.length, 12);
  assert.equal(active.dashboard.pulses[0].started, time(7));
  assert.equal(active.dashboard.pulses.at(-1).characters, null);
  assert.equal(active.dashboard.pulses.at(-1).phase, "running");
  assert.equal(active.dashboard.totalRuns, 20);
  assert.equal(active.dashboard.activeTasks, 1);
  assert.equal(active.tasks.find(task => task.id === b.id).phase, "running");
  b.runs.at(-1).output = "流式文本";
  b.phase = "decision";
  const attention = dashboardSnapshot(cached, b, true);
  assert.equal(attention.dashboard.activeTasks, 0);
  assert.equal(attention.dashboard.attentionTasks, 1);
  assert.equal(attention.dashboard.pulses.at(-1).characters, 4);
  assert.equal(attention.tasks.length, 2);
  assert.equal(files.read(b.id).phase, "ready");
});

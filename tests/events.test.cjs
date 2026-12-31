const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { EventLog, deriveRunTimeline, derivePhase, exportEventText } = require("../dist/events");

function fixture(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "relay-events-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, ".client/events.jsonl");
  return { file, open: () => new EventLog(directory, "demo") };
}

test("evidence appends privately and recovers from a torn last line", t => {
  const { file, open } = fixture(t);
  open().append("run.started", { phase: "running", role: "lead" }, "run");
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  fs.appendFileSync(file, '{"v":1,"seq":');
  const restored = open();
  assert.equal(restored.read().length, 1);
  assert.equal(restored.append("run.finished", { phase: "done" }, "run").seq, 2);
  assert.deepEqual(open().read().map(event => event.seq), [1, 2]);
});

test("evidence rotates at 2 MiB with one archive and a monotonic next sequence", t => {
  const { file, open } = fixture(t);
  const log = open();
  const data = { category: "system", text: "a".repeat(7600), ms: 12 };
  for (let index = 0; index < 560; index++) log.append("run.step", data, "run");
  const archive = path.join(path.dirname(file), "events.1.jsonl");
  assert.ok(fs.statSync(file).size <= 2 * 1024 * 1024);
  assert.ok(fs.statSync(archive).size <= 2 * 1024 * 1024);
  assert.deepEqual(fs.readdirSync(path.dirname(file)).sort(), ["events.1.jsonl", "events.jsonl"]);
  const restored = open();
  assert.ok(restored.read()[0].seq > 1);
  assert.equal(restored.append("run.finished", { phase: "done" }, "run").seq, 561);
});

test("timeline projects elapsed time, checks, and phase while export redacts paths and secrets", t => {
  const { open } = fixture(t);
  const log = open();
  log.append("run.started", { phase: "running", role: "lead" }, "run");
  log.append("model.confirmed", { model: "gemini-demo" }, "run");
  log.append("run.step", { category: "read", text: os.homedir() + "/file " + os.tmpdir() +
    "/sample sk-private Bearer private", ms: 42 }, "run");
  log.append("check.reported", { check: "materials", passed: true, characters: 120001, nearContextLimit: true }, "run");
  log.append("check.reported", { check: "artifact", passed: true, characters: 32 }, "run");
  log.append("artifact.committed", { name: "01-初稿.md", characters: 32 }, "run");
  log.append("run.finished", { phase: "handoff" }, "run");
  const events = log.read();
  assert.equal(derivePhase(events, "ready"), "handoff");
  const timeline = deriveRunTimeline(events, "run");
  assert.equal(timeline.steps[0].ms, 42);
  assert.equal(timeline.nearContextLimit, true);
  assert.equal(timeline.check.passed, true);
  assert.equal(timeline.artifact.name, "01-初稿.md");
  assert.ok(timeline.totalMs >= 0);
  const redacted = exportEventText(events);
  for (const sensitive of [os.homedir(), os.tmpdir(), "sk-private", "Bearer private"])
    assert.ok(!redacted.includes(sensitive));
  assert.match(redacted, /~\/file \$TMPDIR\/sample/);
});

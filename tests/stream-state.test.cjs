const assert = require("node:assert/strict");
const { test } = require("node:test");
const state = require("../dist/ui/state.mjs");

test("snapshot reconciles a stream gap in order and ignores stale snapshots or other tasks", () => {
  const snapshot = (revision, output, streamSeq, phase = "running") => ({
    revision, root: "project", task: { id: "demo", runs: [{ id: "run", output, streamSeq, phase }] },
  });
  const packet = (seq, chunk, taskId = "demo") => ({ taskId, runId: "run", seq, kind: "delta", chunk });
  state.update(snapshot(1, "a", 1));
  state.receiveStream(packet(4, "d"));
  state.receiveStream(packet(3, "c"));
  assert.equal(state.view.task.runs[0].output, "a");
  state.update(snapshot(2, "ab", 2));
  assert.equal(state.view.task.runs[0].output, "abcd");
  state.update(snapshot(1, "stale", 1));
  state.receiveStream(packet(5, "wrong", "another"));
  state.receiveStream(packet(4, "duplicate"));
  assert.equal(state.view.task.runs[0].output, "abcd");
  state.update(snapshot(3, "final", 5, "done"));
  state.receiveStream(packet(6, "late"));
  assert.equal(state.view.task.runs[0].output, "final");
  assert.equal(state.streamState.waiting.size, 0);
});

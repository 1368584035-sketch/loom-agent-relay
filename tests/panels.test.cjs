const assert = require("node:assert/strict");
const { test } = require("node:test");

test("panel preferences accept old profiles and normalize malformed or oversized widths", async () => {
  const { panelLayoutFor } = await import("../dist/panels.mjs");
  assert.deepEqual(panelLayoutFor(), {
    sidebar: { visible: true, width: undefined }, inspector: { visible: true, width: undefined }, priority: "sidebar",
  });
  assert.deepEqual(panelLayoutFor({ sidebar: { visible: false, width: 333 }, inspector: { visible: "false", width: 4000 }, priority: "inspector" }), {
    sidebar: { visible: false, width: 332 }, inspector: { visible: true, width: 560 }, priority: "inspector",
  });
});

test("panels keep the conversation usable and leave no width for a hidden column", async () => {
  const { fitPanels } = await import("../dist/panels.mjs");
  const desired = { sidebar: 340, inspector: 376 };
  assert.deepEqual(fitPanels(desired, 377, "sidebar"), { sidebar: 180, inspector: 196 });
  assert.deepEqual(fitPanels(desired, 580, "inspector"), { sidebar: 204, inspector: 376 });
  assert.deepEqual(fitPanels({ ...desired, inspector: 0 }, 580, "sidebar"), { sidebar: 340, inspector: 0 });
  assert.deepEqual(fitPanels(desired, 732, "inspector"), desired);
});

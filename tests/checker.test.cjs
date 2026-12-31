const assert = require("node:assert/strict");
const { test } = require("node:test");
const { checkArtifact, checkMaterials } = require("../dist/checker");
const body = "\n\n依据包含详细的时间、材料、现场人员分工以及图书归还安排。";

test("review accepts exact plain, bold, and heading verdicts", () => {
  for (const line of ["结论：通过", "**结论：通过**", "## **结论**: __通过__"])
    assert.equal(checkArtifact(line + body, true).verdict, "pass");
  assert.equal(checkArtifact("## 结论: 需修订" + body, true).verdict, "block");
});

test("ambiguous, missing, and code-only results cannot be handed off", () => {
  assert.match(checkArtifact("结论：通过\n## 结论：需修订" + body, true).reason, /同时/);
  assert.match(checkArtifact("```\n结论：通过\n```\n结论：通过也行" + body, true).reason, /缺少/);
  for (const text of ["", " ```javascript\n\n```", "## **短文本**"])
    assert.match(checkArtifact(text, false).reason, /20 个有效字符/);
});

test("handoff context warns above 120000 characters and keeps the existing hard limit", () => {
  assert.equal(checkMaterials(120000).nearContextLimit, false);
  assert.deepEqual(checkMaterials(120001), { characters: 120001, nearContextLimit: true, passed: true });
  assert.equal(checkMaterials(180001).passed, false);
});

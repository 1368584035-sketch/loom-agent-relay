const assert = require("node:assert/strict");
const os = require("node:os");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { diffLines, foldUnchanged } = require("../dist/line-diff.mjs");
const { extractDecisionOptions } = require("../dist/checker");
const { classifyApprovalRisk } = require("../dist/providers");

test("line comparison reports numbers and folds more than six unchanged lines", () => {
  const same = Array.from({ length: 8 }, (_, index) => "line " + index).join("\n");
  const result = diffLines(same + "\n删除\n保留\n", same + "\n新增\n保留\n");
  assert.deepEqual(result.slice(8), [
    { type: "removed", text: "删除", before: 9 },
    { type: "added", text: "新增", after: 9 },
    { type: "same", text: "保留", before: 10, after: 10 },
  ]);
  assert.deepEqual(foldUnchanged(result).map(group => [group.folded, group.lines.length]), [[true, 8], [false, 2], [false, 1]]);
  assert.equal(diffLines("line\n".repeat(2001), "line"), undefined);
});

test("approval display flags outside, elevated and complex operations", t => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "relay-risk-"));
  t.after(() => fs.rmSync(workspace, { recursive: true, force: true }));
  assert.equal(classifyApprovalRisk({ workspace, kindLabel: "写入", paths: ["artifact.md"] }), "routine");
  assert.equal(classifyApprovalRisk({ workspace, kindLabel: "写入", paths: ["../outside"] }), "attention");
  assert.equal(classifyApprovalRisk({ workspace, kindLabel: "权限请求" }), "attention");
  for (const command of ["touch /outside", "touch `date`", "touch f | cat", "cat f > g", "rm f", "curl example.com", "touch f --network"])
    assert.equal(classifyApprovalRisk({ workspace, kindLabel: "运行命令", command }), "attention", command);
  assert.equal(classifyApprovalRisk({ workspace, kindLabel: "运行命令", command: "touch artifact.md" }), "routine");
});

test("decision options consume only the contiguous, supported checkboxes", () => {
  assert.deepEqual(extractDecisionOptions("待拍板：时间\n- [ ] 周六：保持原方案\n- [ ] 周日:重新约人\n\n- [ ] 其他：跳过"), [
    { title: "周六", detail: "保持原方案" }, { title: "周日", detail: "重新约人" },
  ]);
  assert.deepEqual(extractDecisionOptions("待拍板：原说明\n- 继续改稿。"), []);
  assert.deepEqual(extractDecisionOptions("```md\n待拍板：样例\n- [ ] 示例：代码块\n```"), []);
  assert.equal(extractDecisionOptions("待拍板：选项\n" + "- [ ] 方案：说明\n".repeat(8)).length, 6);
});

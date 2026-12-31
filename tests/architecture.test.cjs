const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const { test } = require("node:test");

const root = path.resolve(__dirname, "../src");
const modules = fs.readdirSync(root, { recursive: true })
  .filter(name => /\.(?:mts|ts)$/.test(name))
  .map(name => {
    const text = fs.readFileSync(path.join(root, name), "utf8");
    return { name, text, ast: ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true) };
  });
const renderer = modules.filter(module => module.name.endsWith(".mts"));

test("renderer state lives in state, with scoped animation and settings allowances", () => {
  const allowed = /^(?:mentionMotion|pageMotion|pageExitAnimation|titleTransition|titleAnimation|toastTimer|pendingFrame)$/;
  for (const { name, ast } of renderer) {
    if (name.endsWith("state.mts") || name.endsWith("settings-panel.mts")) continue;
    for (const node of ast.statements.filter(ts.isVariableStatement)) {
      for (const item of node.declarationList.declarations) {
        const id = item.name.getText(ast);
        const mutable = !(node.declarationList.flags & ts.NodeFlags.Const) ||
          item.initializer && ts.isNewExpression(item.initializer) && /^(?:WeakMap|Map|Set)$/.test(item.initializer.expression.getText(ast));
        assert.ok(!mutable || allowed.test(id), name + " · " + id);
      }
    }
  }
});

test("files and diagnostic logs own persistence, with explicit temporary cleanup", () => {
  const writable = new Set(["files.ts", "events.ts", "attachments.ts", "preferences.ts"]);
  for (const { name, text } of modules) {
    if (writable.has(name)) continue;
    const sanitized = text.replace(/fs\.rmSync\(workspace, \{ recursive: true, force: true \}\)/g, "");
    assert.doesNotMatch(sanitized, /\b(?:writeFileSync|appendFileSync|renameSync|rmSync)\s*\(/, name);
    if (name.endsWith(".mts")) assert.doesNotMatch(text, /["'](?:node:)?(?:fs|child_process)(?:\/[^"']*)?["']/, name);
  }
});

test("renderer color follows tokens and media preferences", () => {
  for (const { name, text } of renderer) {
    assert.doesNotMatch(text, /["'`]#[\da-f]{3,8}["'`]/i, name);
    assert.doesNotMatch(text, /(?:===|!==|==|!=)\s*["'](?:light|dark)["']/, name);
  }
});

test("peer interface modules communicate through state and shared presentation helpers", () => {
  const integration = new Set(["renderer.mts", "palette.mts", "settings-panel.mts"]);
  for (const { name, ast } of renderer) {
    if (!name.startsWith("ui/") || integration.has(path.basename(name))) continue;
    for (const node of ast.statements.filter(ts.isImportDeclaration)) {
      const target = node.moduleSpecifier.text;
      assert.ok(!target.startsWith("./") || ["./state.mjs", "./shared.mjs"].includes(target), name + " · " + target);
    }
  }
});

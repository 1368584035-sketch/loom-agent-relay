const assert = require("node:assert/strict");
const { test } = require("node:test");
const { mkdtempSync, readFileSync, rmSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { loadPreferences, settingsFor, validSetting } = require("../dist/preferences");
const { noticeFor } = require("../dist/notices");
const { isRoleAvatarId, resolveRoleAvatar, roleAvatarIds, roleAvatarCatalog } = require("../dist/avatars.mjs");

test("an older profile keeps its project, program paths, roles and unknown keys", t => {
  const root = mkdtempSync(join(tmpdir(), "relay-prefs-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, "relay-settings.json");
  const roles = [{ id: "editor", model: "demo-model", effort: "high" }];
  const old = { root: "/example", taskId: "one", unknownField: { a: 1 }, roles,
    binaries: { codex: "/program/codex" }, shareCodexHistory: true, theme: "dark", density: "invalid" };
  writeFileSync(file, JSON.stringify(old));
  const { preferences, warning } = loadPreferences(file, root);
  assert.equal(warning, undefined);
  assert.deepEqual(preferences.lastProject, { root: "/example", taskId: "one" });
  assert.deepEqual(preferences.roles.filter(role => role.id === "editor"), roles);
  assert.deepEqual(preferences.binaries, old.binaries);
  assert.deepEqual(preferences.unknownField, old.unknownField);
  assert.equal(preferences.shareCodexHistory, true);
  assert.equal(settingsFor(preferences).theme, "dark");
  assert.equal(settingsFor(preferences).density, "standard");
  assert.ok(!validSetting("notifications", "false"));
  assert.ok(!validSetting("root", "/other"));
});

test("a malformed preference file stays in place and defaults remain usable", t => {
  const root = mkdtempSync(join(tmpdir(), "relay-prefs-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, "relay-settings.json");
  writeFileSync(file, "{unfinished");
  const { preferences, warning } = loadPreferences(file, root);
  assert.ok(warning);
  assert.equal(preferences.root, root);
  assert.equal(settingsFor(preferences).theme, "light");
  assert.equal(readFileSync(file, "utf8"), "{unfinished");
  rmSync(file);
  const fresh = loadPreferences(file, root);
  assert.equal(fresh.preferences.theme, "light");
  writeFileSync(file, JSON.stringify(fresh.preferences));
  assert.equal(loadPreferences(file, root).preferences.theme, "light");
});

test("only new approval, decision or saved-artifact transitions produce notices", () => {
  const idle = { root: "/sample", task: { id: "one", phase: "running", artifacts: [] } };
  const saved = { ...idle, task: { ...idle.task, phase: "handoff",
    artifacts: [{ run: "a", hash: "1" }] } };
  const decision = { ...saved, task: { ...saved.task, phase: "decision" } };
  const approval = { ...idle, approval: { key: "tool-one" } };
  assert.match(noticeFor(idle, saved), /产物/);
  assert.match(noticeFor(idle, decision), /决定/);
  assert.match(noticeFor(idle, approval), /审批/);
  assert.equal(noticeFor(saved, saved), undefined);
  assert.equal(noticeFor(approval, approval), undefined);
  assert.equal(noticeFor(undefined, decision), undefined);
  assert.equal(noticeFor(idle, { ...decision, root: "/another" }), undefined);
});

test("old Claude defaults migrate, preserving valid Gemini choices and custom roles", t => {
  const root = mkdtempSync(join(tmpdir(), "relay-prefs-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, "relay-settings.json");
  const { defaultRoles } = require("../dist/types");
  const roles = defaultRoles.filter(role => !["final", "claude"].includes(role.id)).map(role =>
    role.id === "lead" ? { ...role, model: "claude-opus-5-5", effort: "medium" } :
      role.id === "research" ? { ...role, model: "gemini-4-carbon", effort: "high" } : role);
  writeFileSync(file, JSON.stringify({ roles, manualClaude: true }));
  const { preferences } = loadPreferences(file, root);
  assert.equal(settingsFor(preferences).theme, "system");
  const role = id => preferences.roles.find(item => item.id === id);
  assert.equal(role("lead").model, "gemini-4-neon");
  assert.equal(role("lead").effort, undefined);
  assert.equal(role("research").model, "gemini-4-carbon");
  assert.equal(role("research").effort, "high");
  assert.equal(role("final").engine, "agy");
  assert.equal(role("final").model, "gemini-4-neon");
  assert.equal(role("claude").readOnly, true);
  assert.equal(Object.hasOwn(preferences, "manualClaude"), false);
});

test("old Codex finalizer role migrates automatically to Gemini", t => {
  const root = mkdtempSync(join(tmpdir(), "relay-prefs-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, "relay-settings.json");
  const { defaultRoles } = require("../dist/types");
  const roles = defaultRoles.map(role =>
    role.id === "final" ? { ...role, engine: "codex", model: "gpt-6.2-sol", effort: "high" } : role);
  writeFileSync(file, JSON.stringify({ roles }));
  const { preferences } = loadPreferences(file, root);
  const finalRole = preferences.roles.find(item => item.id === "final");
  assert.equal(finalRole.engine, "agy");
  assert.equal(finalRole.model, "gemini-4-neon");
  assert.equal(finalRole.effort, undefined);
});

test("avatar preferences preserve absent and valid values and discard only invalid values", t => {
  const root = mkdtempSync(join(tmpdir(), "relay-avatar-prefs-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, "relay-settings.json");
  const custom = { id: "assistant", model: "gemini-4-neon", futureField: { enabled: true } };
  const legacy = { ...custom, id: "legacy" };
  const roles = [legacy, { ...custom, avatar: "ideas" }, { ...custom, id: "broken", avatar: "../outside" },
    { ...custom, id: "empty", avatar: null }, { ...custom, id: "other", avatar: 42 },
    { id: "final", engine: "codex", model: "gpt-6.2-sol", avatar: "lead" }];
  const original = JSON.stringify({ roles });
  writeFileSync(file, original);
  const loaded = loadPreferences(file, root).preferences.roles;
  assert.deepEqual(loaded[0], legacy);
  assert.deepEqual(loaded[1], roles[1]);
  for (const role of loaded.slice(2, 5)) {
    assert.equal(Object.hasOwn(role, "avatar"), false);
    assert.deepEqual(role.futureField, custom.futureField);
  }
  assert.equal(loaded[5].engine, "agy");
  assert.equal(loaded[5].avatar, "lead");
  assert.equal(readFileSync(file, "utf8"), original);
});

test("avatar resolution covers each built-in role, custom characters and historic snapshots", () => {
  assert.deepEqual(roleAvatarCatalog.map(option => option.id), [...roleAvatarIds]);
  for (const id of roleAvatarIds) {
    assert.equal(isRoleAvatarId(id), true);
    assert.equal(resolveRoleAvatar({ id }), id);
  }
  assert.equal(resolveRoleAvatar({ id: "lead", avatar: "custom" }), "custom");
  assert.equal(resolveRoleAvatar({ id: "assistant", avatar: "review" }), "review");
  assert.equal(resolveRoleAvatar({ id: "assistant" }), "custom");
  assert.equal(resolveRoleAvatar({ id: "lead", avatar: "../outside" }), "lead");
  for (const invalid of [undefined, null, "", "Lead", "__proto__", "../outside", ["lead"]])
    assert.equal(isRoleAvatarId(invalid), false);
});

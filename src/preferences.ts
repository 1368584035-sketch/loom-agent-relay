import { realpathSync } from "node:fs";
import { readJson } from "./files";
import { bindRelayRole, defaultRoles, type Preferences, type Role, type Settings } from "./types";
import { isRoleAvatarId } from "./avatars.mjs";

export const defaultSettings: Settings = {
  theme: "light", density: "standard", fontSize: "standard", reduceMotion: "system",
  sendOnEnter: false, openOnLaunch: "last", notifications: true,
};

function oneOf<T extends string>(value: unknown, choices: readonly T[]): value is T {
  return choices.some(choice => choice === value);
}

export function validSetting<K extends keyof Settings>(key: K, value: unknown) {
  switch (key) {
    case "theme": return oneOf(value, ["system", "light", "dark"]);
    case "density": return oneOf(value, ["standard", "compact"]);
    case "fontSize": return oneOf(value, ["small", "standard", "large"]);
    case "reduceMotion": return oneOf(value, ["system", "reduce"]);
    case "openOnLaunch": return oneOf(value, ["last", "demo"]);
    case "sendOnEnter":
    case "notifications": return typeof value === "boolean";
    default: return false;
  }
}

export function settingsFor(prefs: Partial<Settings>): Settings {
  const result = { ...defaultSettings };
  for (const key of Object.keys(defaultSettings) as (keyof Settings)[]) {
    const value = prefs[key];
    if (validSetting(key, value)) Object.assign(result, { [key]: value });
  }
  return result;
}

function canonicalProject(root: string) {
  try { return realpathSync(root); }
  catch { return root; }
}

function sanitizeRoleAvatar(role: Role): Role {
  if (!Object.hasOwn(role, "avatar") || isRoleAvatarId(role.avatar)) return role;
  const { avatar: _invalid, ...rest } = role;
  return rest;
}

export function loadPreferences(file: string, demo: string): { preferences: Preferences; warning?: string } {
  const defaults = { root: demo, taskId: "demo-task", roles: defaultRoles, binaries: {}, theme: defaultSettings.theme };
  try {
    const saved = readJson<Partial<Preferences> & { manualClaude?: boolean }>(file);
    if (saved === undefined) return { preferences: defaults };
    if (!saved || typeof saved !== "object" || Array.isArray(saved)) throw new Error("Invalid preferences");
    const root = typeof saved.root === "string" && saved.root ? canonicalProject(saved.root) : demo;
    const taskId = typeof saved.taskId === "string" ? saved.taskId : "";
    const previous = saved.lastProject;
    const lastProject = previous && typeof previous.root === "string" && previous.root &&
      previous.root !== demo && typeof previous.taskId === "string" ? previous
      : root !== demo ? { root, taskId } : undefined;
    const projects = Array.isArray(saved.projects) ? saved.projects.filter(project =>
      project && typeof project.root === "string" && project.root && typeof project.taskId === "string")
      .map(project => ({ root: canonicalProject(project.root), taskId: project.taskId })) : [];
    const binaries = saved.binaries && typeof saved.binaries === "object" ? { ...saved.binaries } : {};
    if (typeof binaries.agy !== "string") delete binaries.agy;
    if (typeof binaries.codex !== "string") delete binaries.codex;
    const roles = Array.isArray(saved.roles) ? saved.roles.filter(role => role && typeof role.id === "string" &&
      typeof role.model === "string").map(role => bindRelayRole(sanitizeRoleAvatar(role))) : [...defaultRoles];
    for (const id of ["final", "claude"]) {
      const builtin = defaultRoles.find(role => role.id === id)!;
      if (!roles.some(role => role.id === id)) {
        roles.push(roles.some(role => role.name?.toLowerCase() === builtin.name.toLowerCase()) ?
          { ...builtin, name: id === "claude" ? "Claude咨询" : "Gemini定稿员" } : builtin);
      }
    }
    const { manualClaude: _legacy, ...retained } = saved;
    return { preferences: {
      ...retained, theme: validSetting("theme", saved.theme) ? saved.theme : "system",
      root, taskId, lastProject, projects, binaries,
      roles,
    } };
  } catch {
    return { preferences: defaults, warning: "设置文件无法读取。已使用默认设置启动，原文件已保留。" };
  }
}

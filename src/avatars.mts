import type { Role } from "./types.js";

export const roleAvatarIds = ["lead", "research", "ideas", "review", "final", "build", "claude", "custom"] as const;
export type RoleAvatarId = typeof roleAvatarIds[number];
export type RoleAvatarOption = { id: RoleAvatarId; label: string; letter: string };

export const roleAvatarCatalog: readonly RoleAvatarOption[] = [
  { id: "lead", label: "项目经理", letter: "策" },
  { id: "research", label: "调研员", letter: "研" },
  { id: "ideas", label: "点子王", letter: "想" },
  { id: "review", label: "核查员", letter: "核" },
  { id: "final", label: "定稿员", letter: "定" },
  { id: "build", label: "后端大师", letter: "执" },
  { id: "claude", label: "视觉顾问", letter: "C" },
  { id: "custom", label: "通用伙伴", letter: "通" },
];

export function isRoleAvatarId(value: unknown): value is RoleAvatarId {
  return roleAvatarIds.some(id => id === value);
}

export function resolveRoleAvatar(role: Pick<Role, "id" | "avatar">): RoleAvatarId {
  if (isRoleAvatarId(role.avatar)) return role.avatar;
  return isRoleAvatarId(role.id) ? role.id : "custom";
}

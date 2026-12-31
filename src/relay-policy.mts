import type { Role } from "./types.js";

export const relayOrder = ["research", "lead", "review", "final", "build"] as const;

export function isConsultant(role: Role) {
  return role.id === "claude" || /^claude(?:[-_.:]|$)/i.test(role.model);
}

export const consultationLimit = 4000;

export const stageInstructions: Record<string, string> = {
  research: "核实事实、需求和依据，标注已核实与待实测。按可见材料说明无法核对的范围。",
  lead: "交付完整方案，覆盖后端逻辑、数据结构、前端布局及 UI 草案、变更文件、失败恢复和验收。UI 严格沿用所给 DESIGN.md、现有样式和组件，缺少材料时明确说明。",
  review: "核实类型安全、接口对齐、边界条件和依赖兼容性。能确认的工程问题直接给出修正内容，确需用户选择的事项留给用户确认。",
  final: "吸收核对意见并修正工程问题，交付定稿和验收条件。保留待用户决定的事项。",
  build: "按定稿和用户授权实现、联调并验证。区分已完成与待实测，逐项报告实际运行的验证。",
};

export const handoffFields = ["核心实现要点", "文件变更清单", "待决分歧"] as const;

export function readHandoff(markdown: string) {
  const section = /^#{1,6}\s+(?:Handoff\s*\/\s*)?当前交接摘要\s*$\n([\s\S]*?)(?=^#{1,6}\s|(?![\s\S]))/mi.exec(markdown.replaceAll("\r", ""))?.[1];
  if (!section) return;
  const lines = handoffFields.map((label, index) => {
    const value = new RegExp("^\\s*-\\s*" + label + "[：:]\\s*([^\\n]+)", "m").exec(section)?.[1]?.trim();
    if (!value) return;
    const limit = [112, 104, 52][index];
    const characters = [...value];
    return "- " + label + "：" + (characters.length <= limit ? value : characters.slice(0, limit - 1).join("") + "…");
  });
  if (lines.every(line => line !== undefined)) return lines as string[];
}

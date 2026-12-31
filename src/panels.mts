import type { PanelLayout, PanelName, PanelPreference } from "./types.js";

export const panelNames = ["sidebar", "inspector"] as const;
export const panelLimits = {
  sidebar: { min: 180, max: 480 },
  inspector: { min: 196, max: 560 },
} as const;
export const minimumConversationWidth = 384;

export function isPanel(name: unknown): name is PanelName {
  return name === "sidebar" || name === "inspector";
}

export function panelWidth(name: PanelName, value: number, maximum: number = panelLimits[name].max) {
  const { min, max } = panelLimits[name];
  return Math.max(min, Math.min(max, Math.floor(maximum / 4) * 4, Math.round(value / 4) * 4));
}

export function panelLayoutFor(saved: unknown): PanelLayout {
  const data = saved && typeof saved === "object" ? saved as Partial<PanelLayout> : {};
  const read = (name: PanelName): PanelPreference => {
    const panel = data[name];
    return {
      visible: typeof panel?.visible === "boolean" ? panel.visible : true,
      width: typeof panel?.width === "number" && Number.isFinite(panel.width) ? panelWidth(name, panel.width) : undefined,
    };
  };
  return { sidebar: read("sidebar"), inspector: read("inspector"),
    priority: isPanel(data.priority) ? data.priority : "sidebar" };
}

export function otherPanel(name: PanelName): PanelName {
  return name === "sidebar" ? "inspector" : "sidebar";
}

export function fitPanels(desired: Record<PanelName, number>, budget: number, priority: PanelName) {
  const other = otherPanel(priority);
  const first = desired[priority] ? panelWidth(priority, desired[priority], budget - (desired[other] ? panelLimits[other].min : 0)) : 0;
  const second = desired[other] ? panelWidth(other, desired[other], budget - first) : 0;
  return { [priority]: first, [other]: second } as Record<PanelName, number>;
}

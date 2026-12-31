import type { PanelName, PanelPreference } from "../types.js";
import { fitPanels, minimumConversationWidth, otherPanel, panelLimits, panelNames, panelWidth } from "../panels.mjs";
import { panelsState, view, viewState } from "./state.mjs";
import { call, expandEase, find, reduceMotion, resizing } from "./shared.mjs";

const layout = find("#layout");
const elements = {
  sidebar: { slot: find("#sidebar-slot"), panel: find("#project-sidebar"), splitter: find("#sidebar-splitter"),
    button: find('[data-action="toggle-sidebar"]'), label: "项目栏", base: "--side", direction: 1 },
  inspector: { slot: find("#inspector-slot"), panel: find("#inspector"), splitter: find("#inspector-splitter"),
    button: find('[data-action="toggle-inspector"]'), label: "任务详情", base: "--aside", direction: -1 },
} as const;

function preference(name: PanelName): PanelPreference {
  return panelsState.pending[name]?.preference ?? view.panels[name];
}

function geometry() {
  const css = getComputedStyle(layout);
  const inspectorAvailable = viewState.page === "tasks" && Boolean(view.task);
  const show = { sidebar: preference("sidebar").visible, inspector: preference("inspector").visible && inspectorAvailable };
  const desired = Object.fromEntries(panelNames.map(name =>
    [name, show[name] ? preference(name).width ?? Number.parseFloat(css.getPropertyValue(elements[name].base)) : 0],
  )) as Record<PanelName, number>;
  const budget = layout.clientWidth - Number.parseFloat(css.getPropertyValue("--rail-width")) - minimumConversationWidth;
  const priority = panelsState.pendingPriority?.name ?? view.panels.priority;
  return { show, budget, inspectorAvailable, widths: fitPanels(desired, budget, priority) };
}

function shownWidth(name: PanelName) {
  return elements[name].slot.getBoundingClientRect().width;
}

function clearPanelMotion() {
  const motion = panelsState.motion;
  panelsState.motion = undefined;
  for (const animation of motion?.animations ?? []) animation.cancel();
}

export function finishPanelMotion() {
  if (!panelsState.motion) return;
  clearPanelMotion();
  syncPanels();
}

function widthFrame(widths: Record<PanelName, number>) {
  return { "--panel-sidebar": widths.sidebar + "px", "--panel-inspector": widths.inspector + "px" };
}

export function syncPanels(toggled?: PanelName) {
  if (!view) return;
  const { show, budget, inspectorAvailable, widths } = geometry();
  const drag = panelsState.drag;
  if (drag) {
    const other = otherPanel(drag.name);
    if (!show[drag.name] || Boolean(drag.otherWidth) !== show[other]) {
      endDrag();
      return;
    }
    widths[drag.name] = drag.width;
    widths[other] = drag.otherWidth;
  }
  const animate = toggled && !resizing();
  const fade = animate && reduceMotion();
  const before = animate ? { sidebar: shownWidth("sidebar"), inspector: shownWidth("inspector") } : undefined;
  const opacity = fade ? Number(getComputedStyle(elements[toggled].panel).opacity) : 1;
  const previous = panelsState.motion;
  const preserve = previous && !toggled && !drag &&
    (inspectorAvailable || elements.inspector.slot.hidden) && panelNames.every(name => previous.widths[name] === widths[name]);
  if (!preserve) clearPanelMotion();

  layout.toggleAttribute("data-panel-dragging", Boolean(drag));
  elements.inspector.button.hidden = !inspectorAvailable;
  for (const name of panelNames) {
    const { slot, panel, splitter, button, label } = elements[name];
    const width = widths[name];
    const value = width + "px";
    if (layout.style.getPropertyValue("--panel-" + name) !== value) layout.style.setProperty("--panel-" + name, value);
    if (!show[name] && (splitter === document.activeElement || panel.contains(document.activeElement)) && !button.hidden)
      button.focus({ preventScroll: true });
    splitter.inert = panel.inert = !show[name];
    if (!preserve) {
      const closing = !show[name] && Boolean(before?.[name]) && (!fade || toggled === name);
      const heldWidth = Number.parseFloat(slot.style.getPropertyValue("--panel-content-width")) || 0;
      const clipping = before && !fade && (closing || (show[name] && (!before[name] || heldWidth)));
      slot.hidden = !show[name] && !closing;
      slot.toggleAttribute("data-moving", Boolean(clipping));
      if (clipping) {
        // Keep the panel contents laid out while the slot reveals or clips them.
        slot.style.setProperty("--panel-content-width", Math.max(width, before[name], heldWidth) + "px");
      }
      else slot.style.removeProperty("--panel-content-width");
    }
    splitter.hidden = slot.hidden;
    splitter.toggleAttribute("data-dragging", drag?.name === name);
    splitter.toggleAttribute("data-collapse", drag?.name === name && drag.collapse);
    splitter.setAttribute("aria-valuemin", String(panelLimits[name].min));
    splitter.setAttribute("aria-valuemax", String(panelWidth(name, panelLimits[name].max, budget - widths[otherPanel(name)])));
    splitter.setAttribute("aria-valuenow", String(width));
    splitter.setAttribute("aria-valuetext", drag?.name === name && drag.collapse ? "松开以隐藏" + label : width + " 像素");
    button.setAttribute("aria-expanded", String(show[name]));
    button.setAttribute("aria-label", (show[name] ? "隐藏" : "显示") + label);
    button.title = (show[name] ? "隐藏" : "显示") + label;
  }

  if (!before) return;
  const animations: Animation[] = [];
  if (fade) {
    const panel = elements[toggled].panel;
    const opening = show[toggled];
    const options: KeyframeAnimationOptions = { duration: 150, easing: "ease-out", fill: "both" };
    if (!opening && before[toggled]) {
      const other = otherPanel(toggled);
      const held = widthFrame({ ...widths, [toggled]: before[toggled],
        [other]: Math.min(widths[other], before[other]) });
      animations.push(layout.animate([held, held], options));
    }
    if (!elements[toggled].slot.hidden) animations.push(panel.animate([
      { opacity: before[toggled] ? opacity : 0 }, { opacity: opening ? 1 : 0 },
    ], options));
  } else if (panelNames.some(name => before[name] !== widths[name])) {
    animations.push(layout.animate([widthFrame(before), widthFrame(widths)], {
      duration: 240, easing: expandEase, fill: "both",
    }));
  }
  if (!animations.length) return;
  const motion = { widths, animations };
  panelsState.motion = motion;
  animations[0].onfinish = () => {
    if (panelsState.motion === motion) finishPanelMotion();
  };
}

async function savePanel(name: PanelName, field: "visible" | "width", value: boolean | number | null) {
  const next = { ...preference(name) };
  if (field === "visible") next.visible = value === true;
  else next.width = typeof value === "number" ? value : undefined;
  const token = Symbol();
  panelsState.pending[name] = { preference: next, token };
  if (field === "width") panelsState.pendingPriority = { name, token };
  syncPanels(field === "visible" ? name : undefined);
  await call("panelPreference", name, field, value);
  if (panelsState.pending[name]?.token === token) delete panelsState.pending[name];
  if (panelsState.pendingPriority?.token === token) panelsState.pendingPriority = undefined;
  syncPanels();
}

export function togglePanel(name: PanelName) {
  if (!view || elements[name].button.hidden) return;
  endDrag();
  void savePanel(name, "visible", !preference(name).visible);
}

function endDrag(commit = false) {
  const drag = panelsState.drag;
  if (!drag) return;
  panelsState.drag = undefined;
  if (panelsState.frame !== undefined) cancelAnimationFrame(panelsState.frame);
  panelsState.frame = undefined;
  const splitter = elements[drag.name].splitter;
  if (splitter.hasPointerCapture(drag.pointerId)) splitter.releasePointerCapture(drag.pointerId);
  if (commit && drag.collapse) void savePanel(drag.name, "visible", false);
  else if (commit && drag.width !== drag.startWidth) void savePanel(drag.name, "width", drag.width);
  else syncPanels();
}

export function resizePanels() {
  clearPanelMotion();
  if (panelsState.drag) endDrag();
  else syncPanels();
}

function track(name: PanelName, event: PointerEvent) {
  const drag = panelsState.drag;
  if (!drag || drag.name !== name || drag.pointerId !== event.pointerId) return;
  const target = drag.startWidth + elements[name].direction * (event.clientX - drag.startX);
  drag.width = panelWidth(name, target, drag.maximum);
  drag.collapse = target < panelLimits[name].min - 36;
  if (panelsState.frame === undefined) panelsState.frame = requestAnimationFrame(() => {
    panelsState.frame = undefined;
    syncPanels();
  });
}

for (const name of panelNames) {
  const { splitter, direction } = elements[name];
  splitter.addEventListener("pointerdown", event => {
    if (!view || event.button !== 0 || !event.isPrimary || panelsState.drag || splitter.inert) return;
    event.preventDefault();
    splitter.focus({ preventScroll: true });
    const { budget, widths } = geometry();
    const other = otherPanel(name);
    const width = panelsState.motion ? shownWidth(name) : widths[name];
    const otherWidth = panelsState.motion && widths[other] ? shownWidth(other) : widths[other];
    panelsState.drag = { name, startX: event.clientX, startWidth: width, width, otherWidth,
      maximum: budget - otherWidth, pointerId: event.pointerId, collapse: false };
    splitter.setPointerCapture(event.pointerId);
    syncPanels();
  });
  splitter.addEventListener("pointermove", event => track(name, event));
  splitter.addEventListener("pointerup", event => {
    if (panelsState.drag?.pointerId !== event.pointerId) return;
    track(name, event);
    endDrag(true);
  });
  for (const eventType of ["pointercancel", "lostpointercapture"] as const) {
    splitter.addEventListener(eventType, event => {
      if (panelsState.drag?.pointerId === event.pointerId) endDrag();
    });
  }
  splitter.addEventListener("dblclick", () => { if (view) void savePanel(name, "width", null); });
  splitter.addEventListener("keydown", event => {
    if (!view || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    if (panelsState.drag) {
      if (event.key === "Escape") { event.preventDefault(); endDrag(); }
      return;
    }
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      togglePanel(name);
      return;
    }
    const { budget, widths } = geometry();
    const step = event.shiftKey ? 32 : 8;
    const targets: Record<string, number> = {
      Home: panelLimits[name].min, End: panelLimits[name].max,
      ArrowLeft: widths[name] - direction * step, ArrowRight: widths[name] + direction * step,
    };
    if (!Object.hasOwn(targets, event.key)) return;
    event.preventDefault();
    const width = panelWidth(name, targets[event.key], budget - widths[otherPanel(name)]);
    if (width !== widths[name]) void savePanel(name, "width", width);
  });
}
window.addEventListener("blur", () => endDrag());

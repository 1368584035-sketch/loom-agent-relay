import { contextBridge, ipcRenderer } from "electron";

const calls = ["snapshot", "project", "createProject", "demo", "removeProject", "trashProject", "trashTask", "task", "create", "role", "models", "dispatch",
  "chooseAttachments", "attachBytes", "detachAttachment", "revealAttachment", "saveStages", "selectStage",
  "change", "next", "retry", "stop", "reload", "approval", "decision",
  "codexHistory", "binary", "preference", "panelPreference", "detectConnection", "refreshModels", "automaticBinary", "diagnostics", "settingsFolder", "copyCode", "openApp", "folder", "artifact", "readArtifact", "exportEvents", "removeQueued"];
const events = new Set(["update", "menu", "error", "stream"]);

contextBridge.exposeInMainWorld("relay", {
  call: (name: string, ...args: unknown[]) => {
    if (!calls.includes(name)) throw new Error("Unsupported action");
    return ipcRenderer.invoke("relay:" + name, ...args);
  },
  on: (name: string, callback: (payload: unknown) => void) => {
    if (!events.has(name)) throw new Error("Unsupported event");
    ipcRenderer.on("relay:" + name, (_event, payload) => callback(payload));
  },
});

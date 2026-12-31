import type { StreamPacket } from "../types.js";
import { bridgeApi, receiveStream, showFrame, streamState } from "./state.mjs";

let pendingFrame: number | undefined;

export function initStream() {
  bridgeApi.on("stream", payload => {
    receiveStream(payload as StreamPacket);
    if (pendingFrame !== undefined || !streamState.dirty.size) return;
    pendingFrame = requestAnimationFrame(() => {
      pendingFrame = undefined;
      const runs = new Set(streamState.dirty);
      streamState.dirty.clear();
      if (runs.size) showFrame(runs);
    });
  });
}

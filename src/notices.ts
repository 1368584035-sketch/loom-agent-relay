import type { View } from "./types";

type NoticeView = Pick<View, "root" | "task" | "approval">;

export function noticeFor(previous: NoticeView | undefined, next: NoticeView) {
  if (!previous?.task || !next.task || previous.root !== next.root || previous.task.id !== next.task.id) return;
  if (next.approval && next.approval.key !== previous.approval?.key) return "有一项工具操作等待审批。";
  if (next.task.phase === "decision" && previous.task.phase !== "decision") return "有一项接力决定等待确认。";
  const saved = next.task.artifacts.at(-1);
  if (saved && !previous.task.artifacts.some(item => item.run === saved.run && item.hash === saved.hash))
    return "本棒产物已保存。";
}

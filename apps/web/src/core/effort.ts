import type { Effort } from "./ipc/chat";

export const levels: Record<Effort | "auto", [string, string]> = {
  auto: ["Auto", "自动"],
  minimal: ["Minimal", "极低"],
  low: ["Low", "低"],
  medium: ["Medium", "中等"],
  high: ["High", "高"],
  xhigh: ["Extra high", "极高"],
  max: ["Maximum", "最高"],
  off: ["Off", "关闭"],
  on: ["On", "开启"],
};

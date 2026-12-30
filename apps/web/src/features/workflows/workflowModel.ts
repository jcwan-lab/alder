import type { WorkPhase, WorkSummary } from "../../core/ipc/work.ts";
import type { Project } from "../../core/preview/research.ts";
import { feishuTask } from "../../core/preview/feishuTask.ts";

export type WorkflowRow = { project: Project; item: WorkSummary };
export type WorkflowFilter = "all" | "active" | "completed" | "other";

export function bucket(phase: WorkPhase): Exclude<WorkflowFilter, "all"> {
  if (phase === "completed") return "completed";
  if (phase === "queued" || phase === "running" || phase === "blocked") return "active";
  return "other";
}

export function workflowTitle(item: WorkSummary, say: (en: string, zh: string) => string) {
  return item.origin === "feishu"
    ? item.brief || item.question || say(...feishuTask(item.goal).title)
    : item.goal;
}

// Older sessions may have only the timestamp of the triggering message.
export function timestamp(item: Pick<WorkSummary, "created_at_ms" | "source">) {
  const ms = item.created_at_ms ?? item.source?.created;
  return ms && Number.isSafeInteger(ms) && ms > 0 && ms <= 8_640_000_000_000_000 ? ms : 0;
}

export function workflowDate(ms: number) {
  if (!ms) return "";
  const d = new Date(ms);
  return [d.getFullYear(), String(d.getMonth()+1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("-");
}

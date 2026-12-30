import { feishuTask } from "./feishuTask.ts";
import type { WorkDetail, WorkPin } from "../ipc/work.ts";
import type { Project } from "./research.ts";
import { chatTitle, titleLimit } from "./recentChats.ts";
import type { Chat, Copy, WorkSource } from "./workspace.ts";

export function isWorkPin(value: unknown): value is WorkPin {
  if (!value || typeof value !== "object" || Object.keys(value).length !== 3) return false;
  const id = (s: unknown) => typeof s === "string" && /^[a-f0-9]{32}$/.test(s);
  return "work_session_id" in value && id(value.work_session_id) &&
    "run_id" in value && id(value.run_id) && "revision" in value &&
    typeof value.revision === "number" && Number.isSafeInteger(value.revision) && value.revision > 0;
}

// Desktop snapshots use the same allowlisted shape as a cited turn.
export function sourceOf(pin: WorkPin): WorkSource {
  return { item: pin.work_session_id, run: pin.run_id, number: pin.revision };
}

export function pinFrom(source: WorkSource): WorkPin {
  return { work_session_id: source.item, run_id: source.run, revision: source.number };
}

export function validSource(source: WorkSource) {
  return !!source && Object.keys(source).length === 3 && isWorkPin(pinFrom(source));
}

// Only the pointer is durable. The work service checks permission again for every question.
export function workflowChat(project: Project, record: WorkDetail, id: string): Chat | undefined {
  const { work_session_id, run_id, revision } = record;
  const workflow = { work_session_id, run_id, revision };
  if (record.origin === "synthetic" || !project.mainConversationId || !project.revision || !isWorkPin(workflow) ||
      !/^[a-f0-9]{32}$/.test(id) || id === project.mainConversationId ||
      project.id !== record.project.project_id || project.stationId !== record.project.station_id ||
      project.revision !== record.project.revision || record.phase !== "completed" ||
      !record.receipt || record.receipt.model !== record.model ||
      !record.delivery?.draft || !record.delivery.evidence.length) return;
  // Keep third-party text out of titles, including when a grant later expires.
  const goal = chatTitle(Array.from(record.goal.trim()).slice(0, titleLimit).join(""));
  const title: Copy = record.origin === "feishu" ? feishuTask(record.goal).title
    : goal ? [goal, goal] : ["Workflow discussion", "工作流讨论"];
  return { id, projectId: project.id, title, renamed: true, workflow: sourceOf(workflow), turns: [] };
}

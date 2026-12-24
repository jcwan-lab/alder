import { invoke } from "@tauri-apps/api/core";
import { RunKind, TaskStatus } from "../enums";
import type { SampleReport } from "./sample";
import { numericInput, validateResult, type Snapshot, type Result } from "./taskTypes";
import type { Study } from "../preview/workspace";

export const key = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
type Ref = Pick<Snapshot, "run_id" | "conversation_id">;
const ref = (r: Ref) => ({ run_id: r.run_id, conversation_id: r.conversation_id });
export const current = (r: Ref) => invoke<Snapshot>("get_run", { payload: ref(r) });
export const active = (r: Snapshot) => r.status === TaskStatus.PENDING || r.status === TaskStatus.RUNNING;
export const retained = (before = 0) =>
  invoke<{ runs: Snapshot[]; next_before: number | null }>("list_runs", { payload: { before, limit: 20 } });
export type Action = "pause_run" | "resume_run" | "cancel_run";
export const control = (r: Snapshot, action: Action) =>
  invoke<Snapshot>(action, { payload: { ...ref(r), version: r.version } });
export function startPayload(study: Study, conversation_id: string) {
  return {
    kind: RunKind.RESEARCH,
    request_id: key(),
    conversation_id,
    message_id: key(),
    source: study.input.source,
    goal: study.goal,
    ...numericInput(study.input),
    keep: study.keep ?? false,
    pause_before_analysis: study.pause ?? false,
  };
}
export async function start(payload: ReturnType<typeof startPayload>) {
  try {
    return await invoke<Snapshot>("start_run", { payload });
  } catch (error) {
    if (error === "run_conflict" || error === "busy" || error === "invalid_request") throw error;
    const saved = await current({ run_id: payload.request_id, conversation_id: payload.conversation_id });
    if (
      saved.message_id !== payload.message_id ||
      saved.goal !== payload.goal ||
      saved.source !== payload.source
    )
      throw error;
    return saved;
  }
}
type Replay = { snapshot: Snapshot; events: (Ref & { seq: number })[] };
export async function follow(run: Snapshot) {
  const { events, snapshot } = await invoke<Replay>("subscribe_run", {
    payload: { ...ref(run), after_seq: run.last_seq },
  });
  if (
    snapshot.run_id !== run.run_id ||
    snapshot.conversation_id !== run.conversation_id ||
    events.length + run.last_seq !== snapshot.last_seq ||
    events.some(
      (e, i) =>
        e.run_id !== run.run_id ||
        e.conversation_id !== run.conversation_id ||
        e.seq !== run.last_seq + i + 1,
    )
  )
    return current(run);
  return snapshot;
}
type Page = Result &
  Ref & { version: number; offset: number; next_offset: number | null; inspection: SampleReport | null };
async function page(run: Snapshot, offset: number) {
  const part = await invoke<Page>("get_artifact_page", {
    payload: { ...ref(run), version: run.version, offset },
  });
  if (
    part.run_id !== run.run_id ||
    part.conversation_id !== run.conversation_id ||
    part.version !== run.version ||
    part.offset !== offset
  )
    throw new Error("artifact_mismatch");
  return part;
}
export async function artifact(run: Snapshot, input: Study["input"], signal: AbortSignal) {
  const result: Result = { metrics: [], differences: [] };
  let offset = 0;
  while (offset < run.size) {
    signal.throwIfAborted();
    const part = await page(run, offset);
    const count = part.metrics.length + part.differences.length;
    if (
      !count ||
      count > 96 ||
      part.inspection ||
      part.next_offset !== (offset + count === run.size ? null : offset + count)
    )
      throw new Error("invalid_page");
    offset += count;
    result.metrics.push(...part.metrics);
    result.differences.push(...part.differences);
  }
  return validateResult(input, result);
}
export async function inspectReceipts(conversation_id: string): Promise<SampleReport> {
  let task = await invoke<Snapshot>("start_run", {
    payload: {
      kind: RunKind.SAMPLE_INSPECTION,
      source: "sample",
      conversation_id,
      request_id: key(),
      message_id: key(),
    },
  });
  while (active(task)) {
    await new Promise((resolve) => setTimeout(resolve, 150));
    task = await follow(task);
  }
  if (task.status !== TaskStatus.COMPLETED) throw new Error("inspection_stopped");
  const { inspection } = await page(task, 0);
  if (!inspection) throw new Error("missing_inspection");
  return inspection;
}

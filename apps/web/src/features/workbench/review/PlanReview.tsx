import { useRef, useState } from "react";
import { FileText, Pencil, ChevronRight, Undo2 } from "lucide-react";
import { useBlocker } from "react-router-dom";
import { useDesk } from "../../../app/Workspace";
import { RunStatus } from "../../../core/enums";
import type { SampleFile } from "../../../core/ipc/sample";
import { destination, prioritize } from "../../../core/preview/fileOrganization";
import { validChanges, type Run, type Changes } from "../../../core/preview/workspace";
import { FileEvidence } from "../run/FileEvidence";

export function PlanReview({ run }: { run: Run }) {
  const { say, decide } = useDesk();
  const [file, open] = useState<SampleFile | null>(null);
  const confirmDialog = useRef<HTMLDialogElement>(null);
  const [edits, edit] = useState<Changes>({});
  const [selected, select] = useState<string[]>([]);
  const [filter, filterBy] = useState<"all" | "move" | "keep">("all");
  const review = run.status === RunStatus.WAITING_APPROVAL;
  const committed = run.status === RunStatus.COMMITTED;
  const dirty = review && (selected.length > 0 || Object.keys(edits).length > 0);
  const blocker = useBlocker(!!file || dirty);
  const proposal = (name: string) => edits[name] ?? destination(name);
  const changes = Object.fromEntries(selected.map((n) => [n, proposal(n)]));
  const valid = validChanges(run, changes);
  const movable = (f: SampleFile) => !!destination(f.name) && !f.duplicate;
  const rows = prioritize(run.report!.files, run.focus ?? "all").filter(
    (f) => filter === "all" || movable(f) === (filter === "move"),
  );
  const visible = rows.filter(movable).map((f) => f.name);
  const hidden = selected.filter((name) => !visible.includes(name)).length;
  const count = Object.keys(run.changes).length;
  function closeFile() {
    open(null);
    if (blocker.state === "blocked") blocker.reset();
  }
  return (
    <>
      {review && (
        <div className="tabs compact">
          {(["all", "move", "keep"] as const).map((f, i) => (
            <button key={f} aria-pressed={filter === f} onClick={() => filterBy(f)}>
              {[say("All", "全部"), say("Suggested moves", "建议移动"), say("Keep", "原地保留")][i]}
            </button>
          ))}
          {!!visible.length && (
            <label>
              <input
                type="checkbox"
                checked={visible.every((n) => selected.includes(n))}
                onChange={(e) =>
                  select(
                    e.target.checked
                      ? [...new Set([...selected, ...visible])]
                      : selected.filter((n) => !visible.includes(n)),
                  )
                }
              />
              {say("Select visible", "全选可移动项")}
            </label>
          )}
        </div>
      )}
      <div className="card records">
        {rows.map((f) => {
          const can = review && movable(f);
          const target = review ? (can ? proposal(f.name) : "") : run.changes[f.name];
          return (
            <div className="file" key={f.name}>
              {can ? (
                <input
                  type="checkbox"
                  aria-label={f.name}
                  checked={selected.includes(f.name)}
                  onChange={(e) =>
                    select(e.target.checked ? [...selected, f.name] : selected.filter((n) => n !== f.name))
                  }
                />
              ) : (
                <FileText size={16} />
              )}
              <div className="file-body">
                <button onClick={() => open(f)}>{f.name}</button>
                {can ? (
                  <label className="edit">
                    <Pencil size={13} />
                    <input
                      aria-label={say("Destination for ", "目标路径 ") + f.name}
                      value={target}
                      onChange={(e) => edit({ ...edits, [f.name]: e.target.value })}
                    />
                  </label>
                ) : (
                  <small>
                    {target
                      ? (committed ? "→ " : say("Restored from ", "已从此处恢复 ")) + target
                      : f.duplicate
                        ? say("Duplicate · keep", "重复 · 保留")
                        : !destination(f.name)
                          ? say("Date unknown · keep", "日期不明 · 保留")
                          : say("Unchanged", "未变更")}
                  </small>
                )}
              </div>
              <button
                className="icon"
                aria-label={say("Evidence for ", "查看依据 ") + f.name}
                onClick={() => open(f)}
              >
                <ChevronRight size={17} />
              </button>
            </div>
          );
        })}
      </div>
      <footer className="reviewbar">
        {review ? (
          <>
            <small>
              {say(selected.length + " selected", "已选 " + selected.length + " 项")}
              {!!hidden && say(" · " + hidden + " hidden", " · 隐藏 " + hidden + " 项")}
              {!!selected.length &&
                !valid &&
                say(" · Check PDF paths and duplicates", " · 请检查 PDF 路径和重名")}
            </small>
            <button className="secondary" onClick={() => confirmDialog.current?.showModal()}>
              {say("Reject", "驳回")}
            </button>
            <button
              className="primary"
              disabled={!valid}
              onClick={() => {
                decide(run.id, RunStatus.COMMITTED, changes);
              }}
            >
              {say("Simulate approval", "模拟批准")} · {selected.length}
            </button>
          </>
        ) : (
          <>
            <small>{say("Simulation only. No files were changed.", "仅演示，未改动任何文件。")}</small>
            {committed && (
              <button className="secondary" onClick={() => confirmDialog.current?.showModal()}>
                <Undo2 size={14} />
                {say("Simulate undo", "模拟撤销")} · {count}
              </button>
            )}
          </>
        )}
      </footer>
      <dialog ref={confirmDialog} className="card settings confirm" aria-labelledby="confirm-title">
        <h2 id="confirm-title">
          {review
            ? say("Reject this sample plan?", "驳回这份示例计划？")
            : say("Undo all " + count + " simulated moves?", "确认撤销本批次 " + count + " 项模拟移动？")}
        </h2>
        <p>{say("No personal files will change.", "不会改动个人文件。")}</p>
        <div className="row">
          <button className="secondary" onClick={() => confirmDialog.current?.close()}>
            {say("Cancel", "取消")}
          </button>
          <button
            className="primary"
            onClick={() => {
              confirmDialog.current?.close();
              decide(run.id, review ? RunStatus.REJECTED : RunStatus.ROLLED_BACK);
            }}
          >
            {say("Confirm", "确认")}
          </button>
        </div>
      </dialog>
      {file && <FileEvidence item={file} close={closeFile} />}
      {blocker.state === "blocked" && !file && (
        <div className="shade" role="alertdialog" aria-modal="true">
          <div className="card settings">
            <h2>{say("Discard your review edits?", "放弃尚未提交的编辑？")}</h2>
            <div className="row">
              <button autoFocus className="secondary" onClick={() => blocker.reset()}>
                {say("Stay", "留在此处")}
              </button>
              <button className="primary" onClick={() => blocker.proceed()}>
                {say("Discard", "放弃草稿")}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

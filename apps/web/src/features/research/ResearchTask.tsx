import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { detail } from "../../app/navigation/paths";
import { useDesk } from "../../app/Workspace";
import * as tasks from "../../core/ipc/tasks";
import { TaskStatus } from "../../core/enums";
import type { Report } from "../../core/preview/research";
import type { Result } from "../../core/ipc/taskTypes";
import { StudyProgress } from "../workbench/run/TaskProgress";
import { studyStatus, studySteps } from "../../core/preview/taskView";
import { ResearchReport } from "./ResearchReport";
import { ComparisonReport } from "./ComparisonReport";

export function ResearchTask({ report }: { report: Report }) {
  if (!report.backend) return <Finished report={report} />;
  return <BackendTask report={report} />;
}
function Finished({ report }: { report: Report }) {
  return report.facts ? <ComparisonReport report={report} /> : <ResearchReport report={report} />;
}

function BackendTask({ report }: { report: Report }) {
  const { say, label, syncStudy,cacheResult } = useDesk();
  const snapshot = report.backend!;
  const { source, facts, posts, syncFailed } = report;
  const [result, setResult] = useState<Result>();
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [stale, setStale] = useState(false);
  useEffect(() => {
    if (snapshot.status !== TaskStatus.COMPLETED || syncFailed) return;
    const abort = new AbortController();
    void tasks.artifact(snapshot, { source, facts, posts }, abort.signal).then(
      (data) => {
        if (!abort.signal.aborted){setResult(data);cacheResult(snapshot,data)}
      },
      () => {
        if (!abort.signal.aborted) setFailed(true);
      },
    );
    return () => abort.abort();
  }, [snapshot, source, facts, posts, syncFailed,cacheResult]);
  async function act(action?: tasks.Action) {
    if (busy) return;
    setBusy(true);
    setStale(false);
    setFailed(false);
    try {
      if (action) syncStudy(snapshot, await tasks.control(snapshot, action));
      else {
        syncStudy(snapshot, await tasks.current(snapshot));
      }
    } catch {
      setStale(true);
      try {
        syncStudy(snapshot, await tasks.current(snapshot));
      } catch {
        syncStudy(snapshot);
      }
    } finally {
      setBusy(false);
    }
  }
  if (result) return <Finished report={{ ...report, ...result }} />;
  const paused = snapshot.status === TaskStatus.PAUSED;
  const active = tasks.active(snapshot);
  const error = failed || report.syncFailed;
  const title =
    snapshot.status === TaskStatus.COMPLETED
      ? say("Loading results", "读取结果")
      : paused
        ? say("Paused", "已暂停")
        : label(studyStatus(report));
  const { labels, index } = studySteps(report);
  return (
    <div className="scroll">
      <section className="content research-report">
        <div className="row">
          <span className="badge">Python · {report.id.slice(0, 8)}</span>
          <Link to={detail("conversation", report.chatId)} className="secondary">
            {say("Chat", "查看会话")}
          </Link>
        </div>
        <h1>{label(report.title)}</h1>
        <StudyProgress report={report} />
        <article className="card chart-panel" aria-live="polite">
          <h2>{error ? say("Could not load this task", "暂时无法读取任务") : title}</h2>
          {paused && (
            <p>
              {say("Next step", "下一步")} · {labels[index] && label(labels[index])}
            </p>
          )}
          <p>
            {snapshot.keep
              ? say(
                  "Saved on this Mac. Interrupted studies wait for you to resume.",
                  "已保存在本机。若执行中断，重启后需手动继续。",
                )
              : report.retained ? say("The finished report will be saved locally.","完成后会在本机保存报告。") : say("This task ends when the local session closes.", "仅本次会话有效，关闭本机服务后清空。")}
          </p>
          {stale && (
            <p role="alert">
              {say("Action not confirmed. Checking the latest state.", "未能确认操作，已重新查询任务状态。")}
            </p>
          )}
          <div className="line">
            {error ? (
              <button className="secondary" disabled={busy} onClick={() => void act()}>
                {say("Refresh", "重新查询")}
              </button>
            ) : (
              (active || paused) && (
                <>
                  <button
                    className="primary"
                    disabled={busy}
                    onClick={() => void act(paused ? "resume_run" : "pause_run")}
                  >
                    {paused ? say("Resume", "继续研究") : say("Pause", "暂停")}
                  </button>
                  <button className="secondary" disabled={busy} onClick={() => void act("cancel_run")}>
                    {say("Cancel study", "取消研究")}
                  </button>
                </>
              )
            )}
          </div>
        </article>
      </section>
    </div>
  );
}

import "./project-result.css";
import { keptReport } from "../../core/preview/desktop";
import { notifyWork } from "../../core/ipc/work";
import { WorkProposal } from "./WorkPanel";
import { coordinate, type TaskProposal } from "../../core/ipc/coordinator";
import { useState } from "react";
import { Link } from "react-router-dom";
import { useDesk } from "../../app/Workspace";
import { reportPath } from "../../app/navigation/paths";
import { type ProjectPanel } from "../../core/preview/projectActions";
import type { Project } from "../../core/preview/research";
import { WorkspaceAccess } from "./WorkspaceAccess";

type Props = {
  instruction: string;
  panel: ProjectPanel;
  project: Project;
  chatId: string;
  latest: boolean;
};
const fields: Record<string, [string, string]> = {
  objective: ["Goal", "目标"],
  stage: ["Stage", "阶段"],
  background: ["Background", "背景"],
  guide: ["Guide", "协作方式"],
  summary: ["Summary", "摘要"],
};
const statuses: Record<string, [string, string]> = {
  completed: ["Completed", "已完成"],
  pending: ["Pending", "等待中"],
  running: ["Running", "运行中"],
  paused: ["Paused", "已暂停"],
  cancelled: ["Cancelled", "已取消"],
  failed: ["Failed", "失败"],
};
export function ProjectResult({ panel, project, chatId, latest, instruction }: Props) {
  const { say, stations, reports, label } = useDesk();
  if (!panel.calls.length && panel.stop === "answer") return null;
  const station = project.folder ? project : stations.find((s) => s.id === project.stationId);
  return (
    <>
      <details className="footnote">
        <summary>
          {say("Model requests", "模型请求")} · {panel.usage.requests}　{say("Tool calls", "工具调用")} ·{" "}
          {panel.usage.calls}
        </summary>
        {panel.calls.map((c, i) => (
          <p key={i}>
            {c.name} · {c.status} ·{" "}
            {c.shared
              ? say("Sent to selected model", "已回传给所选模型")
              : say("Local result only", "结果仅本机可见")}
            {c.partial && say(" · Partial", " · 部分结果")}
          </p>
        ))}
        <small>
          {say("Reserved token estimate", "预留 Token 估算")} · {panel.usage.reserved_tokens}
        </small>
      </details>
      {panel.task &&
        panel.task.project.project_id === project.id &&
        (panel.task.intent.plan ? (
          <WorkProposal
            chatId={chatId}
            proposal={panel.task}
            project={project}
            instruction={instruction}
            enabled={latest && panel.task.project.revision === project.revision}
          />
        ) : (
          <TaskReview
            key={panel.task.proposal_id}
            proposal={panel.task}
            enabled={latest && panel.task.project.revision === project.revision}
          />
        ))}
      {panel.folder_needed &&
        latest &&
        (station?.folder ? (
          <WorkspaceAccess station={station} />
        ) : (
          <p>{say("No folder linked to this project.", "当前项目尚未关联文件夹。")}</p>
        ))}
      {panel.profile && (
        <section className="project-result">
          <strong>
            {say("Project profile", "项目档案")} · V{panel.profile.revision}
          </strong>
          {Object.entries(panel.profile.values).map(([key, value]) => (
            <p key={key}>
              {fields[key] ? say(...fields[key]) : key} · {value}
            </p>
          ))}
          {!Object.keys(panel.profile.values).length && (
            <p>{say("No available fields.", "没有可用字段。")}</p>
          )}
        </section>
      )}
      {panel.progress && (
        <section className="project-result">
          <strong>{say("Project progress · verified tasks", "项目进展 · 已核验的任务")}</strong>
          {panel.progress.receipts.map((row) => {
            const report = reports.find(
              (r) => r.id === row.run && (r.projectId ?? r.linkedProjectId) === project.id,
            );
            return (
              <p key={row.run}>
                {report ? <Link to={reportPath(row.run)}>{label(report.title)}</Link> : row.run} ·{" "}
                {statuses[row.status] ? say(...statuses[row.status]) : row.status}{" "}
                {row.started && new Date(row.started).toLocaleDateString()}
              </p>
            );
          })}
          {panel.progress.archived.map((run) => {
            const report = reports.find(
              (r) => r.id === run && (r.projectId ?? r.linkedProjectId) === project.id,
            );
            return (
              report && (
                <p key={run}>
                  <Link to={reportPath(run)}>{label(report.title)}</Link> ·{" "}
                  {say("Saved report only · task receipt unavailable", "已保存报告 · 无可核验的任务回执")}
                </p>
              )
            );
          })}
          {!panel.progress.receipts.length && (
            <p>
              {say(
                "No matching task receipts. Overall progress is unknown.",
                "没有匹配的任务回执，无法据此判断实际进展。",
              )}
            </p>
          )}
          {panel.calls.some((c) => c.name === "get_project_progress" && c.partial) && (
            <small>{say("Partial coverage", "部分记录无法核实或未展示")}</small>
          )}
        </section>
      )}
    </>
  );
}
function TaskReview({ proposal, enabled }: { proposal: TaskProposal; enabled: boolean }) {
  const { say } = useDesk();
  const [result, setResult] = useState("");
  const [busy, setBusy] = useState(false);
  const { run_id } = proposal.intent;
  const resume = proposal.intent.action === "continue";
  async function confirm() {
    setBusy(true);
    try {
      const { task } = await coordinate({ op: "confirm", proposal });
      if (!task) throw Error("missing_receipt");
      notifyWork(proposal.project.project_id);
      setResult(say(...statuses[task.status]) + " · " + task.run_id);
    } catch {
      setResult(
        say("Action unavailable. Check project progress before retrying.", "操作已失效，请先核对项目进展。"),
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="project-result">
      <p>
        {resume ? say("Continue work", "续办任务") : say("Cancel run", "取消运行")}
        {proposal.intent.target && " · " + proposal.intent.target} · {run_id}
      </p>
      {resume && (
        <p>
          {say(
            "One new call to the original model using this instruction and the earlier work.",
            "将使用本轮指令和先前事项资料，向原模型再发送一次请求。",
          )}
        </p>
      )}
      {result ? (
        <p role="status">{result}</p>
      ) : (
        enabled && (
          <button className="secondary" disabled={busy} onClick={() => void confirm()}>
            {resume ? say("Confirm continuation", "确认续办") : say("Confirm cancellation", "确认取消")}
          </button>
        )
      )}
    </section>
  );
}

export function LocalProgress({ project }: { project: Project }) {
  const { say, label, reports, chats } = useDesk();
  const turns = chats.flatMap((c) =>
    c.turns.filter(
      (t) =>
        !t.runId &&
        !t.artifactEvent &&
        !t.localProgress &&
        t.startedAt &&
        (!t.phase || t.phase === "answered") &&
        c.projectId === project.id,
    ),
  );
  const saved = reports.filter(
    (r) =>
      (r.projectId ?? r.linkedProjectId) === project.id &&
      keptReport(r),
  );
  const recent = turns.reduce((max, t) => Math.max(max, t.startedAt ?? 0), 0);
  return (
    <div className="project-result">
      <strong>{say("Project progress · local records", "项目进展 · 本机记录")}</strong>
      <p>
        {say("Recorded stage · ", "项目档案中的阶段 · ")}
        {project.stage || say("Not specified", "未填写")}
      </p>
      <p>
        {say("Saved research reports · ", "已保存研究报告 · ")}
        {saved.length}
        {recent > 0 && say(" · Last conversation ", " · 最近一次交流 ") + new Date(recent).toLocaleString()}
      </p>
      {saved.slice(0, 3).map((r) => (
        <Link key={r.id} to={reportPath(r.id)}>
          {label(r.title)}
        </Link>
      ))}
      <small>
        {say(
          "These records do not establish completion. No folder was searched.",
          "这些记录无法判断实际完成度。本次未搜索目录。",
        )}
      </small>
    </div>
  );
}

import { Link, Navigate, useParams, useSearchParams } from "react-router-dom";
import { MessageSquare, ScanLine } from "lucide-react";
import { useDesk } from "../../app/Workspace";
import { detail, paths } from "../../app/navigation/paths";
import { RunStatus } from "../../core/enums";
import { matchesFocus } from "../../core/preview/fileOrganization";
import { ResearchScope } from "../research/ResearchScope";
import { ResearchTask } from "../research/ResearchTask";
import { FilingTask } from "./Filing";
import { PlanReview } from "./review/PlanReview";

export function RunDetailView() {
  const { runId } = useParams();
  const [params] = useSearchParams();
  const { runs, reports, say, label, statuses } = useDesk();
  const study = reports.find((item) => item.id === runId);
  if (study && params.get("view") === "permissions") return <ResearchScope report={study} />;
  if (study) return <ResearchTask key={study.id} report={study} />;
  const run = runs.find((r) => r.id === runId);
  if (!run) return <Navigate replace to={paths.runs} state={{ missing: true }} />;
  if (run.file)
    return <FilingTask key={run.id + ":" + run.file.version} file={run.file} chatId={run.chatId} />;
  const files = run.report?.files ?? [];
  const duplicates = files.filter((file) => matchesFocus(file, "duplicates")).length;
  const archive = files.filter((file) => matchesFocus(file, "archive")).length;
  const undated = files.filter((file) => matchesFocus(file, "undated")).length;
  return (
    <div className="scroll">
      <section className="content task">
        <div className="row">
          <h1>{label(run.title)}</h1>
          <Link className="secondary" to={detail("conversation", run.chatId)}>
            <MessageSquare size={14} />
            {say("View chat", "返回会话")}
          </Link>
        </div>
        <div className="line">
          <span className="badge">{statuses[run.status]}</span>
          {run.report && (
            <small>
              {run.source === "example"
                ? say("Example data", "示例数据")
                : say("Local inspection", "本机巡检")}{" "}
              · {run.report.steps} {say("tool calls", "次工具调用")}
            </small>
          )}
        </div>
        {run.status === RunStatus.FAILED ? (
          <p role="alert">
            {say(
              "Could not inspect the sample. Check the local connection.",
              "示例巡检失败，请检查本机连接。",
            )}{" "}
            <Link to={paths.runtime}>{say("Runtime", "运行环境")}</Link>
          </p>
        ) : !run.report ? (
          <p role="status">
            <ScanLine size={18} />
            {say("Inspecting synthetic PDFs…", "正在巡检合成 PDF…")}
          </p>
        ) : (
          <>
            <p className="findings">
              {say(
                `${duplicates} duplicate · ${archive} ready to file · ${undated} missing a date`,
                `重复 ${duplicates} 份 · 可按月归档 ${archive} 份 · 日期不明 ${undated} 份`,
              )}
            </p>
            <p className="hint">
              {say(
                "Select a file to see evidence. Approvals and undo are simulated.",
                "点击文件查看依据。审批与撤销均为模拟操作。",
              )}
            </p>
            <details>
              <summary>{say("Inspection steps", "巡检步骤")}</summary>
              <p>
                {say(
                  "List sample files → Compare SHA-256 → Read four PDF excerpts",
                  "列出示例文件 → 比对 SHA-256 → 抽读四份 PDF",
                )}
              </p>
            </details>
            <PlanReview run={run} key={run.id} />
          </>
        )}
      </section>
    </div>
  );
}

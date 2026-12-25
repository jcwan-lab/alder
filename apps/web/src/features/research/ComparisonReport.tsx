import { ArrowLeft, ChevronRight, MessageSquare } from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import { detail, paths, reportPath } from "../../app/navigation/paths";
import { useDesk } from "../../app/Workspace";
import { localDifferences, templates, comparison } from "../../core/preview/comparisons";
import type { Report } from "../../core/preview/research";
import { StudyProgress } from "../workbench/run/TaskProgress";
import { ReportWorkspace } from "../workspaces/ReportWorkspace";
import { reportProject } from "../../core/preview/projects";
import { matchWorkspacePreference } from "../../core/preview/preferences";
import { RememberDetails } from "../memory/RememberDetails";
import { RememberPreference } from "./RememberPreference";
import { StudyButton } from "./StudyButton";

export function ComparisonReport({ report }: { report: Report }) {
  const { say, label, projects, preferences, memoryEnabled } = useDesk();
  const [params] = useSearchParams();
  const project = projects.find((p) => p.id === reportProject(report));
  const match = project?.revision
    ? matchWorkspacePreference({
        projectId: project.id,
        stationId: project.stationId,
        goal: report.goal,
        preferences,
        enabled: memoryEnabled,
      })
    : undefined;
  const activeRule = match?.outcome === "matched" ? match.applied : undefined;
  const requested = params.get("view");
  const view =
    requested === "report" || requested === "data" || requested === "sources"
      ? requested
      : (activeRule?.research?.default_view ?? "report");
  const facts = report.facts!;
  const values = report.differences ?? localDifferences(facts);
  const missing = values.filter((d) => d.baseline === null);
  const pairs = values.filter((d) => d.baseline !== null && d.index !== d.baseline);
  const format = (value: number) => String(value / 10000);
  return (
    <div className="scroll">
      <section className="content research-report">
        <div className="row">
          <span className="badge">
            {report.source === "sample"
              ? say("Fictional sample", "合成示例")
              : say("Pasted data", "粘贴数据")}{" "}
            · {report.backend ? "Python" : report.retained ? say("Local report","本机报告") : say("Preview", "预览")} · {report.id.slice(0, 8)}
          </span>
          {project && (
            <Link className="subtle" to={detail("project", project.id)}>
              <ArrowLeft size={14} />
              <span>{project.name}</span>
            </Link>
          )}
          <Link className="secondary" to={detail("conversation", report.chatId)}>
            <MessageSquare size={14} />
            {say("Chat", "查看会话")}
          </Link>
        </div>
        <h1>{label(report.title)}</h1>
        <StudyProgress report={report} />
        <div className="tabs">
          {(["report", "data", "sources"] as const).map((v, i) => (
            <Link
              replace
              key={v}
              to={reportPath(report.id, v)}
              aria-current={view === v ? "page" : undefined}
            >
              {[say("Report", "报告"), say("Data", "数据"), say("Sources", "来源")][i]}
            </Link>
          ))}
        </div>
        {view === "report" && (
          <>
            <article className="card chart-panel">
              <h2>
                {say(
                  pairs.length + " comparisons · " + missing.length + " unmatched",
                  pairs.length + " 项对比 · " + missing.length + " 条暂不可比",
                )}
              </h2>
              <p>
                {say(
                  "Differences use the first row in each matching group. A larger value may not be better.",
                  "每组以首行作基准。差值只表示数值变化，不能直接判定优劣。",
                )}
              </p>
              {pairs.map(({ index, baseline, delta }) => {
                const f = facts[index],
                  b = facts[baseline!];
                const unit = label(f.unit);
                const diffUnit = unit === "%" ? say("percentage points", "个百分点") : unit;
                return (
                  <details key={index} className="comparison">
                    <summary>
                      <div>
                        <strong>{label(f.metric)}</strong> · {label(f.subject)} {say("vs", "对比")}{" "}
                        {label(b.subject)}
                        <small>{label(f.context)}</small>
                      </div>
                      <b>
                        {delta! > 0 ? "+" : ""}
                        {format(delta!)} {diffUnit}
                      </b>
                      <ChevronRight size={14} />
                    </summary>
                    <div className="formula">
                      <strong>
                        {format(f.value)} − ({format(b.value)}) = {format(delta!)} {diffUnit}
                      </strong>
                      {[baseline!, index].map((i) => (
                        <p key={i}>
                          {say("Row ", "第 ")}
                          {i + 2}
                          {say("", " 行")} · {label(facts[i].subject)} · {format(facts[i].value)} {unit} ·{" "}
                          {label(facts[i].source)}
                        </p>
                      ))}
                    </div>
                  </details>
                );
              })}
              {missing.length > 0 && (
                <>
                  <h3>{say("No matching reference", "缺少同口径对照")}</h3>
                  {missing.map(({ index }) => {
                    const f = facts[index];
                    return (
                      <p key={index}>
                        {label(f.subject)} · {label(f.metric)} {format(f.value)} {label(f.unit)}
                        <br />
                        <small>
                          {label(f.context)} · {label(f.source)}
                        </small>
                      </p>
                    );
                  })}
                </>
              )}
            </article>
            <article className="card experiment">
              <h2>{say("What to verify next", "下一步核验")}</h2>
              <p>{comparison(report.goal) && label(templates[report.goal].check)}</p>
              <small>
                {say(
                  "Conditions match by exact label. Verify against the original source. No external verification or statistical significance test.",
                  "按填写的口径精确分组。请回到原始资料核实，未做外部查证或统计显著性检验。",
                )}
              </small>
            </article>
          </>
        )}
        {view === "data" && (
          <div className="card chart-panel">
            <h2>{say("Measurements", "原始数据")}</h2>
            <table>
              <thead>
                <tr>
                  {[
                    say("Row", "行"),
                    say("Subject", "对象"),
                    say("Metric", "指标"),
                    say("Value", "数值"),
                    say("Unit", "单位"),
                    say("Context", "口径"),
                  ].map((x) => (
                    <th key={x}>{x}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {facts.map((f, i) => (
                  <tr key={i}>
                    <td>{i + 2}</td>
                    <td>{label(f.subject)}</td>
                    <td>{label(f.metric)}</td>
                    <td>{format(f.value)}</td>
                    <td>{label(f.unit)}</td>
                    <td>{label(f.context)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {view === "sources" && (
          <article className="card chart-panel">
            <h2>
              {report.source === "sample"
                ? say("Fictional sources", "虚构示例来源")
                : say("Supplied references · unverified", "用户提供的出处 · 未独立核验")}
            </h2>
            {facts.map((f, i) => (
              <p key={i}>
                <strong>
                  {say("Row ", "第 ")}
                  {i + 2}
                  {say("", " 行")} · {label(f.source)}
                </strong>
                <br />
                {label(f.subject)} · {label(f.metric)} · {label(f.context)}
              </p>
            ))}
          </article>
        )}
        {view === "report" && <ReportWorkspace key={report.id} report={report} />}
        {project && (
          <div className="row memory-actions">
            {activeRule && (
              <small className="badge">
                {match?.matchedScope === "station"
                  ? say("Workspace default · v", "已应用工作站偏好 · v")
                  : say("Project default · v", "已应用项目偏好 · v")}
                {activeRule.version}
              </small>
            )}
            {match?.outcome === "conflict" && (
              <small role="status">
                {say("Conflicting saved defaults found. ", "检测到互斥的已保存偏好。")}{" "}
                <Link to={paths.preferences}>{say("Resolve in Settings", "前往设置处理")}</Link>
              </small>
            )}
            <RememberDetails key={"details-" + report.id} project={project} report />
            <RememberPreference key={report.id + project.id}
              project={project}
              goal={report.goal}
              view={view}
              sourceRunId={report.backend?.run_id}
            />
          </div>
        )}
        <div className="row report-foot">
          <small>
            {report.retained || report.backend?.keep
              ? say("Local report", "本机报告")
              : say("This window only", "仅当前窗口")}
          </small>
          <StudyButton
            key={project?.id}
            projectId={project?.id}
            pasteFor={report.source === "sample" ? report.goal : undefined}
          />
        </div>
      </section>
    </div>
  );
}

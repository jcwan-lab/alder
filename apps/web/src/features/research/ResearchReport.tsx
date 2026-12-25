import { useState } from "react";
import { ArrowLeft, ChevronRight, Lightbulb, MessageSquare, Table2 } from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import { detail, paths, reportPath } from "../../app/navigation/paths";
import { useDesk } from "../../app/Workspace";
import { analyze, type Dimension, type Report } from "../../core/preview/research";
import { StudyProgress } from "../workbench/run/TaskProgress";
import { ReportWorkspace } from "../workspaces/ReportWorkspace";
import { reportProject } from "../../core/preview/projects";
import { matchWorkspacePreference } from "../../core/preview/preferences";
import { RememberDetails } from "../memory/RememberDetails";
import { RememberPreference } from "./RememberPreference";
import { StudyButton } from "./StudyButton";

export function ResearchReport({ report }: { report: Report }) {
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
  const primary = report.goal === "ideas" ? "topic" : "account";
  const [dimension, setDimension] = useState<Dimension>(primary);
  const [selected, select] = useState<string>();
  const [exclude, setExclude] = useState(() => !!activeRule?.research?.exclude_outlier);
  const { posts } = report;
  const { peak, groups, high, low, topics } = analyze(posts, dimension, exclude, report.metrics);
  const max = Math.max(1, high);
  const current = groups.find((g) => g.name[0] === selected);
  const repeated = topics.length >= 2;
  const source =
    report.source === "sample" ? say("Fictional sample", "合成示例") : say("Pasted table", "粘贴数据");
  function change(next: Dimension) {
    select(undefined);
    setDimension(next);
  }
  return (
    <div className="scroll">
      <section className="content research-report">
        <div className="row">
          <span className="badge">
            {source} · {report.backend ? "Python · " : ""}
            {report.id.slice(0, 8)}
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
          {(["report", "data", "sources"] as const).map((key, i) => (
            <Link
              key={key}
              replace
              to={reportPath(report.id, key)}
              aria-current={view === key ? "page" : undefined}
            >
              {[say("Report", "报告"), say("Data", "数据"), say("Sources", "来源")][i]}
            </Link>
          ))}
        </div>
        {view === "report" && (
          <>
            <div className="card chart-panel">
              <div className="row">
                <h2>{say("Median likes at day 7", "发布后第七天 · 点赞中位数")}</h2>
                <div className="tabs compact">
                  <button aria-pressed={dimension === "account"} onClick={() => change("account")}>
                    {say("Accounts", "按账号")}
                  </button>
                  <button aria-pressed={dimension === "topic"} onClick={() => change("topic")}>
                    {say("Topics", "按选题")}
                  </button>
                </div>
              </div>
              <p aria-live="polite">
                {groups.length === 1
                  ? say(
                      "Only one group. A comparison needs another group.",
                      "只有一组数据，暂时无法横向比较。",
                    )
                  : low === high
                    ? say("All groups have the same median.", "各组的点赞中位数相同。")
                    : say(
                        "Medians range from " +
                          low +
                          " to " +
                          high +
                          " likes, a gap of " +
                          (high - low) +
                          ".",
                        "各组点赞中位数从 " + low + " 到 " + high + "，相差 " + (high - low) + " 个赞。",
                      )}
              </p>
              <p className="hint">
                {say(
                  "Select a bar to see how the middle value was calculated.",
                  "点击条形图查看中位数怎么算，以及对应的作品。",
                )}
              </p>
              {groups.map((group) => (
                <button
                  className="metric-row"
                  key={group.name[0]}
                  aria-pressed={group === current}
                  onClick={() => select(group === current ? undefined : group.name[0])}
                >
                  <span title={label(group.name)}>{label(group.name)}</span>
                  <span className="metric-track">
                    <span style={{ width: (group.median / max) * 100 + "%" }} />
                  </span>
                  <small>
                    {say(
                      group.rows.length === 1 ? "1 post" : group.rows.length + " posts",
                      group.rows.length + " 条",
                    )}
                  </small>
                  <strong>{group.median}</strong>
                  <ChevronRight size={15} />
                </button>
              ))}
              {current && (
                <div className="formula" aria-live="polite">
                  <strong>
                    {label(current.name)} ·{" "}
                    {current.left === current.right
                      ? current.median
                      : "(" + current.left.likes + " + " + current.right.likes + ") ÷ 2 = " + current.median}
                  </strong>
                  <p>
                    {say(
                      "Sorted by likes. Highlighted rows determine the median.",
                      "按点赞数排序，高亮行参与中位数计算。",
                    )}
                  </p>
                  {current.rows.map((row) => (
                    <div className="row" key={row.line}>
                      <span>
                        {say("Row " + row.line, "第 " + row.line + " 行")} · {label(row.account)} / {row.work}{" "}
                        · {label(row.topic)}
                      </span>
                      <b className={row === current.left || row === current.right ? "badge" : ""}>
                        {row.likes}
                      </b>
                    </div>
                  ))}
                </div>
              )}
              {peak && (
                <label className="line">
                  <input
                    type="checkbox"
                    checked={exclude}
                    onChange={(e) => {
                      setExclude(e.target.checked);
                      select(undefined);
                    }}
                  />
                  {say("Recalculate without the top post", "排除点赞最高的一条后重算")} ·{" "}
                  {label(peak.account)} / {peak.work} ({peak.likes})
                </label>
              )}
              <small>
                {say(
                  "Likes only. Views and follower changes are unknown. Small groups may be misleading.",
                  "仅统计点赞。播放量和涨粉未知，少量样本不能代表长期趋势。",
                )}
              </small>
            </div>
            {report.goal === "ideas" && (
              <article className="card experiment">
                <h2 className="line">
                  <Lightbulb size={18} />
                  {say("Two-week experiment", "两周选题实验")}
                </h2>
                {repeated ? (
                  <>
                    <p>
                      {say(
                        "Test two recurring topics with the highest median likes. Medians are in parentheses.",
                        "从至少出现两次的选题中，取本组点赞中位数靠前的两类做对照，括号里是各自的中位数。",
                      )}
                    </p>
                    <p>
                      <strong>
                        {say("Week 1", "第一周")} · {label(topics[0].name)} ({topics[0].median})
                      </strong>
                      　{say("Use one practical example.", "用一个真实问题做演示。")}
                    </p>
                    <p>
                      <strong>
                        {say("Week 2", "第二周")} · {label(topics[1].name)} ({topics[1].median})
                      </strong>
                      　{say("Keep the format and posting time similar.", "沿用相近的时长、形式和发布时间。")}
                    </p>
                    <small>
                      {say(
                        "Review each after seven days. Repeat before attributing any difference to the topic.",
                        "各发布七天后比较点赞。若差异不稳定，继续取样，不能断言选题导致增长。",
                      )}
                    </small>
                  </>
                ) : (
                  <p>
                    {say(
                      "Add at least two posts for each of two topics before choosing an experiment.",
                      "至少需要两类选题、每类两条作品，才建议安排对照实验。",
                    )}
                  </p>
                )}
              </article>
            )}
          </>
        )}
        {view === "data" && (
          <div className="card chart-panel">
            <h2 className="line">
              <Table2 size={17} />
              {say("Original posts", "原始作品")} · {posts.length}
            </h2>
            <p className="hint">
              {say(
                "All rows, before report filters. Day 7 likes only.",
                "保留筛选前的全部原始行，点赞均为第七天数据。",
              )}
            </p>
            <table>
              <thead>
                <tr>
                  {[
                    say("Row", "行"),
                    say("Account", "账号"),
                    say("Post ID", "作品 ID"),
                    say("Topic", "选题"),
                    say("Likes", "点赞"),
                  ].map((t) => (
                    <th key={t}>{t}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {posts.map((p) => (
                  <tr key={p.line}>
                    <td>{p.line}</td>
                    <td>{label(p.account)}</td>
                    <td>{p.work}</td>
                    <td>{label(p.topic)}</td>
                    <td>{p.likes}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {view === "sources" && (
          <div className="card chart-panel">
            <h2>
              {source} ·{" "}
              {say(posts.length === 1 ? "1 post" : posts.length + " posts", posts.length + " 条作品")}
            </h2>
            <p>
              {report.source === "sample"
                ? say(
                    "All creators, topics and counts are fictional. No platform was queried.",
                    "账号、选题和点赞均为虚构示例，没有查询任何平台。",
                  )
                : say(
                    "You supplied the rows and confirmed a common platform and observation window. No external verification.",
                    "来自本次粘贴。平台和统计窗口由你确认，未向外部服务核实。",
                  )}
            </p>
            <p>
              {say(
                "These figures describe the provided sample only. They cannot establish traffic, ad spend or causality.",
                "仅描述给定样本，不能据此判断实际流量、投放或因果关系。",
              )}
            </p>
            <Link className="subtle" replace to={reportPath(report.id, "data")}>
              {say("Inspect rows", "逐行核对")}
              <ChevronRight size={14} />
            </Link>
          </div>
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
              excludeOutlier={exclude}
              sourceRunId={report.backend?.run_id}
            />
          </div>
        )}
        <div className="row report-foot">
          <small>
            {report.retained || report.backend?.keep
              ? say("Local report", "本机报告")
              : say("Available until this window closes.", "报告仅保留到本窗口关闭。")}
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

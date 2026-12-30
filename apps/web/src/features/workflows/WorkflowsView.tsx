import { RefreshCw, SlidersHorizontal, Workflow } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link, Navigate, useLocation, useParams } from "react-router-dom";
import { useDesk } from "../../app/Workspace";
import { detail, paths, workflowCursor } from "../../app/navigation/paths";
import type { Project } from "../../core/preview/research";
import type { WorkPage } from "../../core/ipc/work";
import { WorkflowList } from "./WorkflowList";
import { useWorkPage } from "../workbench/WorkPanel";
import { statuses } from "../settings/ModeSettings";
import { bucket, timestamp, type WorkflowFilter } from "./workflowModel";
import "./workflows.css";

export function WorkflowsView() {
  const { projects, say, local } = useDesk();
  const { projectId, sessionId, flowId } = useParams();
  const { search } = useLocation();
  const project = projects.find(p => p.id === projectId);
  const before = projectId ? workflowCursor(search) : 0;
  useEffect(local.modes.refresh, [local.modes.refresh, projectId]);
  if (projectId && !project?.mainConversationId) return <Navigate replace to={paths.allWorkflows} />;
  if (before === undefined || (sessionId && !/^[a-f0-9]{32}$/.test(sessionId)))
    return <Navigate replace to={project ? detail("workflows", project.id) : paths.allWorkflows} />;
  if (project && !project.revision)
    return <p>{say("Save this project in the desktop app to use workflows.", "请先在桌面端保存项目，再使用工作流。")}</p>;
  const scope = project ? [project] : projects.filter(p => p.revision && p.mainConversationId);
  const key = JSON.stringify([projectId, before, sessionId, flowId, scope.map(p => [p.id, p.revision, p.stationId])]);
  return <Sessions key={key} scope={scope} project={project} before={before} sessionId={sessionId} flow={flowId}/>;
}

// Each page retains its own project binding, cursor and existing polling policy.
function ProjectPage({ project, before, loaded }: {
  project: Project; before: number; loaded: (id: string, page: WorkPage | null) => void;
}) {
  const { page, error } = useWorkPage(project, before);
  useEffect(() => {
    if (page || error) loaded(project.id, page ?? null);
  }, [project.id, page, error, loaded]);
  return null;
}

function Sessions({ scope, project, before, sessionId, flow }: {
  scope: Project[]; project?: Project; before: number; sessionId?: string; flow?: string;
}) {
  const { say, local: { modes } } = useDesk();
  const [pages, setPages] = useState(new Map<string, WorkPage | null>());
  const [retry, setRetry] = useState(0);
  const [filter, setFilter] = useState<WorkflowFilter>("all");
  const loaded = useCallback((id: string, page: WorkPage | null) => {
    setPages(old => new Map(old).set(id, page));
  }, []);
  const mode = modes.state;
  const authorized = !project || mode?.projects.some(p => p.project_id === project.id &&
    p.revision === project.revision && p.station_id === project.stationId);
  const enabled = !modes.failed && mode?.status === "ready" && authorized;
  const caption = modes.restoring ? say("Restoring…", "正在恢复…") : modes.failed ? say("Status unavailable", "状态不可用")
    : !mode ? say("Checking…", "正在检查…")
    : mode.status === "off" ? say("Background off", "后台处理未启用")
    : mode.status !== "ready" ? say(statuses[mode.status][0], statuses[mode.status][1])
    : authorized ? say("Background on", "后台处理已启用")
    : say("Project not authorized", "当前项目未授权");
  const rows = scope.flatMap(p => (pages.get(p.id)?.sessions ?? []).map(item => ({ project: p, item })))
    .sort((a,b) => timestamp(b.item) - timestamp(a.item));
  const initial = rows.find(({item}) => item.work_session_id === sessionId &&
    (item.origin === "human" ? flow === "tasks" : item.origin === "feishu" && flow === "feishu"));
  const failed = scope.filter(p => pages.get(p.id) === null);
  const loading = pages.size < scope.length;
  const filters: [WorkflowFilter, string][] = [
    ["all", say("All", "全部")], ["active", say("In progress", "处理中")],
    ["completed", say("Completed", "已完成")], ["other", say("Other", "其他")],
  ];
  const visible = rows.filter(({item}) => filter === "all" || bucket(item.phase) === filter);
  const reload = () => setRetry(n => n + 1);
  return <div className="scroll">
    <section className="content workflows">
      {scope.map(p => <ProjectPage key={p.id+":"+retry} project={p} before={before} loaded={loaded}/>)}
      <div className="row">
        <h1>{say("Workflows", "工作流")}</h1>
        <Link className="secondary" to={paths.models + "#background"}>
          <SlidersHorizontal size={15} />{say("Background settings", "常驻设置")}
        </Link>
      </div>
      <div className="workflow-tools">
        <div role="group" aria-label={say("Filter workflows", "筛选工作流")}>
          {filters.map(([key, text]) => {
            const count = key === "all" ? rows.length : rows.filter(r => bucket(r.item.phase) === key).length;
            return key === "other" && !count && key !== filter ? null :
              <button key={key} aria-pressed={filter === key} onClick={() => setFilter(key)}>{text}<span>{count}</span></button>;
          })}
        </div>
        <span className="workflow-status" title={enabled ? mode.background?.model : caption} data-enabled={!!enabled}>{caption}</span>
      </div>
      {modes.restoreIssue === "model" && mode?.status === "off" && mode.resume &&
        <p role="alert">{say("Could not restore the saved model or projects. Review background settings.", "常驻模型或项目范围未能恢复，请核对常驻设置。")}</p>}
      {modes.restoreIssue === "feishu" && mode?.status === "ready" && <Link to={paths.connections}>{say("Check Feishu reception", "请核对飞书接收状态")}</Link>}
      {!!failed.length && <p role="alert">{say("Could not load workflows for ", "无法读取工作流 · ")}{failed.map(p=>p.name).join("、")}
        <button className="subtle" onClick={reload}><RefreshCw size={14} />{say("Retry", "重试")}</button>
      </p>}
      {loading && <p role="status">{say("Loading…", "加载中…")}</p>}
      {!loading && !failed.length && sessionId && !initial && <p role="status">{say("This workflow is no longer here.", "这条工作流已不在当前列表。")}</p>}
      {!loading && !failed.length && !rows.length && (
        <div className="workflow-empty">
          <Workflow size={28} />
          <h2>{say("No workflows yet", "暂无工作流")}</h2>
          <Link className="secondary" to={paths.messages}>{say("View followed messages", "查看关注的消息")}</Link>
        </div>
      )}
      {!!rows.length && !visible.length && <p className="workflow-empty">{say("No matching workflows", "当前筛选下没有工作流")}</p>}
      {!!visible.length && <WorkflowList key={filter} rows={visible} all={rows} reload={reload}
        initial={filter === "all" ? initial?.item.work_session_id : undefined}/>}
      <div className="work-row">
        {!!before && project && <Link to={detail("workflows", project.id)} className="subtle">{say("Latest workflows", "最新工作流")}</Link>}
        {scope.map(p => {
          const cursor = pages.get(p.id)?.next_before;
          return cursor ? <Link key={p.id} to={detail("workflows", p.id) + "?before=" + cursor} className="subtle">
            {say("Older workflows", "更早工作流")}{!project && " · " + p.name}
          </Link> : null;
        })}
      </div>
    </section>
  </div>;
}

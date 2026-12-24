import { useState } from "react";
import { Link, Navigate, useParams } from "react-router-dom";
import { ChevronRight, FileChartColumn, Folder, Layers3, Sparkles, Pencil, Plus } from "lucide-react";
import { useDesk } from "../../app/Workspace";
import { detail, paths, reportPath } from "../../app/navigation/paths";
import { studyStatus } from "../../core/preview/taskView";
import { reportProject } from "../../core/preview/projects";
import { projectTemplates, type ProjectProfile } from "../../core/preview/projectTemplates";
import type { Station } from "../../core/preview/research";
import { ProjectWizard } from "./ProjectDialog";
import { localProjects } from "../../core/preview/recommendations";
import { ProjectHome } from "./ProjectHome";

export function ProjectsView({ chatsOnly = false }: { chatsOnly?: boolean }) {
  const { stationId, projectId } = useParams();
  const { say, label, stations, projects, reports, stationError, restoreStations } = useDesk();
  const [open, setOpen] = useState(false);
  if (projectId) {
    const project = projects.find((p) => p.id === projectId);
    return project ? (
      <ProjectHome key={project.id} project={project} chatsOnly={chatsOnly} />
    ) : (
      <Navigate replace to={paths.workspaces} />
    );
  }
  if (stationId) {
    const station = stations.find((s) => s.id === stationId);
    return station ? (
      <StationHome key={station.id} station={station} />
    ) : (
      <Navigate replace to={paths.workspaces} />
    );
  }
  const visible = reports.filter((r) => !reportProject(r));
  return (
    <div className="scroll">
      <section className="content projects">
        <div className="row">
          <h1>{say("Personal workspaces", "个人工作站")}</h1>
        </div>
        <div className="card project-overview project-start">
          <div className="row">
            <strong>
              <Layers3 size={19} />
              {say("One workspace, many projects", "一个工作站，多个项目")}
            </strong>
            <button className="primary" aria-haspopup="dialog" onClick={() => setOpen(true)}>
              <Plus size={15} />
              {say("New workspace", "创建工作站")}
            </button>
          </div>
          <p>
            {say(
              "Link a local folder to keep your workspace settings, or start from scratch. Projects and temporary workspaces last for this window only.",
              "可以关联本地文件夹，也可以从空白开始。关联后会保留工作站设置，项目和临时工作站仅在当前窗口有效。",
            )}
          </p>
        </div>
        {stationError && (
          <button className="secondary" onClick={() => void restoreStations()}>
            {say("Could not load local workspaces · Retry", "本地工作站加载失败 · 重试")}
          </button>
        )}
        {open && <ProjectWizard kind="station" close={() => setOpen(false)} />}
        <div className="project-list">
          {stations.map((s) => (
            <Link className="card project-item" to={detail("station", s.id)} key={s.id}>
              <div className="row">
                <Layers3 size={17} />
                <small>
                  {label(projectTemplates[s.template ?? "custom"].title)} ·{" "}
                  {s.folder ? say("Local folder", "本地文件夹") : say("This window only", "仅当前窗口")}
                </small>
                <ChevronRight size={15} />
              </div>
              <strong>{s.name}</strong>
              {s.objective && <p>{s.objective}</p>}
              <small>
                {projects.filter((p) => p.stationId === s.id).length} {say("projects", "个项目")}
              </small>
            </Link>
          ))}
        </div>
        {visible.length > 0 && (
          <>
            <h2>{say("One-time studies", "单次研究")}</h2>
            <div className="card records">
              {visible.map((r) => (
                <Link className="record" key={r.id} to={reportPath(r.id)}>
                  <FileChartColumn size={18} />
                  <strong>{label(r.title)}</strong>
                  <small>
                    {r.id.slice(0, 8)} · {label(studyStatus(r))}
                  </small>
                  <ChevronRight size={16} />
                </Link>
              ))}
            </div>
          </>
        )}
      </section>
    </div>
  );
}

function StationHome({ station }: { station: Station }) {
  const { say, label, projects, chats, reports, local, recommendations } = useDesk();
  const [editing, setEditing] = useState(false);
  const [preset, setPreset] = useState<Partial<ProjectProfile>>();
  const children = projects.filter((p) => p.stationId === station.id);
  const template = projectTemplates[station.template ?? "custom"];
  const result = recommendations.read("projects", station);
  const generated = typeof result === "object" && result.kind === "projects";
  const ideas = generated ? result.items : localProjects(station, say);
  const examples = ideas.filter(
    (example) => !children.some((p) => p.name.toLowerCase() === example.name.toLowerCase()),
  );
  return (
    <div className="scroll">
      <section className="content projects project-home">
        <div className="project-crumb">
          <Link to={paths.workspaces}>
            <Layers3 size={14} />
            {say("Workspaces", "个人工作站")}
          </Link>
          <ChevronRight size={13} />
          {label(template.title)}
          <span className="badge">
            {station.folder ? say("Saved locally", "已保存在本机") : say("This window only", "仅当前窗口")}
          </span>
        </div>
        <div className="row">
          <h1>{station.name}</h1>
          <button className="subtle" onClick={() => setEditing(true)}>
            <Pencil size={14} />
            {say("Edit workspace", "编辑工作站")}
          </button>
        </div>
        {station.folder && (
          <div className="linked-folder">
            <Folder size={16} />
            <strong>{station.folder}</strong>
            <small>
              {say(
                "Read-only link · Projects last for this window only.",
                "只读关联 · 不会自动重读文件，项目仅当前窗口有效。",
              )}
            </small>
          </div>
        )}
        {station.objective && <div className="project-goal">{station.objective}</div>}
        <details className="station-defaults">
          <summary>{say("About you and your preferences", "你的背景和回答偏好")}</summary>
          {station.background && <p>{station.background}</p>}
          {station.stage && <p>{station.stage}</p>}
          <p>{station.guide || label(template.guide)}</p>

          <small>
            {say("Changes apply to future projects only.", "修改工作站设置仅影响之后新建的项目。")}
          </small>
        </details>
        <div className="card project-overview project-start">
          <div className="row">
            <strong>
              <Folder size={18} />
              {children.length
                ? say("Projects", "我的项目")
                : say("Create your first project", "先创建一个项目")}
            </strong>
            <button className="primary" onClick={() => setPreset({})}>
              <Plus size={15} />
              {say("New project", "新建项目")}
            </button>
          </div>
          <div className="suggestion-heading">
            <span role="status">
              <Sparkles size={14} />
              {result === "busy"
                ? say("Finding projects for you…", "正在为你推荐项目…")
                : generated
                  ? say("Agent recommendations", "Agent 推荐项目")
                  : result === "failed"
                    ? say("Model unavailable · Showing local ideas", "未获得可用建议，已显示本地推荐")
                    : say("Suggested projects · Local", "推荐项目 · 本地建议")}
            </span>
            {local.active && (
              <button
                className="subtle"
                disabled={!!local.busy}
                title={
                  say("Send type, interests, background and goal to ", "将类型、关注方向、背景和目标发给 ") +
                  local.active.endpoint
                }
                onClick={() => recommendations.generate("projects", station.id, station)}
              >
                {generated ? say("Suggest more", "换一批") : say("Ask Agent", "请 Agent 推荐")}
              </button>
            )}
          </div>
          {result !== "busy" &&
            (examples.length ? (
              <div className="project-ideas">
                {examples.map((example) => (
                  <button
                    type="button"
                    key={example.name}
                    onClick={() => setPreset({ ...example, interests: [] })}
                  >
                    <strong>
                      {example.name}
                      <ChevronRight size={15} />
                    </strong>
                    <span>{example.objective}</span>
                  </button>
                ))}
              </div>
            ) : (
              <small>
                {say(
                  "You’ve created these projects. Start a new one anytime.",
                  "这些项目都已创建，也可以自己新建项目。",
                )}
              </small>
            ))}
        </div>
        <div className="project-list">
          {children.map((p) => (
            <Link className="card project-item" key={p.id} to={detail("project", p.id)}>
              <div className="row">
                <Folder size={16} />
                <small>{p.id}</small>
                <ChevronRight size={15} />
              </div>
              <strong>{p.name}</strong>
              {p.objective && <p>{p.objective}</p>}
              <small>
                {chats.filter((c) => c.projectId === p.id).length} {say("chats", "段会话")} ·{" "}
                {reports.filter((r) => reportProject(r) === p.id).length} {say("studies", "项研究")}
              </small>
            </Link>
          ))}
        </div>
        {editing && <ProjectWizard kind="station" station={station} close={() => setEditing(false)} />}
        {preset && (
          <ProjectWizard kind="project" parent={station} preset={preset} close={() => setPreset(undefined)} />
        )}
      </section>
    </div>
  );
}

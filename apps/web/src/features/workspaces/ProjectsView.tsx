import { desktop } from "../../core/ipc/sample";
import { lazy, Suspense, useState } from "react";
import { createPortal } from "react-dom";
import {
  Link,
  Navigate,
  NavLink,
  useLocation,
  useNavigate,
  useMatch,
  useParams,
} from "react-router-dom";
import {
  ChevronRight,
  FileChartColumn,
  FilePenLine,
  Folder,
  FolderTree,
  FolderOpen,
  Layers3,
  Sparkles,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";
import { ActionMenu, type Point } from "../../app/ChatLink";
import { DeleteWorkspaceDialog } from "./DeleteDialogs";
import { choiceKey } from "../../app/useModelChoices";
import { useDesk } from "../../app/Workspace";
import { detail, paths, reportPath } from "../../app/navigation/paths";
import { studyStatus } from "../../core/preview/taskView";
import { NewProjectDialog } from "./NewProjectDialog";
import { FolderHome } from "./FolderHome";
import { reportProject, workspaceOrigin } from "../../core/preview/projects";
import { WorkbenchView } from "../workbench/WorkbenchView";
import { projectTemplates } from "../../core/preview/projectTemplates";
import type { Station } from "../../core/preview/research";
import { ProjectWizard } from "./ProjectDialog";
import { localProjects } from "../../core/preview/recommendations";
import { ProjectHome } from "./ProjectHome";
const ProjectEditor = lazy(() => import("./ProjectEditor"));

export function ProjectsView({ chatsOnly = false }: { chatsOnly?: boolean }) {
  const { stationId, projectId } = useParams();
  const go = useNavigate();
  const newChat = useMatch(paths.projectChat);
  const starting = useMatch(paths.newProject);
  const location = useLocation();
  const { say, label, stations, projects, reports, stationError, restoreStations, projectDrafts, movedDraft } = useDesk();
  const [open, setOpen] = useState(false);
  const [stationMenu, setStationMenu] = useState<{ station: Station; point: Point }>();
  const [deletingStation, setDeletingStation] = useState<Station>();
  if (projectId) {
    const project = projects.find((p) => p.id === projectId);
    if (project && newChat) return <WorkbenchView key={location.key} project={project} />;
    return project ? (
      <ProjectHome key={project.id} project={project} chatsOnly={chatsOnly} />
    ) : (
      <Navigate replace to={paths.workspaces} />
    );
  }
  if (stationId) {
    const station = stations.find((s) => s.id === stationId);
    if (starting && station) {
      const { question, reportId } = location.state ?? {};
      const report = reports.find((item) => item.id === reportId && !reportProject(item));
      if (reportId && !report) return <Navigate replace to={detail("station", station.id)} />;
      return (
        <>
          <StationHome key={station.id} station={station} />
          <NewProjectDialog
            key={location.key}
            station={station}
            reportId={report?.id}
            reportTitle={report && label(report.title)}
            close={() => void go(detail("station", station.id), { replace: true })}
            created={(id) => {
              if (typeof question === "string" && question) {
                const scope = choiceKey(undefined, id);
                projectDrafts.current.set(scope, question);
                movedDraft.current = { scope, source: "project" };
              }
              void go(detail("projectChat", id), { replace: true });
            }}
          />
        </>
      );
    }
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
        <h1 className="workspace-heading">
          <span className="workspace-heading-icon" aria-hidden="true">
            <Layers3 size={16} />
          </span>
          {say("Personal workspaces", "个人工作站")}
        </h1>
        <div className="card project-overview project-start project-create-bar">
          <div className="row">
            <div className="project-create-copy">
              <strong>
                <span className="project-create-icon" aria-hidden="true">
                  <FolderTree size={15} />
                </span>
                {say("One workspace, many projects", "一个工作站，多个项目")}
              </strong>
              <small>
                {say(
                  "Open a folder or start from scratch with ALDER.",
                  "打开已有文件夹，或从零开始与 ALDER 共创。",
                )}
              </small>
            </div>
            <button
              className="primary accent-action"
              aria-haspopup="dialog"
              onClick={() => setOpen(true)}
            >
              <Plus size={15} />
              {say("New workspace", "创建工作站")}
            </button>
          </div>
        </div>
        {stationError && (
          <button className="secondary" onClick={() => void restoreStations()}>
            {say("Could not load local workspaces · Retry", "本地工作站加载失败 · 重试")}
          </button>
        )}
        {open && <ProjectWizard kind="station" close={() => setOpen(false)} />}
        <div className="project-list">
          {stations.map((s) => {
            const folder = workspaceOrigin(s) === "existing_folder";
            const count = projects.filter((p) => p.stationId === s.id).length;
            const Icon = folder ? FolderOpen : Layers3;
            return (
              <Link
                className="card project-item"
                to={detail("station", s.id)}
                key={s.id}
                onContextMenu={(event) => {
                  event.preventDefault();
                  setStationMenu({ station: s, point: { x: event.clientX, y: event.clientY } });
                }}
              >
                <div className="row">
                  <Icon size={17} />
                  <small>
                    {folder
                      ? say("Local folder", "本地文件夹")
                      : label(projectTemplates[s.template ?? "custom"].title) +
                        " · " +
                        (desktop
                          ? say("On this Mac", "本机")
                          : say("This window only", "仅当前窗口"))}
                  </small>
                  <ChevronRight size={15} />
                </div>
                <strong>{s.name}</strong>
                {!folder && s.objective && <p>{s.objective}</p>}
                <small>
                  {count} {say(count === 1 ? "project" : "projects", "个项目")}
                </small>
              </Link>
            );
          })}
        </div>
        {stationMenu &&
          createPortal(
            <ActionMenu
              point={stationMenu.point}
              label={say("Workspace actions", "工作站操作")}
              close={() => setStationMenu(undefined)}
              dismiss={() => setStationMenu(undefined)}
            >
              <button
                role="menuitem"
                className="delete-project"
                onClick={() => {
                  const target = stationMenu.station;
                  setStationMenu(undefined);
                  setDeletingStation(target);
                }}
              >
                <Trash2 size={15} />
                {say("Delete workspace", "删除工作站")}
              </button>
            </ActionMenu>,
            document.body,
          )}
        {deletingStation && (
          <DeleteWorkspaceDialog
            station={deletingStation}
            close={() => setDeletingStation(undefined)}
          />
        )}
        {visible.length > 0 && (
          <>
            <h2>{say("Unassigned reports", "未归入项目的报告")}</h2>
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
  const { say, label, projects, chats, local, recommendations, editorDrafts } = useDesk();
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const go = useNavigate();
  const start = (question?: string) =>
    void go(detail("newProject", station.id), { state: { question } });
  const editor = useMatch(paths.stationEditor);
  const home = detail("station", station.id);
  const folder = workspaceOrigin(station) === "existing_folder";
  if (folder && !editor) return <FolderHome station={station} />;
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
          {folder ? say("Local folder", "本地文件夹") : label(template.title)}
          <span className="badge">
            {desktop ? say("On this Mac", "本机") : say("This window only", "仅当前窗口")}
          </span>
        </div>
        <div className="row">
          <h1>{station.name}</h1>
          {!editor && !editorDrafts.current.has(station.id) && (
            <>
              <button className="subtle" onClick={() => setEditing(true)}>
                <Pencil size={14} />
                {say("Workspace wizard", "工作站向导")}
              </button>
              <button
                type="button"
                className="subtle danger-subtle"
                aria-haspopup="dialog"
                onClick={() => setDeleting(true)}
              >
                <Trash2 size={14} />
                {say("Delete workspace", "删除工作站")}
              </button>
            </>
          )}
        </div>
        <nav className="project-tabs" aria-label={say("Workspace pages", "工作站页面")}>
          <NavLink end to={home}>
            {say("Overview", "概览")}
          </NavLink>
          <NavLink className="editor-link" to={detail("stationEditor", station.id)}>
            <FilePenLine size={14} />
            {say("Background & preferences", "背景与偏好")}
            {!editor && editorDrafts.current.has(station.id) && (
              <span> · {say("Draft", "有草稿")}</span>
            )}
          </NavLink>
        </nav>
        {editor ? (
          <Suspense fallback={<p role="status">{say("Loading editor…", "正在打开编辑器…")}</p>}>
            <ProjectEditor key={station.id} station={station} />
          </Suspense>
        ) : (
          <>
            {station.objective && <div className="project-goal">{station.objective}</div>}
            <details className="station-defaults">
              <summary>{say("About you and your preferences", "你的背景和回答偏好")}</summary>
              {station.background && <p>{station.background}</p>}
              {station.stage && <p>{station.stage}</p>}
              <p>{station.guide || label(template.guide)}</p>

              <small>
                {say(
                  "Changes apply to future projects only.",
                  "修改工作站设置仅影响之后新建的项目。",
                )}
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
                <button className="primary accent-action" onClick={() => start()}>
                  <Plus size={14} />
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
                        ? say(
                            "Model unavailable · Showing local ideas",
                            "未获得可用建议，已显示本地推荐",
                          )
                        : say("Suggested projects · Local", "推荐项目 · 本地建议")}
                </span>
                {local.active && (
                  <button
                    className="subtle"
                    disabled={!!local.busy}
                    title={
                      say(
                        "Send type, interests, background and goal to ",
                        "将类型、关注方向、背景和目标发给 ",
                      ) + local.active.endpoint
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
                        onClick={() => start(example.objective || example.name)}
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
                    <small>{p.id.slice(0, 8)}</small>
                    <ChevronRight size={15} />
                  </div>
                  <strong>{p.name}</strong>
                  {p.objective && <p>{p.objective}</p>}
                  <small>
                    {chats.filter((c) => c.projectId === p.id).length} {say("chats", "段会话")}
                  </small>
                </Link>
              ))}
            </div>
          </>
        )}
        {editing && (
          <ProjectWizard kind="station" station={station} close={() => setEditing(false)} />
        )}
        {deleting && (
          <DeleteWorkspaceDialog station={station} close={() => setDeleting(false)} />
        )}
      </section>
    </div>
  );
}

import type { InsertDraft } from "../../core/preview/turnContext";
import { desktop } from "../../core/ipc/sample";
import { lazy, Suspense, useRef, useState } from "react";
import { Link, NavLink, useMatch } from "react-router-dom";
import {
  ArrowUpRight,
  ChevronRight,
  FileChartColumn,
  FilePenLine,
  Layers3,
  MessageSquare,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";
import { DeleteProjectDialog } from "./DeleteDialogs";
import { ChatLink } from "../../app/ChatLink";
import { useDesk } from "../../app/Workspace";
import { detail, paths, reportPath } from "../../app/navigation/paths";
import { localQuestions } from "../../core/preview/recommendations";
import { projectTemplates } from "../../core/preview/projectTemplates";
import type { Project } from "../../core/preview/research";
import { FolderSettings } from "./FolderHome";
import { WorkspaceAccess } from "../workbench/WorkspaceAccess";
import { reportProject, workspaceOrigin } from "../../core/preview/projects";
import { studyStatus } from "../../core/preview/taskView";
import { RememberDetails } from "../memory/RememberDetails";
import { MessageComposer } from "../workbench/MessageComposer";
import { ProjectDialog } from "./ProjectDialog";
const ProjectEditor = lazy(() => import("./ProjectEditor"));

export function ProjectHome({ project, chatsOnly }: { project: Project; chatsOnly: boolean }) {
  const { say, label, chats, reports, stations, editorDrafts } = useDesk();
  const insert = useRef<InsertDraft | null>(null);
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const editor = useMatch(paths.projectEditor);
  const station = stations.find((s) => s.id === project.stationId);
  const folder = station && workspaceOrigin(station) === "existing_folder";
  const studies = reports.filter((r) => reportProject(r) === project.id);
  const threads = chats.filter((c) => c.projectId === project.id);
  const home = detail("project", project.id);
  const conversations = detail("projectChats", project.id);
  return (
    <div className="thread">
      <div className="scroll">
        <section className="content projects project-home">
          <div className="project-crumb">
            <Link to={detail("station", project.stationId)}>
              <Layers3 size={14} />
              {station?.name}
            </Link>
            <ChevronRight size={13} />
            {folder
              ? say("Project", "项目")
              : label(projectTemplates[project.template ?? "custom"].title)}
            <span className="badge">
              {project.revision
                ? say("Saved locally", "已保存在本机")
                : desktop
                  ? say("On this Mac", "本机")
                  : say("This window only", "仅当前窗口")}
            </span>
          </div>
          <div className="row">
            <h1>{project.name}</h1>
            {!folder && !editor && !editorDrafts.current.has(project.id) && (
              <>
                <button className="subtle" aria-haspopup="dialog" onClick={() => setEditing(true)}>
                  <Pencil size={14} />
                  {say("Project settings", "项目设置")}
                </button>
                <button
                  type="button"
                  className="subtle danger-subtle"
                  aria-haspopup="dialog"
                  onClick={() => setDeleting(true)}
                >
                  <Trash2 size={14} />
                  {say("Delete project", "删除项目")}
                </button>
              </>
            )}
          </div>
          {editing && (
            <ProjectDialog action={{ kind: "edit", project }} close={() => setEditing(false)} />
          )}
          {deleting && (
            <DeleteProjectDialog project={project} close={() => setDeleting(false)} />
          )}
          <nav className="project-tabs" aria-label={say("Project pages", "项目页面")}>
            <NavLink end to={home}>
              {say("Overview", "概览")}
            </NavLink>
            <NavLink to={conversations}>
              {say("Chats", "会话")} <span>{threads.length}</span>
            </NavLink>
            {(!folder || editor) && (
              <NavLink className="editor-link" to={detail("projectEditor", project.id)}>
                <FilePenLine size={14} />
                {folder ? say("Project notes", "项目说明") : say("Project background", "项目背景")}
                {!editor && editorDrafts.current.has(project.id) && (
                  <span> · {say("Draft", "有草稿")}</span>
                )}
              </NavLink>
            )}
          </nav>
          {editor ? (
            <Suspense fallback={<p role="status">{say("Loading editor…", "正在打开编辑器…")}</p>}>
              <ProjectEditor key={project.id} project={project} />
            </Suspense>
          ) : (
            <>
              {folder && !chatsOnly && (
                <div className="folder-permissions">
                  <WorkspaceAccess station={station} sharedStatus />
                  <small>
                    {say(
                      "Read-only · Ask about a file or request suggested edits.",
                      "仅支持只读分析。你可以询问具体文件或获取修改建议。",
                    )}
                  </small>
                </div>
              )}
              {!folder && !chatsOnly && (
                <>
                  <div className="project-goal">
                    {project.stage && <span className="badge">{project.stage}</span>}
                    {project.objective ||
                      project.background ||
                      say(
                        "Start a discussion or add background at any time.",
                        "可以直接开始讨论，随时补充项目背景。",
                      )}
                  </div>
                  <RememberDetails project={project} />
                  <ProjectQuestions
                    project={project}
                    insert={(text) => insert.current?.(text, "project")}
                  />
                </>
              )}
              <div className={chatsOnly ? "" : "project-recent"}>
                <section>
                  <div className="row">
                    <h2>
                      {chatsOnly
                        ? say("Project chats", "项目会话")
                        : say("Recent chats", "最近会话")}
                    </h2>
                    {chatsOnly ? (
                      <Link className="project-more" to={detail("projectChat", project.id)}>
                        <Plus size={14} />
                        {say("New chat", "新建会话")}
                      </Link>
                    ) : (
                      threads.length > 3 && (
                        <Link className="project-more" to={conversations}>
                          {say("See all", "查看全部")}
                          <ArrowUpRight size={14} />
                        </Link>
                      )
                    )}
                  </div>
                  <div className="card">
                    {!threads.length && (
                      <small className="project-empty">
                        {say(
                          "Your first message starts a chat here.",
                          "发送第一条消息后，会话会出现在这里。",
                        )}
                      </small>
                    )}
                    {(chatsOnly ? threads : threads.slice(0, 3)).map((chat) => (
                      <ChatLink
                        chat={chat}
                        key={chat.id}
                        className="record"
                        to={detail("conversation", chat.id)}
                      >
                        <MessageSquare size={16} />
                        <strong>{label(chat.title)}</strong>
                        <ChevronRight size={14} />
                      </ChatLink>
                    ))}
                  </div>
                </section>
                {!chatsOnly && studies.length > 0 && (
                  <section>
                    <div className="row">
                      <h2>{say("Saved reports", "已有报告")}</h2>
                    </div>
                    <div className="card">
                      {studies.map((report) => (
                        <Link key={report.id} className="record" to={reportPath(report.id)}>
                          <FileChartColumn size={16} />
                          <div>
                            <strong>{label(report.title)}</strong>
                            <small>
                              {report.source === "sample"
                                ? say("Sample", "示例")
                                : say("Pasted", "粘贴数据")}{" "}
                              · {report.id.slice(0, 8)} · {label(studyStatus(report))}
                            </small>
                          </div>
                          <ChevronRight size={14} />
                        </Link>
                      ))}
                    </div>
                  </section>
                )}
              </div>
              {folder && !chatsOnly && (
                <>
                  <FolderSettings target={project} />
                  <RememberDetails project={project} />
                </>
              )}
            </>
          )}
        </section>
      </div>
      {!editor && !chatsOnly && (
        <div className="compose-bottom">
          <MessageComposer insertRef={insert} key={project.id} project={project} />
        </div>
      )}
    </div>
  );
}

function ProjectQuestions({
  project,
  insert,
}: {
  project: Project;
  insert: (text: string) => void;
}) {
  const { local, recommendations, say } = useDesk();
  const result = recommendations.read("questions", project);
  const generated = typeof result === "object" && result.kind === "questions";
  const questions = generated ? result.items : localQuestions(project, say);
  const starters = new Set([...(project.opener ? [project.opener] : []), ...questions]);
  return (
    <>
      <div className="suggestion-heading">
        <span role="status">
          {result === "busy"
            ? say("Finding questions…", "正在为你推荐问题…")
            : generated
              ? say("Agent suggestions · Click to draft", "Agent 推荐问题 · 点击填入")
              : result === "failed"
                ? say("Showing local ideas · Click to draft", "已改用本地建议 · 点击填入")
                : say("Try asking · Click to draft", "可以这样问 · 点击填入")}
        </span>
        {local.active && (
          <button
            className="subtle"
            disabled={!!local.busy}
            title={
              say(
                "Send project name, type, interests and goal to ",
                "将项目名、类型、关注方向和目标发给 ",
              ) + local.active.endpoint
            }
            onClick={() => recommendations.generate("questions", project.id, project)}
          >
            {generated ? say("Suggest more", "换一批") : say("Ask Agent", "请 Agent 推荐")}
          </button>
        )}
      </div>
      {result !== "busy" && (
        <div className="project-prompts">
          {[...starters].map((prompt) => (
            <button type="button" key={prompt} onClick={() => insert(prompt)}>
              {prompt}
            </button>
          ))}
        </div>
      )}
    </>
  );
}

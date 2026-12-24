import { lazy, Suspense, useState } from "react";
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
} from "lucide-react";
import { ChatLink } from "../../app/ChatLink";
import { useDesk } from "../../app/Workspace";
import { detail, paths, reportPath } from "../../app/navigation/paths";
import { projectTemplates } from "../../core/preview/projectTemplates";
import type { Project } from "../../core/preview/research";
import { reportProject } from "../../core/preview/projects";
import { studyStatus } from "../../core/preview/taskView";
import { MessageComposer } from "../workbench/MessageComposer";
import { ProjectDialog } from "./ProjectDialog";
const ProjectEditor = lazy(() => import("./ProjectEditor"));

export function ProjectHome({ project, chatsOnly }: { project: Project; chatsOnly: boolean }) {
  const { say, label, locale, chats, reports, stations, editorDrafts } = useDesk();
  const [editing, setEditing] = useState(false);
  const editor = useMatch(paths.projectEditor);
  const studies = reports.filter((r) => reportProject(r) === project.id);
  const threads = chats.filter((c) => c.projectId === project.id);
  const home = detail("project", project.id);
  const conversations = detail("projectChats", project.id);
  return (
    <div className="scroll">
      <section className="content projects project-home">
        <div className="project-crumb">
          <Link to={detail("station", project.stationId)}>
            <Layers3 size={14} />
            {stations.find((s) => s.id === project.stationId)?.name}
          </Link>
          <ChevronRight size={13} />
          {label(projectTemplates[project.template ?? "custom"].title)}
          <span className="badge">{say("This window only", "仅当前窗口")}</span>
        </div>
        <div className="row">
          <h1>{project.name}</h1>
          {!editor && !editorDrafts.current.has(project.id) && (
            <button className="subtle" aria-haspopup="dialog" onClick={() => setEditing(true)}>
              <Pencil size={14} />
              {say("Project settings", "项目设置")}
            </button>
          )}
        </div>
        {editing && <ProjectDialog action={{ kind: "edit", project }} close={() => setEditing(false)} />}
        <nav className="project-tabs" aria-label={say("Project pages", "项目页面")}>
          <NavLink end to={home}>
            {say("Overview", "概览")}
          </NavLink>
          <NavLink to={conversations}>
            {say("Chats", "会话")} <span>{threads.length}</span>
          </NavLink>
          <NavLink className="editor-link" to={detail("projectEditor", project.id)}>
            <FilePenLine size={14} />
            {say("Project editor", "项目编辑器")}
            {!editor && editorDrafts.current.has(project.id) && <span> · {say("Draft", "有草稿")}</span>}
          </NavLink>
        </nav>
        {editor ? (
          <Suspense fallback={<p role="status">{say("Loading editor…", "正在打开编辑器…")}</p>}>
            <ProjectEditor key={project.id + locale} project={project} />
          </Suspense>
        ) : (
          <>
            {!chatsOnly && (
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
                <MessageComposer key={project.id} project={project} />
              </>
            )}
            <div className={chatsOnly ? "" : "project-recent"}>
              <section>
                <div className="row">
                  <h2>{chatsOnly ? say("Project chats", "项目会话") : say("Recent chats", "最近会话")}</h2>
                  {chatsOnly ? (
                    <Link className="project-more" to={home}>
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
                      {say("Your first message starts a chat here.", "发送第一条消息后，会话会出现在这里。")}
                    </small>
                  )}
                  {(chatsOnly ? threads : threads.slice(0, 3)).map((chat) => (
                    <ChatLink chat={chat} key={chat.id} className="record" to={detail("conversation", chat.id)}>
                      <MessageSquare size={16} />
                      <strong>{label(chat.title)}</strong>
                      <ChevronRight size={14} />
                    </ChatLink>
                  ))}
                </div>
              </section>
              {!chatsOnly && (
                <section>
                  <div className="row">
                    <h2>{say("Project research", "项目研究")}</h2>
                  </div>
                  <div className="card">
                    {!studies.length && (
                      <small className="project-empty">
                        {say(
                          "Start deep research or add an existing report.",
                          "从深度研究开始，或在报告末尾加入已有成果。",
                        )}
                      </small>
                    )}
                    {studies.map((report) => (
                      <Link key={report.id} className="record" to={reportPath(report.id)}>
                        <FileChartColumn size={16} />
                        <div>
                          <strong>{label(report.title)}</strong>
                          <small>
                            {report.source === "sample" ? say("Sample", "示例") : say("Pasted", "粘贴数据")} ·{" "}
                            {report.id.slice(0, 8)} · {label(studyStatus(report))}
                          </small>
                        </div>
                        <ChevronRight size={14} />
                      </Link>
                    ))}
                  </div>
                </section>
              )}
            </div>
          </>
        )}
      </section>
    </div>
  );
}

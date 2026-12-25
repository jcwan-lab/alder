import { useState } from "react";
import {
  ChevronRight,
  FilePenLine,
  FolderOpen,
  Layers3,
  MessageSquare,
  Plus,
  Settings2,
  Trash2,
} from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { useDesk } from "../../app/Workspace";
import { detail, paths } from "../../app/navigation/paths";
import { recentTasks } from "../../core/preview/recentChats";
import type { Project, Station } from "../../core/preview/research";
import { WorkspaceAccess } from "../workbench/WorkspaceAccess";
import { ProjectDialog, ProjectWizard } from "./ProjectDialog";
import { DeleteProjectDialog, DeleteWorkspaceDialog } from "./DeleteDialogs";

export function FolderSettings({ target }: { target: Station | Project }) {
  const { say, editorDrafts } = useDesk();
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const project = "stationId" in target;
  const draft = editorDrafts.current.has(target.id);
  const close = () => setEditing(false);
  return (
    <details className="folder-settings">
      <summary>
        <Settings2 size={15} />
        {project ? say("Project settings", "项目设置") : say("Workspace settings", "工作站设置")}
        {draft && <span className="badge">{say("Draft", "有草稿")}</span>}
      </summary>
      <div className="row">
        <small>
          {project
            ? say(
                "Notes stay in ALDER. Original files are unchanged.",
                "补充说明仅保存在 ALDER，不修改原文件。",
              )
            : say("Defaults only apply to new projects.", "默认说明仅用于之后新建的项目。")}
        </small>
        {!draft && (
          <button className="subtle" aria-haspopup="dialog" onClick={() => setEditing(true)}>
            {say("Edit details", "编辑信息")}
          </button>
        )}
        <Link
          className="project-more"
          to={detail(project ? "projectEditor" : "stationEditor", target.id)}
        >
          <FilePenLine size={14} />
          {project ? say("Project notes", "项目说明") : say("Background & preferences", "背景与偏好")}
        </Link>
        {!draft && (
          <button
            type="button"
            className="subtle danger-subtle"
            aria-haspopup="dialog"
            onClick={() => setDeleting(true)}
          >
            <Trash2 size={14} />
            {project ? say("Delete project", "删除项目") : say("Delete workspace", "删除工作站")}
          </button>
        )}
      </div>
      {editing &&
        (project ? (
          <ProjectDialog action={{ kind: "edit", project: target }} close={close} />
        ) : (
          <ProjectWizard kind="station" station={target} close={close} />
        ))}
      {deleting &&
        (project ? (
          <DeleteProjectDialog project={target} close={() => setDeleting(false)} />
        ) : (
          <DeleteWorkspaceDialog station={target} close={() => setDeleting(false)} />
        ))}
    </details>
  );
}

export function FolderHome({ station }: { station: Station }) {
  const { say, chats, projects, local } = useDesk();
  const tasks = recentTasks(station.id, projects, chats);
  const go = useNavigate();
  const start = detail("newProject", station.id);
  const question = say(
    "What’s in this folder and where should I start?",
    "这个文件夹里有哪些内容？我可以从哪里看起？",
  );
  return (
    <div className="scroll">
      <section className="content projects project-home folder-home">
        <div className="project-crumb">
          <Link to={paths.workspaces}>
            <Layers3 size={14} />
            {say("Workspaces", "个人工作站")}
          </Link>
          <ChevronRight size={13} />
          {say("Local folder", "本地文件夹")}
        </div>
        <div className="row">
          <h1 className="workspace-heading">
            <FolderOpen size={24} />
            {station.name}
          </h1>
          <button className="primary accent-action" onClick={() => void go(start)}>
            <Plus size={14} />
            {say("New project", "新建项目")}
          </button>
        </div>
        <div className="folder-permissions">
          <WorkspaceAccess key={local.active?.session} station={station} />
          <small>
            {say(
              "Ask about code or documents. ALDER can suggest edits, but won’t change files or run commands.",
              "可以分析代码、查阅文档或提出修改建议。ALDER 不会改动文件或执行命令。",
            )}
          </small>
        </div>
        <h2>{say("Recent projects", "最近项目")}</h2>
        {tasks.length ? (
          <div className="card records">
            {tasks.map(({ project, count }) => (
              <Link className="record" key={project.id} to={detail("project", project.id)}>
                <MessageSquare size={16} />
                <strong>{project.name}</strong>
                <small>
                  {count} {say(count === 1 ? "chat" : "chats", "段会话")}
                </small>
                <ChevronRight size={15} />
              </Link>
            ))}
          </div>
        ) : (
          <Link className="folder-empty" to={start} state={{ question }}>
            <span>
              <strong>{say("Create a project with a suggested question", "新建项目并带入示例问题")}</strong>
              <small>{question}</small>
            </span>
            <ChevronRight size={16} />
          </Link>
        )}
        <FolderSettings target={station} />
      </section>
    </div>
  );
}

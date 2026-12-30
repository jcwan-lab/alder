import { useState } from "react";
import { Folder, Plus, Settings } from "lucide-react";
import { Link, Navigate, useLocation, useMatch, useNavigate, useParams, useOutletContext } from "react-router-dom";
import { detail, paths, projectDestination, type ViewMode } from "../../app/navigation/paths";
import { useDesk } from "../../app/Workspace";
import { WorkbenchView } from "../workbench/WorkbenchView";
import { NewProjectDialog } from "./NewProjectDialog";
import { ProjectHome } from "./ProjectHome";

export function ProjectsView({ chatsOnly = false }: { chatsOnly?: boolean }) {
  const { projectId } = useParams();
  const go = useNavigate();
  const mode = useOutletContext<ViewMode>();
  const location = useLocation();
  const newChat = useMatch(paths.projectChat);
  const openProject = useMatch(paths.project);
  const { say, label, projects, chats, restored, projectLoadError, restoreProjects } = useDesk();
  const [open, setOpen] = useState(false);
  if (!restored) return <p role="status">{say("Loading projects…", "正在加载项目…")}</p>;
  if (projectId) {
    const project = projects.find(p => p.id === projectId);
    if (!project) return <Navigate replace to={paths.workspaces} />;
    if (newChat) return <WorkbenchView key={location.key} project={project} />;
    if (openProject && project.mainConversationId)
      return <Navigate replace to={projectDestination(mode, project.id, chats)} />;
    return <ProjectHome key={project.id} project={project} chatsOnly={chatsOnly} />;
  }
  return (
    <div className="scroll">
      <section className="content projects project-index">
        <div className="row">
          <h1>{say("All projects", "全部项目")}</h1>
          <button className="primary accent-action" aria-haspopup="dialog" onClick={() => setOpen(true)}>
            <Plus size={16} />{say("New project", "新建项目")}
          </button>
        </div>
        {projectLoadError && <button className="secondary" onClick={() => void restoreProjects()}>
          {say("Could not load local projects · Retry", "本地项目加载失败 · 重试")}
        </button>}
        {!projects.length && !projectLoadError && (
          <div className="project-welcome">
            <Folder size={32} />
            <h2>{say("Create your first project", "创建第一个项目")}</h2>
            <p>{say("Give it a name to start chatting.", "填写项目名称，即可开始会话。")}</p>
          </div>
        )}
        {projects.map(project => {
          const last = mode === "default"
            ? chats.find(c => c.projectId === project.id)?.turns.at(-1)
            : undefined;
          const duplicate = projects.some(p => p.id !== project.id && p.name === project.name);
          const name = duplicate ? project.name + " · " + project.id.slice(0, 8) : project.name;
          return (
            <div key={project.id} className="project-entry">
              <Link className="project-open" to={projectDestination(mode, project.id, chats)}>
                <Folder size={18} aria-hidden="true" />
                <strong title={name}>{name}</strong>
                {last && <small>{label(last.user)}</small>}
              </Link>
              <Link className="icon" to={detail("projectOverview", project.id)}
                aria-label={say("Project overview", "项目概览") + " · " + name}>
                <Settings size={16} />
              </Link>
            </div>
          );
        })}
        {open && <NewProjectDialog close={() => setOpen(false)}
          created={id => { setOpen(false); void go(detail("project", id)); }} />}
      </section>
    </div>
  );
}

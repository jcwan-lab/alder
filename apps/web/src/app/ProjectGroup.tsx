import { ChevronRight, Folder, Pencil, Plus, Settings, SquarePen, Trash2 } from "lucide-react";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLocation, useNavigate } from "react-router-dom";
import { fieldLimits } from "../core/preview/projectTemplates";
import type { Project } from "../core/preview/research";
import { ProjectDialog } from "../features/workspaces/ProjectDialog";
import { ActionMenu, type Point } from "./ChatLink";
import { detail, paths, projectDestination, type ViewMode } from "./navigation/paths";
import { useDesk } from "./Workspace";

type Action = "settings" | "rename" | "delete";

export function ProjectGroup({
  project,
  name,
  view,
  active,
  waiting,
  children,
}: {
  project: Project;
  name: string;
  view: ViewMode;
  active: boolean;
  waiting?: number;
  children: ReactNode;
}) {
  const { say, editorDrafts, chats } = useDesk();
  const { pathname } = useLocation();
  const go = useNavigate();
  const toggle = useRef<HTMLButtonElement>(null);
  const [action, setAction] = useState<Point | Action>();
  const tree = view === "default";
  const [expanded, expand] = useState(tree && active);
  const listId = "project-chats-" + project.id;
  useLayoutEffect(() => {
    if (tree && active) expand(true);
  }, [tree, active, pathname]);
  const home = projectDestination(view, project.id, chats);
  const writing =
    pathname === detail("projectEditor", project.id) || editorDrafts.current.has(project.id);
  const title = name;
  const compose = say("New chat", "新建会话") + " · " + title;
  function newChat() {
    setAction(undefined);
    expand(true);
    void go(detail("projectChat", project.id));
  }
  function close() {
    setAction(undefined);
    toggle.current?.focus({ preventScroll: true });
  }
  return (
    <div className="chat-group">
      <div
        className="project-row"
        onContextMenu={(e) => {
          e.preventDefault();
          setAction({ x: e.clientX, y: e.clientY });
        }}
      >
        <button
          type="button"
          className="navitem"
          title={title}
          ref={toggle}
          aria-haspopup="menu"
          aria-current={!tree && active ? "page" : undefined}
          aria-expanded={tree ? expanded : undefined}
          aria-controls={tree ? listId : undefined}
          onClick={() => {
            if (tree) expand(open => !open);
            else if (pathname !== home) void go(home);
          }}
          onKeyDown={(event) => {
            if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
            event.preventDefault();
            const rect = event.currentTarget.getBoundingClientRect();
            setAction({ x: rect.left + 12, y: rect.bottom });
          }}
        >
          {tree && <ChevronRight className="project-chevron" size={13} aria-hidden />}
          <Folder size={18} aria-hidden="true" />
          <span>{name}</span>
          {!!waiting && <b title={say("Needs review", "待核对")}>{waiting}</b>}
        </button>
        {view === "default" && <button
          className="icon project-compose"
          type="button"
          aria-label={compose}
          title={compose}
          onClick={newChat}
        >
          <Plus size={16} />
        </button>}
      </div>
      {tree && (
        <div className="project-chats" id={listId} hidden={!expanded} role="group" aria-label={title}>
          {children}
        </div>
      )}
      {typeof action === "object" &&
        createPortal(
          <ActionMenu
            label={say("Project actions", "项目操作")}
            point={action}
            close={close}
            dismiss={() => setAction(undefined)}
          >
            <button role="menuitem" onClick={newChat}>
              <SquarePen size={15} />
              {say("New chat", "新建会话")}
            </button>
            <button role="menuitem" onClick={() => setAction("settings")} disabled={writing}>
              <Settings size={15} />
              {say("Project settings", "项目设置")}
            </button>
            <button role="menuitem" onClick={() => setAction("rename")} disabled={writing}>
              <Pencil size={15} />
              {say("Rename", "重命名")}
            </button>
            <button
              role="menuitem"
              className="delete-project"
              onClick={() => setAction("delete")}
              disabled={writing}
            >
              <Trash2 size={15} />
              {say("Delete project", "删除项目")}
            </button>
            {writing && (
              <small>{say("Finish editing the background first.", "请先结束项目背景编辑。")}</small>
            )}
          </ActionMenu>,
          document.body,
        )}
      {action === "settings" && <ProjectDialog action={{ kind: "edit", project }} close={close} />}
      {(action === "delete" || action === "rename") &&
        createPortal(
          <ProjectAction project={project} deleting={action === "delete"} close={close} />,
          document.body,
        )}
    </div>
  );
}

function ProjectAction({
  project,
  deleting,
  close,
}: {
  project: Project;
  deleting: boolean;
  close: () => void;
}) {
  const { say, chats, registerProject, applyProject, removeProject } = useDesk();
  const { pathname } = useLocation();
  const go = useNavigate();
  const dialog = useRef<HTMLDialogElement>(null);
  const [value, setValue] = useState(project.name);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const name = value.trim();
  const title = deleting ? say("Delete project", "删除项目") : say("Rename project", "重命名项目");
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    node.querySelector("input")?.select();
    return () => node.close();
  }, []);
  async function submit() {
    if (pending || (!deleting && !name)) return;
    setPending(true);
    setFailed(false);
    try {
      if (deleting) {
        const home = detail("project", project.id);
        await removeProject(project);
        close();
        if (pathname === home || pathname.startsWith(home + "/") ||
          chats.some(c => c.projectId === project.id && pathname === detail("conversation", c.id))) {
          void go(paths.workspaces, { replace: true });
        }
        return;
      } else if (name !== project.name) {
        const profile = { ...project, name };
        if (project.revision) await registerProject(project.stationId, profile, project);
        else applyProject({ kind: "edit", projectId: project.id, profile });
      }
      close();
    } catch {
      setFailed(true);
      setPending(false);
    }
  }
  return (
    <dialog
      ref={dialog}
      className="card study-dialog project-dialog rename-chat"
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault();
        if (!pending) close();
      }}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <h2>{title}</h2>
        {deleting ? (
          <p>
            {say(
              `Delete “${project.name}” and its project settings, preferences and draft? Chats and reports will be kept without the project. Your local files will stay intact. This cannot be undone.`,
              `确认删除「${project.name}」及其项目设置、偏好和项目草稿？会话和报告会保留并解除关联。本地文件不受影响。此操作无法撤销。`,
            )}
          </p>
        ) : (
          <label className="profile-field">
            {say("Project name", "项目名称")}
            <input
              type="text"
              autoComplete="off"
              value={value}
              maxLength={fieldLimits.name}
              readOnly={pending}
              onChange={(event) => setValue(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && event.nativeEvent.isComposing) event.preventDefault();
              }}
            />
          </label>
        )}
        {failed && (
          <small role="alert">
            {say(
              "Check for pending replies or project changes, then retry.",
              "操作失败，请检查是否仍在回复或项目已变更，再重试。",
            )}
          </small>
        )}
        <div className="row">
          <button type="button" className="subtle" disabled={pending} onClick={close}>
            {say("Cancel", "取消")}
          </button>
          <button
            type="submit"
            className={deleting ? "primary confirm-delete" : "primary"}
            disabled={pending || (!deleting && !name)}
          >
            {deleting ? say("Confirm deletion", "确认删除") : say("Save", "保存")}
          </button>
        </div>
      </form>
    </dialog>
  );
}

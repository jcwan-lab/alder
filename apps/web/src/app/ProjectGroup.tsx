import { ChevronRight, Folder, Pencil, Settings, SquarePen, Trash2 } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useLocation, useNavigate } from "react-router-dom";
import { fieldLimits } from "../core/preview/projectTemplates";
import type { Project } from "../core/preview/research";
import { ProjectDialog } from "../features/workspaces/ProjectDialog";
import { ActionMenu, type Point } from "./ChatLink";
import { detail } from "./navigation/paths";
import { useDesk } from "./Workspace";

type Action = "settings" | "rename" | "delete";

export function ProjectGroup({
  project,
  name,
  count,
  activeChat,
  children,
}: {
  project: Project;
  name: string;
  count: number;
  activeChat: boolean;
  children: ReactNode;
}) {
  const { say, editorDrafts } = useDesk();
  const { pathname } = useLocation();
  const go = useNavigate();
  const toggle = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(activeChat);
  useEffect(() => {
    if (activeChat) setOpen(true);
  }, [activeChat]);
  const [action, setAction] = useState<Point | Action>();
  const home = detail("project", project.id);
  const writing =
    pathname === detail("projectEditor", project.id) || editorDrafts.current.has(project.id);
  const compose = say("New chat", "新建会话") + " · " + name;
  function newChat() {
    setAction(undefined);
    setOpen(true);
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
          title={name}
          ref={toggle}
          aria-expanded={open}
          aria-haspopup="menu"
          aria-current={pathname === home || pathname.startsWith(home + "/") ? "page" : undefined}
          onClick={() => setOpen((value) => !value)}
          onKeyDown={(event) => {
            if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
            event.preventDefault();
            const rect = event.currentTarget.getBoundingClientRect();
            setAction({ x: rect.left + 12, y: rect.bottom });
          }}
        >
          <Folder size={15} aria-hidden />
          <span>{name}</span>
          <small>{count}</small>
          <ChevronRight size={14} aria-hidden />
        </button>
        <button
          className="icon project-compose"
          type="button"
          aria-label={compose}
          title={compose}
          onClick={newChat}
        >
          <SquarePen size={15} />
        </button>
      </div>
      {open && children}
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
  const { say, registerProject, applyProject, removeProject } = useDesk();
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
        if (pathname === home || pathname.startsWith(home + "/")) {
          void go(detail("station", project.stationId), { replace: true });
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
              `Delete “${project.name}” and its project settings, preferences and draft? Chats and reports will be kept without the project. Your workspace and files will stay intact. This cannot be undone.`,
              `确认删除「${project.name}」及其项目设置、偏好和项目草稿？会话和报告会保留并解除关联。工作站和本地文件不受影响。此操作无法撤销。`,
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

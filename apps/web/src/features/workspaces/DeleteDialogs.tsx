import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLocation, useNavigate } from "react-router-dom";
import { useDesk } from "../../app/Workspace";
import { detail, paths } from "../../app/navigation/paths";
import type { Project, Station } from "../../core/preview/research";
import type { Chat } from "../../core/preview/workspace";

export function DeleteChatDialog({ chat, close }: { chat: Chat; close: () => void }) {
  const { say, label, removeChat } = useDesk();
  const { pathname } = useLocation();
  const go = useNavigate();
  const dialog = useRef<HTMLDialogElement>(null);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const heading = say("Delete chat", "删除会话");
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  async function confirm() {
    if (pending) return;
    setPending(true);
    setFailed(false);
    try {
      const currentUrl = detail("conversation", chat.id);
      await removeChat(chat);
      close();
      if (pathname === currentUrl) {
        void go(chat.projectId ? detail("project", chat.projectId) : paths.home, { replace: true });
      }
    } catch {
      setFailed(true);
      setPending(false);
    }
  }
  return createPortal(
    <dialog
      ref={dialog}
      className="card study-dialog project-dialog rename-chat"
      aria-label={heading}
      onCancel={(e) => {
        e.preventDefault();
        if (!pending) close();
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void confirm();
        }}
      >
        <h2>{heading}</h2>
        <p>
          {say(
            `Delete “${label(chat.title)}”? Saved messages in ALDER will be removed permanently. Your local files stay intact. This cannot be undone.`,
            `确认删除「${label(chat.title)}」？ALDER 中保存的对话记录将被永久移除，本地文件不受影响。此操作无法撤销。`,
          )}
        </p>
        {failed && (
          <small role="alert">
            {say(
              "Wait for active replies or pending file approvals to finish, then retry.",
              "无法删除，请等待正在生成的回复或待审批文件任务完成后重试。",
            )}
          </small>
        )}
        <div className="row">
          <button type="button" className="subtle" disabled={pending} onClick={close}>
            {say("Cancel", "取消")}
          </button>
          <button type="submit" className="primary confirm-delete" disabled={pending}>
            {pending ? say("Deleting…", "正在删除…") : say("Confirm deletion", "确认删除")}
          </button>
        </div>
      </form>
    </dialog>,
    document.body,
  );
}

export function DeleteProjectDialog({ project, close }: { project: Project; close: () => void }) {
  const { say, removeProject } = useDesk();
  const { pathname } = useLocation();
  const go = useNavigate();
  const dialog = useRef<HTMLDialogElement>(null);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const heading = say("Delete project", "删除项目");
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  async function confirm() {
    if (pending) return;
    setPending(true);
    setFailed(false);
    try {
      const home = detail("project", project.id);
      await removeProject(project);
      close();
      if (pathname === home || pathname.startsWith(home + "/")) {
        void go(detail("station", project.stationId), { replace: true });
      }
    } catch {
      setFailed(true);
      setPending(false);
    }
  }
  return createPortal(
    <dialog
      ref={dialog}
      className="card study-dialog project-dialog rename-chat"
      aria-label={heading}
      onCancel={(e) => {
        e.preventDefault();
        if (!pending) close();
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void confirm();
        }}
      >
        <h2>{heading}</h2>
        <p>
          {say(
            `Delete “${project.name}” and its project settings, preferences and draft? Chats and reports will be kept without the project. Your workspace and files stay intact. This cannot be undone.`,
            `确认删除「${project.name}」及其项目设置、偏好和项目草稿？会话和报告会保留并解除关联。工作站和本地文件不受影响。此操作无法撤销。`,
          )}
        </p>
        {failed && (
          <small role="alert">
            {say(
              "Check for pending replies or unsaved edits, then retry.",
              "操作失败，请检查是否仍在回复或有未保存的编辑草稿，再重试。",
            )}
          </small>
        )}
        <div className="row">
          <button type="button" className="subtle" disabled={pending} onClick={close}>
            {say("Cancel", "取消")}
          </button>
          <button type="submit" className="primary confirm-delete" disabled={pending}>
            {pending ? say("Deleting…", "正在删除…") : say("Confirm deletion", "确认删除")}
          </button>
        </div>
      </form>
    </dialog>,
    document.body,
  );
}

export function DeleteWorkspaceDialog({ station, close }: { station: Station; close: () => void }) {
  const { say, projects, removeStation } = useDesk();
  const { pathname } = useLocation();
  const go = useNavigate();
  const dialog = useRef<HTMLDialogElement>(null);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const childCount = projects.filter((p) => p.stationId === station.id).length;
  const heading = say("Delete workspace", "删除工作站");
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  async function confirm() {
    if (pending) return;
    setPending(true);
    setFailed(false);
    try {
      const home = detail("station", station.id);
      await removeStation(station);
      close();
      if (pathname === home || pathname.startsWith(home + "/")) {
        void go(paths.workspaces, { replace: true });
      }
    } catch {
      setFailed(true);
      setPending(false);
    }
  }
  return createPortal(
    <dialog
      ref={dialog}
      className="card study-dialog project-dialog rename-chat"
      aria-label={heading}
      onCancel={(e) => {
        e.preventDefault();
        if (!pending) close();
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void confirm();
        }}
      >
        <h2>{heading}</h2>
        <p>
          {childCount > 0
            ? say(
                `Delete workspace “${station.name}” along with its ${childCount} ${childCount === 1 ? "project" : "projects"}, preferences and folder authorization? Chats and reports will be kept without the project. Your local folder and files on disk are never modified or deleted. This cannot be undone.`,
                `确认删除工作站「${station.name}」及其下 ${childCount} 个项目、偏好设置与目录授权？原有会话和报告会保留并解除关联。你磁盘上的本地文件夹和文件绝不会被改动或删除。此操作无法撤销。`,
              )
            : say(
                `Delete workspace “${station.name}”, its preferences and folder authorization? Your local folder and files on disk are never modified or deleted. This cannot be undone.`,
                `确认删除工作站「${station.name}」及其偏好设置与目录授权？你磁盘上的本地文件夹和文件绝不会被改动或删除。此操作无法撤销。`,
              )}
        </p>
        {failed && (
          <small role="alert">
            {say(
              "Finish any active replies or unsaved background edits first, then retry.",
              "无法删除，请先结束正在进行的回复或背景编辑草稿后重试。",
            )}
          </small>
        )}
        <div className="row">
          <button type="button" className="subtle" disabled={pending} onClick={close}>
            {say("Cancel", "取消")}
          </button>
          <button type="submit" className="primary confirm-delete" disabled={pending}>
            {pending ? say("Deleting…", "正在删除…") : say("Confirm deletion", "确认删除")}
          </button>
        </div>
      </form>
    </dialog>,
    document.body,
  );
}

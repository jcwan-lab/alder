import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useDesk } from "../../app/Workspace";
import { desktop } from "../../core/ipc/sample";
import { key } from "../../core/ipc/tasks";
import { FolderSetup } from "./FolderSetup";
import type { FolderPreview } from "../../core/ipc/workspaces";
import { fieldLimits } from "../../core/preview/projectTemplates";
import { nextProjectId } from "../../core/preview/projects";

type Props = {
  reportId?: string;
  reportTitle?: string;
  close: () => void;
  created: (id: string) => void;
};

export function NewProjectDialog({ reportId, reportTitle, close, created }: Props) {
  const { say, projects, chats, registerProject, applyProject } = useDesk();
  const dialog = useRef<HTMLDialogElement>(null);
  const retry = useRef<{ name: string; request: string } | null>(null);
  const [folder, setFolder] = useState<FolderPreview>();
  const [picking, setPicking] = useState(false);
  const [input, setInput] = useState("");
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const name = input.trim();
  const title = say("New project", "新建项目");
  useEffect(() => {
    const panel = dialog.current!;
    panel.showModal();
    panel.querySelector("input")?.focus();
    return () => panel.close();
  }, []);

  async function create() {
    if (!name || pending || picking) return;
    setPending(true);
    setFailed(false);
    const profile = { name };
    try {
      let id: string;
      if (desktop) {
        if (retry.current?.name !== name) retry.current = { name, request: key() };
        id = await registerProject(undefined, profile, undefined, reportId, retry.current.request, folder?.workspace_id);
      } else {
        id = nextProjectId(projects, chats);
        applyProject({ kind: "standalone", profile, reportId });
      }
      if (dialog.current?.open) created(id);
    } catch {
      setPending(false);
      setFailed(true);
    }
  }

  return createPortal(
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
          void create();
        }}
      >
        <h2>{title}</h2>
        <small>{say("You can start multiple chats in this project.", "一个项目可以有多个会话。")}</small>
        <label className="profile-field">
          {say("Project name", "项目名称")}
          <input
            required
            autoComplete="off"
            maxLength={fieldLimits.name}
            readOnly={pending}
            value={input}
            placeholder={say("e.g. Speech evaluation", "例如，语音评测")}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && event.nativeEvent.isComposing) event.preventDefault();
            }}
          />
        </label>
        {desktop && <FolderSetup folder={folder} disabled={pending} picking={picking} busy={setPicking}
          change={value => { retry.current = null; setFolder(value); }} />}
        {reportTitle && <small>{say("Link report · ", "关联报告 · ")}{reportTitle}</small>}
        {failed && (
          <small role="alert">
            {say("Could not create. Check the name or reselect the folder.", "创建失败，请检查名称或重新选择目录。")}
          </small>
        )}
        <div className="row">
          <button type="button" className="subtle" disabled={pending} onClick={close}>
            {say("Cancel", "取消")}
          </button>
          <button type="submit" className="primary" disabled={!name || pending || picking}>
            {pending
              ? say("Creating…", "正在创建…")
              : say("Create project", "创建项目")}
          </button>
        </div>
      </form>
    </dialog>,
    document.body,
  );
}

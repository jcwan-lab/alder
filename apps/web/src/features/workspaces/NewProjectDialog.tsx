import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useDesk } from "../../app/Workspace";
import { desktop } from "../../core/ipc/sample";
import { key } from "../../core/ipc/tasks";
import { fieldLimits } from "../../core/preview/projectTemplates";
import { nextProjectId, projectDraft, workspaceOrigin } from "../../core/preview/projects";
import type { Station } from "../../core/preview/research";

type Props = {
  station: Station;
  reportId?: string;
  reportTitle?: string;
  close: () => void;
  created: (id: string) => void;
};

export function NewProjectDialog({ station, reportId, reportTitle, close, created }: Props) {
  const { say, projects, registerProject, applyProject } = useDesk();
  const dialog = useRef<HTMLDialogElement>(null);
  const retry = useRef<{ name: string; request: string } | null>(null);
  const [input, setInput] = useState("");
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const name = input.trim();
  const task = workspaceOrigin(station) === "existing_folder";
  const title = task ? say("New task", "新建任务") : say("New project", "新建项目");
  useEffect(() => {
    const panel = dialog.current!;
    panel.showModal();
    panel.querySelector("input")?.focus();
    return () => panel.close();
  }, []);

  async function create() {
    if (!name || pending) return;
    setPending(true);
    setFailed(false);
    const profile = { ...projectDraft(station), name };
    try {
      let id: string;
      if (desktop) {
        if (retry.current?.name !== name) retry.current = { name, request: key() };
        id = await registerProject(station.id, profile, undefined, reportId, retry.current.request);
      } else {
        id = nextProjectId(projects);
        applyProject({ kind: "create", stationId: station.id, profile, reportId });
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
        <small>{station.name}</small>
        <label className="profile-field">
          {task ? say("Task name", "任务名称") : say("Project name", "项目名称")}
          <input
            required
            autoComplete="off"
            maxLength={fieldLimits.name}
            readOnly={pending}
            value={input}
            placeholder={task ? say("e.g. Review notes", "例如，整理复盘思路") : say("e.g. Content ideas", "例如，内容灵感")}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && event.nativeEvent.isComposing) event.preventDefault();
            }}
          />
        </label>
        {reportTitle && <small>{say("Link report · ", "关联报告 · ")}{reportTitle}</small>}
        {failed && (
          <small role="alert">
            {say("Could not create. Check the name and retry.", "创建失败，请检查名称后重试。")}
          </small>
        )}
        <div className="row">
          <button type="button" className="subtle" disabled={pending} onClick={close}>
            {say("Cancel", "取消")}
          </button>
          <button type="submit" className="primary" disabled={!name || pending}>
            {pending
              ? say("Creating…", "正在创建…")
              : task
                ? say("Create task", "创建任务")
                : say("Create project", "创建项目")}
          </button>
        </div>
      </form>
    </dialog>,
    document.body,
  );
}

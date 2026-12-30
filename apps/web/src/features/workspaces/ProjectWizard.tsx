import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useDesk } from "../../app/Workspace";
import { desktop } from "../../core/ipc/sample";
import { fieldLimits, normalizeProfile, type TextField } from "../../core/preview/projectTemplates";
import type { Project } from "../../core/preview/research";

export function ProjectWizard({ project, close }: { project: Project; close: () => void }) {
  const { say, registerProject, applyProject } = useDesk();
  const dialog = useRef<HTMLDialogElement>(null);
  const [draft, update] = useState(project);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const profile = normalizeProfile(draft);
  const fields: Record<TextField, string> = {
    name: say("Project name", "项目名称"),
    objective: say("Goal", "项目目标"),
    summary: say("Summary", "项目介绍"),
    stage: say("Current stage", "当前阶段"),
    background: say("Background", "项目背景"),
    guide: say("How to help", "协作偏好"),
    opener: say("Suggested question", "推荐问题"),
  };
  useLayoutEffect(() => {
    const panel = dialog.current!;
    panel.showModal();
    return () => panel.close();
  }, []);
  async function save() {
    if (!profile || saving) return;
    setSaving(true);
    try {
      if (desktop) await registerProject(draft.stationId, profile, draft);
      else applyProject({ kind: "edit", projectId: draft.id, profile });
      close();
    } catch {
      setError(true);
      setSaving(false);
    }
  }
  const heading = say("Project settings", "项目设置");
  return createPortal(
    <dialog ref={dialog} className="card study-dialog project-dialog" aria-label={heading}
      onCancel={e => { e.preventDefault(); if (!saving) close(); }}>
      <form onSubmit={e => { e.preventDefault(); void save(); }}>
        <h2>{heading}</h2>
        {(Object.keys(fields) as TextField[]).map(field => (
          <label className="profile-field" key={field}>
            {fields[field]}
            <textarea disabled={saving} rows={fieldLimits[field] >= 360 ? 3 : 1}
              required={field === "name"} maxLength={fieldLimits[field]}
              value={draft[field] ?? ""}
              onChange={e => update({ ...draft, [field]: e.target.value })} />
          </label>
        ))}
        {error && <p role="alert">{say("Could not save. Reopen and retry.", "未能保存，请重新打开后重试。")}</p>}
        <div className="row">
          <button type="button" className="subtle" disabled={saving} onClick={close}>{say("Cancel", "取消")}</button>
          <button className="primary" disabled={!profile || saving}>{say("Save", "保存")}</button>
        </div>
      </form>
    </dialog>, document.body,
  );
}

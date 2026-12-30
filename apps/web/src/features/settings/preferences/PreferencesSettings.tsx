import { useState } from "react";
import { Link } from "react-router-dom";
import { ArrowUpRight, BookmarkCheck, Pause, Pencil, Play, Trash2 } from "lucide-react";
import { Select } from "../../../components/Select";
import { useDesk } from "../../../app/Workspace";
import { detail } from "../../../app/navigation/paths";
import type { Choice } from "../../../core/ipc/filingTypes";
import type { Preference, ReportView } from "../../../core/ipc/preferences";
import { validPreferenceNote } from "../../../core/preview/preferences";
import { goals } from "../../../core/preview/research";

type EditDraft =
  | {
      kind: "research_default";
      defaultView: ReportView;
      excludeOutlier: boolean;
      note: string;
    }
  | {
      kind: "filing_layout";
      mode: "type" | "archive" | "folder";
      folder: string;
    };

export function PreferencesSettings() {
  const {
    say,
    label,
    locale,
    preferences,
    memoryEnabled,
    preferenceError,
    toggleMemory,
    updatePreference,
    forgetPreference,
    reloadPreferences,
  } = useDesk();
  const [busyId, setBusyId] = useState<string>();
  const [confirmForget, setConfirmForget] = useState<Preference>();
  const [editingId, setEditingId] = useState<string>();
  const [editDraft, setEditDraft] = useState<EditDraft>();
  const [actionError, setActionError] = useState(false);

  async function onToggleGlobal() {
    setBusyId("__global__");
    setActionError(false);
    try {
      await toggleMemory(!memoryEnabled);
    } catch {
      setActionError(true);
    } finally {
      setBusyId(undefined);
    }
  }

  async function onToggleStatus(pref: Preference) {
    setBusyId(pref.preference_id);
    setActionError(false);
    try {
      await updatePreference({
        preference_id: pref.preference_id,
        version: pref.version,
        status: pref.status === "active" ? "paused" : "active",
      });
    } catch {
      setActionError(true);
      void reloadPreferences();
    } finally {
      setBusyId(undefined);
    }
  }

  function startEdit(pref: Preference) {
    setActionError(false);
    setEditingId(pref.preference_id);
    if (pref.research) {
      setEditDraft({
        kind: "research_default",
        defaultView: pref.research.default_view,
        excludeOutlier: pref.research.exclude_outlier,
        note: pref.research.note ?? "",
      });
    } else if (pref.filing) {
      if ("folder" in pref.filing) {
        setEditDraft({ kind: "filing_layout", mode: "folder", folder: pref.filing.folder });
      } else {
        setEditDraft({ kind: "filing_layout", mode: pref.filing.option, folder: "" });
      }
    }
  }

  async function onSaveEdit(pref: Preference) {
    if (!editDraft) return;
    setBusyId(pref.preference_id);
    setActionError(false);
    try {
      if (editDraft.kind === "research_default" && pref.research) {
        const cleanedNote = validPreferenceNote(editDraft.note);
        await updatePreference({
          preference_id: pref.preference_id,
          version: pref.version,
          research: {
            goal: pref.research.goal,
            default_view: editDraft.defaultView,
            exclude_outlier: editDraft.excludeOutlier,
            note: cleanedNote ?? null,
          },
        });
      } else if (editDraft.kind === "filing_layout") {
        let filing: Choice;
        if (editDraft.mode === "folder") {
          const folder = editDraft.folder.trim();
          if (!folder) return;
          filing = { folder };
        } else {
          filing = { option: editDraft.mode };
        }
        await updatePreference({
          preference_id: pref.preference_id,
          version: pref.version,
          filing,
        });
      }
      setEditingId(undefined);
      setEditDraft(undefined);
    } catch {
      setActionError(true);
      void reloadPreferences();
    } finally {
      setBusyId(undefined);
    }
  }

  async function onConfirmForget(pref: Preference) {
    setBusyId(pref.preference_id);
    setActionError(false);
    try {
      await forgetPreference({ preference_id: pref.preference_id, version: pref.version });
      setConfirmForget(undefined);
      if (editingId === pref.preference_id) {
        setEditingId(undefined);
        setEditDraft(undefined);
      }
    } catch {
      setActionError(true);
      void reloadPreferences();
    } finally {
      setBusyId(undefined);
    }
  }

  function describeRule(pref: Preference) {
    if (pref.research) {
      const goalTitle = label(goals[pref.research.goal]);
      const viewLabel =
        pref.research.default_view === "data"
          ? say("Data table", "数据表")
          : pref.research.default_view === "sources"
            ? say("Sources", "来源")
            : say("Report", "简报");
      const parts = [
        goalTitle,
        say("Default view: ", "默认视图：") + viewLabel,
        ...(pref.research.exclude_outlier
          ? [say("Exclude single peak", "默认排除唯一峰值")]
          : []),
        ...(pref.research.note ? [pref.research.note] : []),
      ];
      return parts.join(" · ");
    }
    if (pref.filing) {
      if ("folder" in pref.filing) {
        return say("Subfolder: ", "子目录：") + pref.filing.folder;
      }
      return pref.filing.option === "archive"
        ? say("Group in Archive", "统一放入 Archive")
        : say("Group by file type", "按文件类型分组");
    }
    return "";
  }

  return (
    <section className="card settings">
      <div className="row">
        <h2>
          <BookmarkCheck size={18} />
          {say("Personal preferences", "个人记忆与偏好")}
        </h2>
        <button
          type="button"
          className={memoryEnabled ? "secondary" : "primary"}
          disabled={busyId === "__global__"}
          onClick={() => void onToggleGlobal()}
        >
          {memoryEnabled ? <Pause size={14} /> : <Play size={14} />}
          {memoryEnabled ? say("Pause memory", "暂停记忆") : say("Resume memory", "启用记忆")}
        </button>
      </div>
      <p>
        {say(
          "ALDER remembers only preferences you explicitly confirm. Preferences adjust defaults within their scope and never grant file, tool, or network access.",
          "ALDER 只记住你明确确认过的偏好。偏好仅用于调整对应范围内的默认值，绝不授予文件、工具或联网权限。",
        )}
      </p>
      <div className="row">
        {say("Status", "当前状态")}
        <span className="badge">
          {memoryEnabled ? say("Active", "已启用") : say("Paused", "已暂停")}
        </span>
      </div>
      {(preferenceError || actionError) && (
        <p role="alert">
          {say(
            "Preferences could not be refreshed or saved. Check version conflicts and retry.",
            "偏好记录同步或保存失败，可能存在版本变更，已刷新最新状态。",
          )}
        </p>
      )}
      {!preferences.length ? (
        <p className="hint">
          {say(
            "No saved preferences yet. Confirm “Remember this setup” on a report or applied file task to add one.",
            "暂无已保存的偏好。可在研究报告底部点击「下次也这样看」，或在已应用的文件任务回执中保存。",
          )}
        </p>
      ) : (
        <div className="records">
          {preferences.map((pref) => {
            const isolated = pref.scope_id.startsWith("unbound:");
            const busy = busyId === pref.preference_id;
            const isEditing = editingId === pref.preference_id && editDraft !== undefined;
            const date = new Date(pref.confirmed_at);
            const stamp = Number.isNaN(date.getTime())
              ? pref.confirmed_at
              : date.toLocaleDateString(locale);
            return (
              <article key={pref.preference_id} className="filing-item">
                <div>
                  <strong>{pref.scope_label}</strong>{" "}
                  <span className="badge">
                    {pref.scope_type === "directory"
                      ? say("Directory", "目录")
                      : isolated ? say("Unlinked", "原归属待核对") : pref.scope_type === "project" ? say("Project", "项目") : say("Legacy shared preference", "历史共享偏好")}
                  </span>{" "}
                  <span className="badge">
                    {pref.status === "active" ? say("Active", "生效中") : say("Paused", "已暂停")}
                  </span>
                  {!isEditing ? (
                    <>
                      <p>{describeRule(pref)}</p>
                      {isolated && <small>{say("This old rule has no verified project. Save it again from the correct report, then forget this copy.",
                        "旧编号无法确认所属项目，已隔离。请从正确项目的报告重新保存，再忘记这条旧记录。")}</small>}
                      <small>
                        v{pref.version} · {say("Confirmed ", "确认于 ")}
                        {stamp}
                      </small>
                    </>
                  ) : editDraft.kind === "research_default" ? (
                    <div className="card settings">
                      <label>
                        {say("Default view", "默认视图")}
                        <Select
                          disabled={busy}
                          ariaLabel={say("Default view", "默认视图")}
                          value={editDraft.defaultView}
                          options={[
                            { value: "report", label: say("Report", "简报") },
                            { value: "data", label: say("Data table", "数据表") },
                            { value: "sources", label: say("Sources", "来源") },
                          ]}
                          onChange={(val) =>
                            setEditDraft({
                              ...editDraft,
                              defaultView: val as ReportView,
                            })
                          }
                        />
                      </label>
                      <label>
                        <input
                          type="checkbox"
                          disabled={busy}
                          checked={editDraft.excludeOutlier}
                          onChange={(e) =>
                            setEditDraft({ ...editDraft, excludeOutlier: e.target.checked })
                          }
                        />
                        {say("Exclude single peak by default", "默认排除唯一峰值")}
                      </label>
                      <label>
                        {say("Note", "备注")}
                        <input
                          maxLength={160}
                          disabled={busy}
                          value={editDraft.note}
                          onChange={(e) => setEditDraft({ ...editDraft, note: e.target.value })}
                        />
                      </label>
                      <div className="model-actions">
                        <button
                          type="button"
                          className="secondary"
                          disabled={busy}
                          onClick={() => {
                            setEditingId(undefined);
                            setEditDraft(undefined);
                          }}
                        >
                          {say("Cancel", "取消")}
                        </button>
                        <button
                          type="button"
                          className="primary"
                          disabled={busy}
                          onClick={() => void onSaveEdit(pref)}
                        >
                          {say("Save v", "保存为 v")}
                          {pref.version + 1}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="card settings">
                      <label>
                        {say("Default grouping", "默认归档方式")}
                        <Select
                          disabled={busy}
                          ariaLabel={say("Default grouping", "默认归档方式")}
                          value={editDraft.mode}
                          options={[
                            { value: "type", label: say("By file type (PDF, TXT, MD)", "按文件类型") },
                            { value: "archive", label: say("Together in Archive", "统一放入 Archive") },
                            { value: "folder", label: say("Custom subfolder", "自定义子目录") },
                          ]}
                          onChange={(val) =>
                            setEditDraft({
                              ...editDraft,
                              mode: val as "type" | "archive" | "folder",
                            })
                          }
                        />
                      </label>
                      {editDraft.mode === "folder" && (
                        <label>
                          {say("Subfolder name", "子目录名")}
                          <input
                            maxLength={40}
                            disabled={busy}
                            value={editDraft.folder}
                            onChange={(e) => setEditDraft({ ...editDraft, folder: e.target.value })}
                          />
                        </label>
                      )}
                      <div className="model-actions">
                        <button
                          type="button"
                          className="secondary"
                          disabled={busy}
                          onClick={() => {
                            setEditingId(undefined);
                            setEditDraft(undefined);
                          }}
                        >
                          {say("Cancel", "取消")}
                        </button>
                        <button
                          type="button"
                          className="primary"
                          disabled={busy || (editDraft.mode === "folder" && !editDraft.folder.trim())}
                          onClick={() => void onSaveEdit(pref)}
                        >
                          {say("Save v", "保存为 v")}
                          {pref.version + 1}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
                {!isEditing && (
                  <div className="model-actions">
                    {pref.source_run_id && (
                      <Link className="subtle" to={detail("run", pref.source_run_id)}>
                        {say("Source run", "来源任务")}
                        <ArrowUpRight size={14} />
                      </Link>
                    )}
                    <button
                      type="button"
                      className="secondary"
                      disabled={busy || isolated}
                      onClick={() => startEdit(pref)}
                    >
                      <Pencil size={14} />
                      {say("Edit", "编辑")}
                    </button>
                    <button
                      type="button"
                      className="secondary"
                      disabled={busy || isolated}
                      onClick={() => void onToggleStatus(pref)}
                    >
                      {pref.status === "active" ? say("Pause", "暂停") : say("Resume", "恢复")}
                    </button>
                    <button
                      type="button"
                      className="subtle"
                      disabled={busy}
                      onClick={() => setConfirmForget(pref)}
                    >
                      <Trash2 size={14} />
                      {say("Forget", "忘记")}
                    </button>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
      {confirmForget && (
        <div className="card" role="alertdialog" aria-label={say("Forget preference", "忘记偏好")}>
          <p>
            <strong>
              {say("Forget this preference for ", "确认忘记该范围的偏好：")}
              {confirmForget.scope_label}
            </strong>
          </p>
          <p>
            {say(
              "Future runs will stop using this default, and any pending file approval based on it must be replanned. Your files stay untouched.",
              "后续任务将不再自动带入此默认值，依赖该规则的待审文件计划将需重新规划。不会修改你的任何文件。",
            )}
          </p>
          <div className="model-actions">
            <button
              type="button"
              className="secondary"
              disabled={busyId === confirmForget.preference_id}
              onClick={() => setConfirmForget(undefined)}
            >
              {say("Cancel", "取消")}
            </button>
            <button
              type="button"
              className="primary"
              disabled={busyId === confirmForget.preference_id}
              onClick={() => void onConfirmForget(confirmForget)}
            >
              {say("Confirm forget", "确认忘记")}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

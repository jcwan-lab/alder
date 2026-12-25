import { useState } from "react";
import { Link } from "react-router-dom";
import { BookmarkPlus, Check } from "lucide-react";
import { useDesk } from "../../app/Workspace";
import { paths } from "../../app/navigation/paths";
import type { ReportView } from "../../core/ipc/preferences";
import { validPreferenceNote } from "../../core/preview/preferences";
import { goals, type Goal, type Project } from "../../core/preview/research";

type Props = {
  project: Project;
  goal: Goal;
  view: ReportView;
  excludeOutlier?: boolean;
  sourceRunId?: string;
};

export function RememberPreference({
  project,
  goal,
  view,
  excludeOutlier = false,
  sourceRunId,
}: Props) {
  const { say, label, stations, savePreference, memoryEnabled } = useDesk();
  const station = stations.find((s) => s.id === project.stationId);
  const durableStation = station?.folder ? station : undefined;
  const [scope, setScope] = useState<"station" | "project">("project");
  const [note, setNote] = useState("");
  const [previewing, setPreviewing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedLabel, setSavedLabel] = useState("");
  const [error, setError] = useState(false);

  const targetId = scope === "station" && durableStation ? durableStation.id : project.id;
  const targetLabel = scope === "station" && durableStation ? durableStation.name : project.name;

  async function confirm() {
    setSaving(true);
    setError(false);
    try {
      const cleaned = validPreferenceNote(note);
      await savePreference({
        scope_type: scope === "station" ? "workspace" : "project",
        station_id: project.stationId,
        scope_id: targetId,
        scope_label: targetLabel,
        kind: "research_default",
        source_run_id: sourceRunId ?? null,
        research: {
          goal,
          exclude_outlier: excludeOutlier,
          default_view: view,
          ...(cleaned ? { note: cleaned } : {}),
        },
      });
      setSavedLabel(targetLabel);
      setPreviewing(false);
    } catch {
      setError(true);
    } finally {
      setSaving(false);
    }
  }

  if (!durableStation || !project.revision) return <small>
    {say("No linked folder. Create a project in a linked workspace to keep defaults.",
      "此项目未关联文件夹。如需记住偏好，请在已关联文件夹的工作站中创建项目。")}
  </small>;
  if (!memoryEnabled) return null;
  if (savedLabel) {
    return (
      <div className="row" role="status">
        <small>
          <Check size={14} />{" "}
          {say("Saved default for ", "已记住默认口径：")}
          {savedLabel}
        </small>
        <Link className="subtle" to={paths.preferences}>
          {say("Manage preferences", "管理偏好")}
        </Link>
      </div>
    );
  }

  if (!previewing) {
    return (
      <button type="button" className="subtle" onClick={() => setPreviewing(true)}>
        <BookmarkPlus size={14} />
        {say("Remember this setup", "下次也这样看")}
      </button>
    );
  }

  return (
    <div className="card settings" role="region" aria-label={say("Confirm preference", "确认偏好")}>
      <p>
        <strong>{say("Save default view and comparison rule?", "记住这次查看方式与默认口径？")}</strong>
      </p>
      {durableStation && (
        <div className="model-actions">
          <button
            type="button"
            className={scope === "station" ? "primary" : "secondary"}
            disabled={saving}
            onClick={() => setScope("station")}
          >
            {say("Workspace (persists across restarts): ", "所属工作站（跨重启生效）：")}
            {durableStation.name}
          </button>
          <button
            type="button"
            className={scope === "project" ? "primary" : "secondary"}
            disabled={saving}
            onClick={() => setScope("project")}
          >
            {say("This project only: ", "仅当前项目：")}
            {project.name}
          </button>
        </div>
      )}
      <p>
        {say("Scope: ", "适用范围：")}
        {targetLabel} · {label(goals[goal])} ·{" "}
        {view === "data"
          ? say("Data table", "数据表")
          : view === "sources"
            ? say("Sources", "来源")
            : say("Report", "简报")}
        {excludeOutlier ? say(" · Exclude single peak", " · 排除唯一峰值") : ""}
      </p>
      <small>
        {goal === "ideas" || goal === "peers"
          ? say("Fixed metric · Median likes on day 7", "固定口径 · 发布后第七天的点赞中位数")
          : say("Metrics and periods follow the source table.", "指标与观察期沿用各自的来源表格。")}
      </small>
      <label>
        {say("Optional note (up to 160 chars)", "可选备注（最多 160 字）")}
        <input
          maxLength={160}
          disabled={saving}
          value={note}
          placeholder={say("e.g. Always inspect 7-day baseline first", "例如：默认先核对七天口径数据表")}
          onChange={(e) => setNote(e.target.value)}
        />
      </label>
      <small>
        {say(
          "Saves display defaults only. Notes are for reference. You can pause or forget defaults in Settings.",
          "只保存展示偏好，备注仅供查看，不会改变计算或授予权限。可在设置里暂停或忘记。",
        )}
      </small>
      {error && (
        <p role="alert">
          {say("Could not save preference. Try again.", "保存偏好失败，请重试。")}
        </p>
      )}
      <div className="model-actions">
        <button
          type="button"
          className="secondary"
          disabled={saving}
          onClick={() => setPreviewing(false)}
        >
          {say("Cancel", "取消")}
        </button>
        <button
          type="button"
          className="primary"
          disabled={saving}
          onClick={() => void confirm()}
        >
          {saving ? say("Saving…", "保存中…") : say("Confirm", "确认记住")}
        </button>
      </div>
    </div>
  );
}

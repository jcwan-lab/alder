import { useEffect, useRef, useState } from "react";
import { FolderOpen, Sparkles, X } from "lucide-react";
import { useDesk } from "../../app/Workspace";
import { desktop } from "../../core/ipc/sample";
import { key } from "../../core/ipc/tasks";
import { discardWorkspace, inspectWorkspace, type FolderPreview } from "../../core/ipc/workspaces";
import { folderRequest, offlineReview } from "../../core/preview/folderReview";
import { parseCoachingReply, type CoachingReply } from "../../core/preview/projectCoach";
import type { ProjectProfile } from "../../core/preview/projectTemplates";
import { WorkspaceFields } from "./ProjectCoach";

export function useFolderSetup() {
  const { say, label, local } = useDesk();
  const [folder, setFolder] = useState<FolderPreview>();
  const [selected, setSelected] = useState<string[]>([]);
  const [model, enableModel] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [review, setReview] = useState<CoachingReply>();
  const [values, setValues] = useState<CoachingReply["changes"]>({});
  const [generated, setGenerated] = useState(false);
  const current = useRef(0);
  const saved = useRef(false);
  const withModel = !!local.active && model;
  useEffect(() => {
    return () => {
      current.current++;
      if (folder && !saved.current) void discardWorkspace(folder.workspace_id).catch(() => {});
    };
  }, [folder]);

  async function choose() {
    setBusy(true);
    setError("");
    const seq = current.current;
    try {
      const preview = await inspectWorkspace();
      if (!preview) return;
      if (seq !== current.current) {
        void discardWorkspace(preview.workspace_id).catch(() => {});
        return;
      }
      saved.current = false;
      setFolder(preview);
      setSelected(preview.sources.filter((s) => s.state === "read").map((s) => s.document));
      return preview.label.slice(0, 60);
    } catch {
      remove();
      setError(
        say(
          "Cannot link this folder. Check access and whether it is already registered.",
          "无法关联，请检查目录权限或确认是否已注册该文件夹。",
        ),
      );
    } finally {
      setBusy(false);
    }
  }
  function remove() {
    setFolder(undefined);
    setReview(undefined);
    setValues({});
    setError("");
  }
  function check(profile: ProjectProfile) {
    if (!folder) return;
    const sources = folder.sources.filter((s) => selected.includes(s.document));
    setError("");
    setReview(undefined);
    setValues({});
    const id = ++current.current;
    function complete(answer?: CoachingReply, problem = "") {
      if (id !== current.current) return;
      const result = answer ?? offlineReview(profile, sources, say);
      setReview(result);
      setValues(result.changes);
      setGenerated(!!answer);
      setError(problem);
      setBusy(false);
    }
    if (!withModel) return complete();
    const text = folderRequest(profile, sources, say);
    if (!text)
      return complete(
        undefined,
        say("Too much text. Go back and select fewer excerpts.", "内容过长，未发送。可返回减少勾选的片段。"),
      );
    setBusy(true);
    const sent = local.ask(
      key(),
      text,
      (answer, failed) => {
        const result = failed ? undefined : parseCoachingReply(label(answer));
        complete(
          result,
          result
            ? ""
            : failed
              ? label(answer)
              : say(
                  "The model reply could not be used. Showing the offline check.",
                  "模型返回的格式无法使用，已切换为离线检查。",
                ),
        );
      },
      { one_shot: true, workspace_review: true },
    );
    if (!sent)
      complete(
        undefined,
        say("The model is busy. Showing the offline check.", "模型忙碌，已切换为离线检查。"),
      );
  }
  function resetReview() {
    current.current++;
    setReview(undefined);
    setValues({});
    setError("");
    setBusy(false);
  }
  function markSaved() {
    saved.current = true;
  }
  return {
    folder,
    busy,
    choose,
    remove,
    error,
    selected,
    setSelected,
    model,
    enableModel,
    withModel,
    check,
    review,
    values,
    setValues,
    generated,
    resetReview,
    markSaved,
  };
}
type Setup = ReturnType<typeof useFolderSetup>;

export function FolderPicker({ setup, chosen }: { setup: Setup; chosen: (name: string) => void }) {
  const { say, local } = useDesk();
  const { folder, busy, selected } = setup;
  if (!desktop)
    return (
      <small>{say("Use the desktop app to link a local folder.", "关联本地文件夹请使用桌面应用。")}</small>
    );
  return (
    <section className="folder-setup">
      <div className="row">
        <FolderOpen size={17} />
        <strong>{folder?.label ?? say("Use an existing folder", "从本地文件夹开始")}</strong>
        <button
          className="secondary"
          disabled={busy}
          onClick={async () => {
            const name = await setup.choose();
            if (name) chosen(name);
          }}
        >
          {folder ? say("Change", "更换") : say("Choose folder", "选择文件夹")}
        </button>
        {folder && (
          <button
            className="icon"
            disabled={busy}
            aria-label={say("Remove folder", "移除文件夹")}
            onClick={() => {
              chosen("");
              setup.remove();
            }}
          >
            <X size={15} />
          </button>
        )}
      </div>
      {!folder ? (
        <small>
          {say(
            "Optional. Preview only README.md, AGENTS.md and BACKGROUND.md at the top level. Files stay unchanged.",
            "可选。仅在本机预览根目录下的 README.md、AGENTS.md 和 BACKGROUND.md，不修改文件。",
          )}
        </small>
      ) : (
        <>
          <small>
            {say(
              "Select excerpts to review. Uncheck anything private.",
              "勾选要检查的片段。请先核对内容，取消勾选不想使用的资料。",
            )}
          </small>
          {folder.sources.map((s) => (
            <div className="folder-source" key={s.document}>
              <label>
                <input
                  type="checkbox"
                  disabled={s.state !== "read"}
                  checked={selected.includes(s.document)}
                  onChange={(e) =>
                    setup.setSelected(
                      e.target.checked ? [...selected, s.document] : selected.filter((n) => n !== s.document),
                    )
                  }
                />
                {s.document}
                <small>
                  {s.state === "missing"
                    ? say("Missing", "未找到")
                    : s.state === "skipped"
                      ? say("Skipped", "已跳过")
                      : [
                          s.redactions.length ? say("Masked", "已脱敏") : "",
                          s.truncated ? say("Excerpt", "已截断") : "",
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                </small>
              </label>
              {s.state === "read" && (
                <details>
                  <summary>{say("View excerpt", "查看片段")}</summary>
                  <pre>{s.excerpt}</pre>
                </details>
              )}
            </div>
          ))}
          {local.active ? (
            <label className="folder-consent">
              <input
                type="checkbox"
                checked={setup.model}
                onChange={(e) => setup.enableModel(e.target.checked)}
              />
              <span>
                {say(
                  "Send selected excerpts and the form (excluding the name) once to ",
                  "将勾选的片段和表单内容（不含名称）单次发送至 ",
                )}
                {local.active.model} · {local.active.endpoint}
              </span>
            </label>
          ) : (
            <small>
              {say(
                "No model connected. ALDER will check the documents offline.",
                "未连接本机模型，将使用离线检查和模板建议。",
              )}
            </small>
          )}
        </>
      )}
      {setup.error && <p role="alert">{setup.error}</p>}
    </section>
  );
}

export function FolderSuggestions({ setup, original }: { setup: Setup; original: ProjectProfile }) {
  const { say } = useDesk();
  const { review, values, generated } = setup;
  if (!review) return <p role="status">{say("Checking the selected material…", "正在检查选中的资料…")}</p>;
  return (
    <div className="folder-suggestions">
      <div className="folder-setup">
        <div className="row">
          <Sparkles size={16} />
          <strong>
            {generated
              ? say("Agent suggestions", "Agent 润色建议")
              : say("Offline check · Template suggestions", "离线检查 · 模板建议")}
          </strong>
        </div>
        {setup.error && <p role="alert">{setup.error}</p>}
        <p>{review.reply}</p>
        <small>
          {say(
            "Edit the suggestions below or restore your original text. Your files stay unchanged.",
            "可直接修改下方建议，或恢复原文。不会改动文件夹中的文件。",
          )}
        </small>
      </div>
      <WorkspaceFields
        original={original}
        values={values}
        change={(field, value) => setup.setValues({ ...values, [field]: value })}
      />
    </div>
  );
}

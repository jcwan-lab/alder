import { useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Building2,
  Check,
  Code2,
  FileText,
  Folder,
  FolderTree,
  GraduationCap,
  Layers3,
  PencilLine,
  Sparkles,
  X,
} from "lucide-react";
import { useNavigate } from "react-router-dom";
import { workspaceQuestions, workspaceExample } from "../../core/preview/projectCoach";
import { FolderPicker, FolderSuggestions, useFolderSetup } from "./FolderSetup";
import { ProjectCoach } from "./ProjectCoach";
import { useDesk } from "../../app/Workspace";
import { detail } from "../../app/navigation/paths";
import type { Project, Report, Station } from "../../core/preview/research";
import { nextProjectId, nextStationId, projectDraft } from "../../core/preview/projects";
import { questions } from "../../core/preview/taskView";
import {
  futureFolders,
  normalizeProfile,
  projectFiles,
  projectTemplates,
  templateForGoal,
  templateIds,
  type ProjectProfile,
  type FileRole,
  type TemplateId,
} from "../../core/preview/projectTemplates";

const icons = {
  creator: Sparkles,
  business: Building2,
  academic: GraduationCap,
  engineering: Code2,
  learning: BookOpen,
  custom: PencilLine,
};
type Step = "template" | "profile" | "coach" | "review";
type WizardProps = { close: () => void } & (
  | { kind: "station"; station?: Station; onCreated?: (stationId: string) => void }
  | { kind: "project"; parent: Station; project?: Project; report?: Report; preset?: Partial<ProjectProfile> }
);

export function ProjectWizard(props: WizardProps) {
  const { close } = props;
  const stationMode = props.kind === "station";
  const editing = stationMode ? props.station : props.project;
  const report = stationMode ? undefined : props.report;
  const { say, label, applyProject, registerStation, recommendations, projects, stations, local } = useDesk();
  const go = useNavigate();
  const title = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [step, setStep] = useState<Step>(stationMode && !editing ? "template" : "profile");
  const [draft, setDraft] = useState<ProjectProfile>(() => {
    if (editing) return stationMode ? { ...editing, opener: undefined } : editing;
    if (stationMode) return { name: "", template: "creator" };
    const base = projectDraft(props.parent);
    if (report)
      return {
        ...base,
        name: label(report.title),
        objective: label(questions[report.goal]),
        template: templateForGoal(report.goal),
        interests: [],
      };
    return { ...base, ...props.preset };
  });
  const templateId = draft.template ?? "custom";
  const template = projectTemplates[templateId];
  const setup = useFolderSetup();
  const linked = stationMode ? props.station?.folder : undefined;
  const folderLabel = setup.folder?.label ?? linked;
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const profile = normalizeProfile(setup.folder && step === "review" ? { ...draft, ...setup.values } : draft);
  const [coaching, setCoaching] = useState(false);
  const [unsent, setUnsent] = useState(false);
  const [existing, setExisting] = useState(false);
  const [useAgent, setUseAgent] = useState(true);
  const canRecommend =
    !!local.active && (stationMode ? step === "review" && !props.onCreated : !editing && !existing);
  const recommend = canRecommend && useAgent && (!setup.folder || setup.withModel);
  const [active, setActive] = useState<FileRole>("intro");
  const steps = {
    template: say("Type", "类型"),
    profile: say("Background", "背景"),
    coach: say("Co-design", "Agent 共创"),
    review: say("Preview", "预览"),
  };
  const patch = (updates: Partial<ProjectProfile>) => setDraft((prev) => ({ ...prev, ...updates }));
  const select = (key: TemplateId) => {
    if (key !== templateId) patch({ template: key, interests: [] });
  };
  useLayoutEffect(() => {
    const panel = dialog.current!;
    panel.showModal();
    return () => panel.close();
  }, []);
  useLayoutEffect(() => {
    if (body.current) body.current.scrollTop = 0;
    heading.current?.focus({ preventScroll: true });
  }, [step]);
  function advance() {
    if (step === "profile" && setup.folder && profile) setup.check(profile);
    setStep(step === "template" ? "profile" : step === "profile" ? "coach" : "review");
  }
  function cancel() {
    if (saving) return;
    dialog.current?.close();
    close();
  }
  const committed = useRef(false);
  async function finish() {
    if (!profile || coaching || unsent || existing || committed.current) return;
    committed.current = true;
    if (stationMode) {
      const stationId = setup.folder?.workspace_id ?? props.station?.id ?? nextStationId(stations);
      if (folderLabel) {
        setSaving(true);
        setSaveError("");
        try {
          await registerStation(stationId, profile, !!props.station);
          setup.markSaved();
        } catch {
          committed.current = false;
          setSaving(false);
          setSaveError(
            say(
              "Could not save. Check the folder and select it again if its contents changed or the selection expired.",
              "保存失败。请检查文件夹，若内容已变化或选择已过期，请返回重新选择。",
            ),
          );
          return;
        }
      } else if (props.station) applyProject({ kind: "editStation", stationId: props.station.id, profile });
      else applyProject({ kind: "createStation", profile });
      if (!props.station && props.onCreated) {
        props.onCreated(stationId);
        return;
      }
      if (recommend) recommendations.generate("projects", stationId, profile);
      cancel();
      if (!props.station) void go(detail("station", stationId));
    } else {
      if (props.project) applyProject({ kind: "edit", projectId: props.project.id, profile });
      else applyProject({ kind: "create", stationId: props.parent.id, profile, reportId: report?.id });
      if (recommend) recommendations.generate("questions", nextProjectId(projects), profile);
      cancel();
      if (!props.project) void go(detail("project", nextProjectId(projects)));
    }
  }
  return createPortal(
    <dialog
      ref={dialog}
      className="card study-dialog project-dialog wizard"
      aria-labelledby={title}
      onCancel={(event) => {
        event.preventDefault();
        cancel();
      }}
    >
      <div className="wizard-body" ref={body}>
        <div className="row">
          <span className="study-label">
            <Layers3 size={17} />
            {stationMode
              ? editing
                ? say("Edit workspace", "编辑工作站")
                : say("New workspace", "创建个人工作站")
              : (editing ? say("Edit project", "编辑项目") : say("New project", "新建项目")) +
                " · " +
                props.parent.name}
          </span>
          <button
            className="icon"
            disabled={saving || (step === "profile" && setup.busy)}
            onClick={cancel}
            aria-label={say("Close", "关闭")}
          >
            <X size={17} />
          </button>
        </div>
        {stationMode && (
          <ol className="wizard-steps">
            {Object.entries(steps).map(([key, text], i) => (
              <li key={key} aria-current={step === key ? "step" : undefined}>
                <span>{i + 1}</span>
                {text}
              </li>
            ))}
          </ol>
        )}
        <h2 tabIndex={-1} ref={heading} id={title}>
          {step === "template"
            ? say("What are you working on?", "你正在做什么？")
            : step === "profile"
              ? stationMode
                ? say("Tell me a little about yourself", "先让我了解一下你")
                : say("Tell us about your project", "让 ALDER 了解你的项目")
              : step === "coach"
                ? say("How can I help you?", "你希望我怎么帮你？")
                : stationMode
                  ? say("Review your workspace", "确认工作站设置")
                  : say("Preview your project folder", "预览项目目录")}
        </h2>
        {report && (
          <div className="wizard-origin">
            <FileText size={15} />
            {say("Link report", "关联报告")} · {label(report.title)} · {report.id.slice(0, 8)}{" "}
            {report.source === "sample" && say("(example)", "（示例）")}
          </div>
        )}
        {step === "template" && (
          <>
            <p>
              {say(
                "Choose a starting point. You can change the template without losing your text.",
                "选择适合的引导。更换模板会更新推荐项，保留你填写的文字。",
              )}
            </p>
            <div className="template-grid">
              {templateIds.map((key) => {
                const Icon = icons[key];
                return (
                  <button key={key} aria-pressed={key === templateId} onClick={() => select(key)}>
                    <span className="template-icon">
                      <Icon size={19} />
                    </span>
                    <span>
                      <strong>{label(projectTemplates[key].title)}</strong>
                      <small>{label(projectTemplates[key].subtitle)}</small>
                    </span>
                    {key === templateId && <Check size={15} />}
                  </button>
                );
              })}
            </div>
          </>
        )}
        {step === "profile" && (
          <>
            {stationMode && !editing && (
              <FolderPicker
                setup={setup}
                chosen={(name) => {
                  if (!draft.name.trim() || draft.name === setup.folder?.label.slice(0, 60)) patch({ name });
                }}
              />
            )}
            {linked && (
              <div className="linked-folder">
                <Folder size={15} />
                {linked} · {say("Settings only. No files will be read.", "仅修改工作站设置，不读取文件。")}
              </div>
            )}
            {!stationMode && !editing && (
              <p>
                {say(
                  "Start from your workspace defaults. Changes here only affect this project.",
                  "已带入工作站的默认设置。可自由修改，仅影响这个项目。",
                )}
              </p>
            )}
            <label className="profile-field">
              {stationMode ? say("Workspace name", "工作站名称") : say("Project name", "项目名称")}
              <input
                required
                maxLength={60}
                value={draft.name}
                onChange={(e) => {
                  setExisting(false);
                  patch({ name: e.target.value });
                }}
                placeholder={
                  stationMode
                    ? say("e.g. My creator studio", "例如，我的动画工作室")
                    : say("e.g. Content ideas or weekly review", "例如，IP 灵感或每周复盘")
                }
              />
            </label>
            {stationMode && (
              <label className="profile-field">
                {label(workspaceQuestions.background)}
                {say(" (optional)", "（选填）")}
                <textarea
                  rows={2}
                  maxLength={500}
                  value={draft.background ?? ""}
                  onChange={(e) => patch({ background: e.target.value })}
                  placeholder={workspaceExample(draft, "background", say)}
                />
              </label>
            )}
            <label className="profile-field">
              {stationMode
                ? label(workspaceQuestions.objective) + say(" (optional)", "（选填）")
                : say("What should this project achieve? (optional)", "这个项目想做成什么？（选填）")}
              <textarea
                rows={2}
                maxLength={240}
                value={draft.objective ?? ""}
                onChange={(e) => patch({ objective: e.target.value })}
                placeholder={workspaceExample(draft, "objective", say)}
              />
            </label>
            {report && (
              <small>
                {say(
                  "Suggested from your report. Edit or clear it.",
                  "名称和目标来自报告方向，可修改或清空目标。",
                )}
              </small>
            )}
            <details className="station-defaults">
              <summary>
                {stationMode
                  ? say("Progress and interests (optional)", "进展和感兴趣的方向（选填）")
                  : say("Customize background and working style", "调整背景与协作方式")}
              </summary>
              {!stationMode && (
                <label className="line">
                  {say("Project type", "项目类型")}
                  <select
                    value={templateId}
                    onChange={(e) => {
                      const id = templateIds.find((t) => t === e.target.value);
                      if (id) select(id);
                    }}
                  >
                    {templateIds.map((t) => (
                      <option key={t} value={t}>
                        {label(projectTemplates[t].title)}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {!stationMode && (
                <label className="profile-field">
                  {label(template.question)}
                  <textarea
                    rows={2}
                    maxLength={500}
                    value={draft.background ?? ""}
                    onChange={(e) => patch({ background: e.target.value })}
                    placeholder={workspaceExample(draft, "background", say)}
                  />
                </label>
              )}
              <label className="profile-field">
                {say("Current stage (optional)", "当前阶段（选填）")}
                <input
                  maxLength={80}
                  value={draft.stage ?? ""}
                  onChange={(e) => patch({ stage: e.target.value })}
                  placeholder={say("e.g. Exploring, testing or reviewing", "例如，构思、起步、验证或复盘")}
                />
              </label>
              <fieldset className="focus-options">
                <legend>{say("Topics to focus on (optional)", "关注方向（可多选）")}</legend>
                {template.prompts.map((prompt, i) => {
                  const choices = draft.interests ?? [];
                  const selected = choices.includes(i);
                  return (
                    <button
                      key={i}
                      aria-pressed={selected}
                      onClick={() =>
                        patch({ interests: selected ? choices.filter((n) => n !== i) : [...choices, i] })
                      }
                    >
                      {selected && <Check size={13} />}
                      {label(prompt)}
                    </button>
                  );
                })}
              </fieldset>
              {!stationMode && (
                <>
                  <label className="profile-field">
                    {say("Working style", "协作方式")}
                    <textarea
                      maxLength={360}
                      value={draft.guide ?? ""}
                      placeholder={label(template.guide)}
                      onChange={(e) => patch({ guide: e.target.value })}
                    />
                  </label>
                  {editing && (
                    <label className="profile-field">
                      {say("Pinned question for this project (optional)", "想在这个项目里常问的问题（选填）")}
                      <textarea
                        maxLength={160}
                        value={draft.opener ?? ""}
                        placeholder={label(template.prompts[draft.interests?.[0] ?? 0])}
                        onChange={(e) => patch({ opener: e.target.value })}
                      />
                    </label>
                  )}
                </>
              )}
            </details>
          </>
        )}
        {setup.folder && step === "coach" && <FolderSuggestions setup={setup} original={draft} />}
        {stationMode && !setup.folder && (step === "coach" || step === "review") && (
          <div hidden={step !== "coach"}>
            <ProjectCoach
              draft={draft}
              replace={setDraft}
              busy={coaching}
              setBusy={setCoaching}
              setUnsent={setUnsent}
            />
          </div>
        )}
        {step === "review" && stationMode && profile && (
          <>
            {folderLabel && (
              <div className="linked-folder">
                <Folder size={16} />
                <strong>{folderLabel}</strong>
                <small>{say("Read-only link", "只读关联")}</small>
              </div>
            )}
            <div className="card project-overview">
              <strong>
                {profile.name} · {label(template.title)}
              </strong>
              {profile.background && (
                <p>
                  <b>{say("Your work", "你做的事")}</b> · {profile.background}
                </p>
              )}
              {profile.objective && (
                <p>
                  <b>{say("Your goal", "你的目标")}</b> · {profile.objective}
                </p>
              )}
              {profile.stage && <p>{profile.stage}</p>}
              {!!profile.interests?.length && (
                <p>{profile.interests.map((i) => label(template.prompts[i])).join(" · ")}</p>
              )}
              <p>
                <b>{say("How I’ll answer", "我会怎么回答")}</b> · {profile.guide || label(template.guide)}
              </p>
            </div>
            <p>
              {say(
                "Next, pick a suggested project or start your own. You can chat inside each project.",
                "确认后，可以挑一个推荐项目，也可以自己建。进入项目后再开始聊天。",
              )}
            </p>
          </>
        )}
        {!stationMode && profile && (
          <details className="station-defaults">
            <summary>{say("Preview project folder", "预览项目目录")}</summary>
            <div className="folder-switch">
              <button aria-pressed={!existing} onClick={() => setExisting(false)}>
                {say("New folder", "新建目录")}
              </button>
              <button
                aria-pressed={existing}
                onClick={() => {
                  setExisting(true);
                  setActive("intro");
                }}
              >
                {say("Existing folder example", "已有目录示例")}
              </button>
            </div>
            <p>
              {existing
                ? say(
                    "Read-only simulation. The sample README already exists and will be kept. No folder is opened.",
                    "只读演练。示例中已有 README.md，将保留原文，不补写其他文件。未打开本机目录。",
                  )
                : say(
                    "Select files to include and click a name to preview its contents. Nothing is written to disk.",
                    "勾选要保留的草稿，点击文件名查看内容。不会写入磁盘。",
                  )}
            </p>
            <DirectoryPreview
              profile={profile}
              existing={existing}
              active={active}
              choose={setActive}
              exclude={(excluded) => patch({ excluded })}
            />
          </details>
        )}
        {canRecommend && local.active && (!setup.folder || setup.withModel) && (
          <label className="folder-consent">
            <input
              type="checkbox"
              checked={useAgent}
              disabled={saving}
              onChange={(e) => setUseAgent(e.target.checked)}
            />
            <span>
              {stationMode
                ? say(
                    "On confirmation, send the type, interests, background and goal to ",
                    "确认时，将类型、关注方向、背景和目标发给 ",
                  )
                : say(
                    "On confirmation, send the project name, type, interests and goal to ",
                    "确认时，将项目名、类型、关注方向和目标发给 ",
                  )}
              {local.active.model} · {local.active.endpoint}
              {stationMode
                ? say(" for project ideas.", " 推荐项目。")
                : say(" for conversation starters.", " 推荐会话问题。")}
            </span>
          </label>
        )}
        {saveError && <p role="alert">{saveError}</p>}
        <div className="wizard-note">
          {folderLabel
            ? say(
                "Confirmation saves the folder link and displayed settings locally. No files are changed. Projects last for this window only.",
                "确认后只在本机保存文件夹关联和预览中的设置，不修改原文件。项目仅当前窗口有效。",
              )
            : say(
                "Temporary workspaces and projects last for this window only. No file access.",
                "临时工作站和项目仅当前窗口有效，不读写本机文件。",
              )}
        </div>
      </div>
      <footer className="wizard-actions">
        <button
          className="subtle"
          disabled={coaching || unsent || saving || (step === "profile" && setup.busy)}
          onClick={
            !stationMode || step === "template"
              ? cancel
              : () => {
                  setUnsent(false);
                  setSaveError("");
                  if (step === "coach" && setup.folder) setup.resetReview();
                  setStep(step === "review" ? "coach" : step === "profile" ? "template" : "profile");
                }
          }
        >
          {stationMode && step !== "template" && <ArrowLeft size={14} />}
          {!stationMode || step === "template" ? say("Cancel", "取消") : say("Back", "上一步")}
        </button>
        {!stationMode && existing ? (
          <button className="primary" onClick={() => setExisting(false)}>
            {say("Return to my draft", "返回我的草稿")}
          </button>
        ) : !stationMode || step === "review" ? (
          <button
            className="primary"
            disabled={!profile || saving || (recommend && !!local.busy)}
            onClick={finish}
          >
            <Check size={15} />
            {saving
              ? say("Saving…", "保存中…")
              : recommend
                ? stationMode
                  ? say("Confirm & suggest projects", "确认并推荐项目")
                  : say("Create & suggest questions", "创建并推荐问题")
                : editing
                  ? say("Save changes", "确认修改")
                  : stationMode
                    ? say("Confirm workspace", "确认创建工作站")
                    : say("Create project", "确认创建项目")}
          </button>
        ) : (
          <button
            className="primary"
            disabled={
              step !== "template" &&
              (!profile ||
                coaching ||
                unsent ||
                setup.busy ||
                (!!setup.folder && (step === "coach" ? !setup.review : setup.withModel && !!local.busy)))
            }
            onClick={advance}
          >
            {step === "template"
              ? say("Next", "下一步")
              : step === "profile"
                ? setup.folder
                  ? setup.withModel
                    ? say("Send for review", "发送并检查")
                    : say("Check offline", "开始离线检查")
                  : say("Continue with ALDER", "下一步，和 ALDER 共创")
                : setup.folder
                  ? say("Accept & preview", "确认建议并预览")
                  : say("Review workspace", "预览工作站")}
            <ArrowRight size={15} />
          </button>
        )}
      </footer>
    </dialog>,
    document.body,
  );
}

type PreviewProps = {
  profile: ProjectProfile;
  existing?: boolean;
  active: FileRole;
  choose: (role: FileRole) => void;
  exclude?: (roles: FileRole[]) => void;
};
export function DirectoryPreview({ profile, existing, active, choose, exclude }: PreviewProps) {
  const { say, label } = useDesk();
  const files = projectFiles(profile, say);
  const omitted = profile.excluded ?? [];
  const shown = exclude ? files : files.filter((file) => !omitted.includes(file.role));
  const selected = shown.find((file) => file.role === active) ?? shown[0];
  return (
    <>
      <section className="folder-panel">
        <div>
          <strong>
            <Folder size={16} />
            {profile.name}/
          </strong>
          {shown.map((file) => (
            <div key={file.role} className="file-choice" data-active={selected === file}>
              {exclude && !existing && (
                <input
                  type="checkbox"
                  aria-label={say("Include ", "包含 ") + file.path}
                  checked={!omitted.includes(file.role)}
                  onChange={(e) =>
                    exclude(
                      e.target.checked ? omitted.filter((r) => r !== file.role) : [...omitted, file.role],
                    )
                  }
                />
              )}
              <button onClick={() => choose(file.role)} aria-pressed={selected === file}>
                <span>{file.path}</span>
                <small>
                  {existing
                    ? file.role === "intro"
                      ? say("Already exists · keep", "已存在 · 保留")
                      : say("Missing · skip", "缺少 · 跳过")
                    : file.title}
                </small>
              </button>
            </div>
          ))}
          {!shown.length && <small>{say("No files selected", "未选择文件草稿")}</small>}
        </div>
        {selected && (
          <div className="file-copy">
            <strong>
              <FileText size={14} />
              {selected.path}
            </strong>
            {existing && selected.role === "intro" && (
              <>
                <small>{say("Original sample · unchanged", "示例原文 · 保留")}</small>
                <pre>{say("# My existing project", "# 我已有的项目")}</pre>
              </>
            )}
            <small>
              {existing
                ? say("Suggested draft · skipped", "建议草稿 · 已跳过")
                : omitted.includes(selected.role)
                  ? say("Excluded", "已排除")
                  : say("Preview", "草稿预览")}
            </small>
            <pre>{selected.body}</pre>
          </div>
        )}
      </section>
      <details className="future-tree">
        <summary>
          <FolderTree size={15} />
          {say("Folders added as needed", "后续按需添加的目录")}
        </summary>
        <div>
          {Object.entries(futureFolders).map(([key, value]) => (
            <small key={key}>
              {key}/ · {label(value)}
            </small>
          ))}
        </div>
      </details>
    </>
  );
}

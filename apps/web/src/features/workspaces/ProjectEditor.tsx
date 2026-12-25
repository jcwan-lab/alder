import { desktop } from "../../core/ipc/sample";
import { useState } from "react";
import { Check, FileText, FolderOpen, Quote, Sparkles, Undo2 } from "lucide-react";
import { useDesk } from "../../app/Workspace";
import {
  sections,
  hasChanges,
  applyRevision,
  fieldSelection,
  type Selection,
} from "../../core/preview/projectEditor";
import {
  projectFiles,
  projectTemplates,
  normalizeProfile,
  type FileRole,
  type ProjectProfile,
} from "../../core/preview/projectTemplates";
import type { Project, Station } from "../../core/preview/research";
import { DocumentRefinement } from "./DocumentRefinement";
import { EditableSection } from "./EditableSection";

type EditorProps = { project: Project; station?: never } | { station: Station; project?: never };

export default function ProjectEditor(props: EditorProps) {
  const station = props.station;
  const target: Project | Station = station ?? props.project;
  const durable = !!station?.id.match(/^[a-f0-9]{32}$/) || !!props.project?.revision;
  const { say, label, editorDrafts, applyProject, registerStation, registerProject } = useDesk();
  const [draft, setDraft] = useState<ProjectProfile>(() => editorDrafts.current.get(target.id) ?? target);
  const [role, choose] = useState<FileRole>("background");
  const [preview, showPreview] = useState(false);
  const [selection, setSelection] = useState<Selection>();
  const [opened, open] = useState(false);
  const [composing, compose] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(false);
  function close() {
    setSelection(undefined);
    open(false);
  }
  function select(range?: Selection) {
    // Keep a quote pinned when the user moves focus to the instructions.
    if (range || !opened) setSelection(range);
  }
  function selectPreview(element: HTMLPreElement) {
    const selected = window.getSelection();
    const range = selected?.rangeCount ? selected.getRangeAt(0) : undefined;
    if (!range || range.collapsed || !element.contains(range.commonAncestorContainer)) return select();
    const preceding = range.cloneRange();
    preceding.selectNodeContents(element);
    preceding.setEnd(range.startContainer, range.startOffset);
    const start = preceding.toString().length;
    select({ start, end: start + range.toString().length });
  }
  const [previous, remember] = useState<ProjectProfile>();
  const [saved, setSaved] = useState(false);
  const normalized = normalizeProfile(draft);
  const dirty = hasChanges(draft, target);
  const template = projectTemplates[draft.template ?? "custom"];
  const files = projectFiles(draft, say).filter((f) => !draft.excluded?.includes(f.role));
  if (!draft.excluded?.includes("background") && !files.some((f) => f.role === "background")) {
    files.push({
      role: "background",
      path: "BACKGROUND.md",
      title: say("Background", "项目背景"),
      body: "",
      spans: [],
    });
  }
  const file = files.find((f) => f.role === role) ?? files[0];
  const canRefine = file?.spans.some((span) => selection || span.field !== "name");
  function edit(next: ProjectProfile) {
    if (selection) close();
    setDraft(next);
    setSaved(false);
    setSaveError(false);
    if (hasChanges(next, target)) editorDrafts.current.set(target.id, next);
    else editorDrafts.current.delete(target.id);
  }
  async function save() {
    if (!dirty || !normalized || saving) return;
    setSaving(true);
    setSaveError(false);
    try {
      if (station) {
        if (durable) await registerStation(station.id, normalized, true);
        else applyProject({ kind: "editStation", stationId: station.id, profile: normalized });
      } else if (props.project?.revision) {
        await registerProject(props.project.stationId, normalized, props.project);
      } else {
        applyProject({ kind: "edit", projectId: target.id, profile: normalized });
      }
      setDraft(normalized);
      editorDrafts.current.delete(target.id);
      close();
      remember(undefined);
      setSaved(true);
    } catch {
      setSaveError(true);
    } finally {
      setSaving(false);
    }
  }
  if (!file)
    return (
      <p>
        {say(
          "Include a document in Project settings to start editing.",
          "请先在「项目设置」中勾选要编辑的文档。",
        )}
      </p>
    );
  return (
    <div
      className="project-editor card"
      onKeyDown={(e) => {
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
          e.preventDefault();
          if (!e.nativeEvent.isComposing) void save();
        }
      }}
    >
      <div className="editor-toolbar">
        <div className="folder-switch">
          <button
            aria-pressed={!preview}
            onClick={() => {
              close();
              showPreview(false);
            }}
          >
            {say("Edit", "编辑")}
          </button>
          <button
            aria-pressed={preview}
            onClick={() => {
              close();
              showPreview(true);
            }}
          >
            {say("Preview", "预览")}
          </button>
        </div>
        <span role="status">
          {saveError
            ? say("Could not save workspace settings", "保存工作站设置失败，请重试")
            : !normalized
              ? station
                ? say("Check the workspace name", "请填写工作站名称")
                : say("Check the project name", "请填写项目名称")
              : saving
                ? say("Saving…", "保存中…")
                : dirty
                  ? say("Unsaved draft", "草稿未应用")
                  : saved
                    ? durable
                      ? say("Saved locally · No disk writes", "已保存到本机 · 未改写磁盘文件")
                      : desktop ? say("Applied locally","已在本机应用") : say("Applied in this window", "已应用到当前窗口")
                    : say("No disk writes", "未写入磁盘")}
        </span>
        {previous && (
          <button
            className="subtle"
            disabled={saving}
            onClick={() => {
              edit(previous);
              remember(undefined);
              close();
            }}
          >
            <Undo2 size={13} />
            {say("Undo", "撤回")}
          </button>
        )}
        <button className="primary" disabled={!normalized || !dirty || saving} onClick={() => void save()}>
          <Check size={14} />
          {station
            ? durable
              ? say("Save workspace", "保存到工作站")
              : say("Apply to workspace", "应用到工作站")
            : say("Apply to project", "应用到项目")}
        </button>
      </div>
      <div className="editor-layout">
        <div className="editor-files">
          <strong>
            <FolderOpen size={15} />
            {station ? say("Workspace documents", "工作站文档") : say("Documents", "项目文档")}
          </strong>
          {files.map((item) => (
            <button
              key={item.role}
              aria-pressed={file.role === item.role}
              onClick={() => {
                choose(item.role);
                close();
              }}
            >
              <FileText size={15} />
              <span>
                {item.title}
                <small>{item.path}</small>
              </span>
            </button>
          ))}
          <small>
            {durable
              ? say(
                  "Saves these settings in ALDER’s local database. Files in your folder stay unchanged.",
                  "保存到 ALDER 本机数据库，重启后保留。不会改写文件夹里的原文件。",
                )
              : desktop ? say("Apply changes to save them on this Mac.","应用后将保存在本机。") : say("Window only. Closing clears your edits.", "仅当前窗口有效，关窗后清空。")}
          </small>
        </div>
        <div
          className="editor-document"
          onCompositionStart={() => compose(true)}
          onCompositionEnd={() => compose(false)}
        >
          {!opened ? (
            <div className="editor-document-head">
              <div>
                <strong>{file.path}</strong>
                <small>
                  {canRefine
                    ? say(
                        "Refine the whole file or select text to quote.",
                        "默认润色全文，也可以选中文字后引用。",
                      )
                    : say("Add text to start refining.", "填写正文后即可润色。")}
                </small>
              </div>
              <button
                className="subtle"
                disabled={!canRefine || composing}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => open(true)}
              >
                {selection ? (
                  <>
                    <Quote size={14} />
                    {say("Refine quote", "引用润色")}
                  </>
                ) : (
                  <>
                    <Sparkles size={14} />
                    {say("Refine with Agent", "Agent 润色")}
                  </>
                )}
              </button>
            </div>
          ) : (
            <DocumentRefinement
              key={selection ? "quote" : "document"}
              target={{ file, quote: selection }}
              composing={composing}
              close={close}
              removeQuote={() => setSelection(undefined)}
              onAccept={(patch) => {
                remember(draft);
                edit(applyRevision(draft, patch));
                close();
              }}
            />
          )}
          {preview ? (
            <pre
              tabIndex={0}
              onMouseUp={(e) => selectPreview(e.currentTarget)}
              onKeyUp={(e) => selectPreview(e.currentTarget)}
              onTouchEnd={(e) => selectPreview(e.currentTarget)}
            >
              {file.body || say("Add background to preview this document.", "填写背景后即可预览文档。")}
            </pre>
          ) : (
            <>
              {sections[file.role].map((field) => {
                const value = draft[field] ?? (field === "guide" ? label(template.guide) : "");
                return (
                  <EditableSection
                    key={field}
                    field={field}
                    value={value}
                    select={(range) => select(fieldSelection(file, field, value, range))}
                    change={(value) => {
                      remember(undefined);
                      edit({ ...draft, [field]: value });
                    }}
                  />
                );
              })}
              {file.role === "background" && (
                <fieldset className="focus-options">
                  <legend>{say("Focus", "关注方向")}</legend>
                  {template.prompts.map((prompt, i) => {
                    const interests = draft.interests ?? [];
                    const selected = interests.includes(i);
                    return (
                      <button
                        key={i}
                        aria-pressed={selected}
                        onClick={() => {
                          close();
                          remember(undefined);
                          edit({
                            ...draft,
                            interests: selected ? interests.filter((n) => n !== i) : [...interests, i],
                          });
                        }}
                      >
                        {selected && <Check size={13} />}
                        {label(prompt)}
                      </button>
                    );
                  })}
                </fieldset>
              )}
              {file.role === "guide" && (
                <small>
                  {say(
                    "Clearing this field restores the template. Guidance never grants file access.",
                    "清空后恢复模板建议。协作方式不会授予文件访问权限。",
                  )}
                </small>
              )}
            </>
          )}
        </div>
      </div>
      {dirty && (
        <div className="editor-footer">
          <small>
            {station
              ? say(
                  "Changes apply to future projects in this workspace. Files on disk stay unchanged.",
                  "保存后将应用于本工作站后续新建的项目，不会改写磁盘文件。",
                )
              : say(
                  "Choose saved notes under References before sending.",
                  "发送前可在「本次参考」勾选已保存的项目资料。",
                )}
          </small>
          <button
            className="subtle"
            disabled={saving}
            onClick={() => {
              remember(draft);
              edit(target);
              close();
            }}
          >
            {say("Reset draft", "还原草稿")}
          </button>
        </div>
      )}
    </div>
  );
}

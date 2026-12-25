import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Paperclip, X, FolderOpen, Search, Trash2 } from "lucide-react";
import { Select } from "../../components/Select";
import { useDesk } from "../../app/Workspace";
import {
  binding,
  deskAction,
  type DeskResult,
  type Citation,
  type Note,
  type Plan,
  type Review,
} from "../../core/ipc/desk";
import { sendMessage } from "../../core/ipc/chat";
import { key } from "../../core/ipc/tasks";
import type { Project } from "../../core/preview/research";
import { safeExcerpt } from "../../core/preview/memory";

export type ReferenceChoice = {
  owner: string;
  notes: Partial<Record<Note, string>>;
  clips: Citation[];
  epoch?: number;
  excluded?: number[];
};
type Props = {
  project?: Project;
  recent: NonNullable<Review["recent"]>;
  model: string;
  question: string;
  owner: string;
  value?: ReferenceChoice;
  change: (data?: ReferenceChoice) => void;
};

export function TurnSources({ project, recent, model, question, owner, value, change }: Props) {
  const {
    local,
    stations,
    workspaceAccess,
    say,
    memoryEnabled,
    restoreStations,
    editorDrafts,
    contextEpoch,
    refreshContext,
  } = useDesk();
  const scope = binding(project);
  const parent = stations.find((s) => s.id === project?.stationId);
  const readable = parent && workspaceAccess.get(parent.id)?.readable;
  const panel = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [results, setResults] = useState<DeskResult>();
  const [query, setQuery] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [target, setTarget] = useState<"project" | "station">("project");
  const [proposal, setProposal] = useState<string>();
  const [confirm, setConfirm] = useState<Note>();
  const generation = useRef(0);
  const searchPrompt = Array.from(question.trim()).slice(0, 800).join("");
  const notes = value?.notes ?? {};
  const clips = value?.clips ?? [];
  const excluded = value?.excluded ?? [];
  const count = Object.keys(notes).length + clips.length;
  const grant = results?.grant;
  const active = local.active;
  const epoch = results?.epoch ?? contextEpoch;
  const fields: [Note, string, string | undefined][] = [
    ["objective", say("Goal", "项目目标"), project?.objective],
    ["background", say("Project background", "项目背景"), project?.background],
    ["summary", say("Summary", "项目介绍"), project?.summary],
    ["stage", say("Stage", "当前阶段"), project?.stage],
    ["guide", say("Project preferences", "项目偏好"), project?.guide],
    ["station_guide", say("Workspace preferences", "工作站偏好"), parent?.guide],
  ];
  function select(patch: Partial<ReferenceChoice>) {
    setProposal(undefined);
    change({ owner, epoch, clips, notes, excluded, ...patch });
  }
  useEffect(() => {
    if (open) panel.current?.showModal();
  }, [open]);
  useEffect(
    () => () => {
      generation.current++;
    },
    [],
  );
  useEffect(() => {
    if (!grant) return;
    const id = window.setTimeout(() => {
      setResults(undefined);
      change(undefined);
      setProposal(undefined);
      setError(say("Preview expired. Open the file list again.", "预览已过期，请重新打开文件列表。"));
    }, 300000);
    return () => window.clearTimeout(id);
  }, [grant]);
  async function run(work: (valid: () => boolean) => Promise<void>) {
    const ticket = ++generation.current;
    const valid = () => ticket === generation.current;
    setPending(true);
    setError("");
    setConfirm(undefined);
    try {
      await work(valid);
    } catch (e) {
      if (valid())
        setError(
          e === "cancelled"
            ? say("Selection cancelled.", "已取消选择。")
            : say(
                "Cannot use this source. Check permissions, version and file type, or search manually.",
                "无法使用这份资料。请检查权限、版本和文件格式，或改用手动查找。",
              ),
        );
    } finally {
      if (valid()) setPending(false);
    }
  }
  function lookup(plan?: Plan, agent = false) {
    if (!scope) return;
    void run(async (valid) => {
      const response = await deskAction(
        !grant
          ? { op: readable ? "browse" : "open", project: scope }
          : agent && active
            ? {
                op: "agent",
                project: scope,
                grant,
                session: active.session,
                prompt: searchPrompt,
                model: active.model,
              }
            : { op: "lookup", project: scope, grant, plan: plan ?? { tool: "list" } },
      );
      if (!valid()) return;
      if (response.epoch !== contextEpoch) {
        await refreshContext();
        change(undefined);
      }
      setResults(response);
    });
  }
  async function reset() {
    generation.current++;
    setPending(false);
    setResults(undefined);
    change(undefined);
    setProposal(undefined);
    setConfirm(undefined);
    if (grant && scope) {
      try {
        await deskAction({ op: "revoke", project: scope, grant });
        await refreshContext();
      } catch {
        setError(
          say("Removed here. Could not verify revocation.", "已移除本次引用，暂时无法核实撤权状态。"),
        );
      }
    }
  }
  function suggest() {
    if (!scope || !active || !clips.length || !grant) return;
    setProposal(undefined);
    void run(async (valid) => {
      const reply = await sendMessage({
        session: active.session,
        conversation_id: key(),
        turn: 1,
        one_shot: true,
        text: say(
          "Write a short factual background from the selected evidence. Cite file and line numbers. Plain text, under 450 characters.",
          "根据选中的资料写一段简短的背景，标注文件和行号，保留不确定性。只返回正文，450 字以内。",
        ),
        review: {
          project: scope,
          model: active.model,
          endpoint: active.endpoint,
          epoch,
          sources: clips.map((c) => c.token!),
        },
      });
      if (reply.timing?.truncated || !safeExcerpt(reply.text)) throw Error("invalid");
      if (valid()) setProposal(reply.text);
    });
  }
  function save() {
    if (!scope || !grant || !proposal || epoch == null) return;
    void run(async (valid) => {
      await deskAction({
        op: "apply",
        project: scope,
        target,
        grant,
        epoch,
        value: proposal.trim(),
        sources: clips.map((c) => c.token!),
      });
      if (valid()) {
        change(undefined);
        setProposal(undefined);
        setResults(undefined);
        setOpen(false);
      }
      await restoreStations();
      await refreshContext();
    });
  }
  function forget(field: Note) {
    if (!scope || epoch == null) return;
    if (confirm !== field) {
      setConfirm(field);
      return;
    }
    void run(async (valid) => {
      await deskAction({ op: "forget", field, project: scope, epoch });
      if (valid()) {
        change(undefined);
        setConfirm(undefined);
        setOpen(false);
      }
      await restoreStations();
      await refreshContext();
    });
  }
  if (!scope && !recent.length) return null;
  return (
    <>
      <button
        type="button"
        className="subtle reference-toggle"
        title={say("Choose references (optional)", "指定本次参考（可选）")}
        aria-label={say("References", "本次参考")}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <Paperclip size={16} />
        {count > 0 ? " · " + count : ""}
      </button>
      {open &&
        createPortal(
          <dialog
            ref={panel}
            className="card study-dialog source-dialog"
            aria-label={say("References", "本次参考")}
            onCancel={() => {
              setOpen(false);
              setConfirm(undefined);
            }}
          >
            <div className="row">
              <h2>{say("References for this message", "本次参考")}</h2>
              <button
                className="icon"
                onClick={() => {
                  setOpen(false);
                  setConfirm(undefined);
                }}
                aria-label={say("Close", "关闭")}
              >
                <X size={17} />
              </button>
            </div>
            <small>
              {active ? model + " · " + active.endpoint : say("Local preview only", "仅本机预览")}
            </small>
            {!!recent.length && (
              <details>
                <summary>
                  {say("Recent turns", "近期对话")} · {recent.length - excluded.length}/{recent.length}
                </summary>
                {recent.map((pair, i) => (
                  <label key={i}>
                    <input
                      type="checkbox"
                      disabled={pending}
                      checked={!excluded.includes(i)}
                      onChange={() =>
                        select({
                          excluded: excluded.includes(i)
                            ? excluded.filter((index) => index !== i)
                            : [...excluded, i],
                        })
                      }
                    />
                    <span>
                      {pair.question}
                      <small>{pair.answer}</small>
                    </span>
                  </label>
                ))}
              </details>
            )}
            {scope && (
              <>
                <h3>{say("Project notes", "项目资料")}</h3>
                <small>
                  {memoryEnabled
                    ? say(
                        "Choosing notes overrides automatic search for this message. Forgetting clears a saved field and keeps earlier chats.",
                        "手选资料后，本轮仅参考勾选项。遗忘会清空对应字段，历史会话仍保留。",
                      )
                    : say("Memory is paused.", "记忆已暂停。")}
                </small>
                {fields.map(
                  ([field, label, text]) =>
                    text && (
                      <div className="source-line" key={field}>
                        <label>
                          <input
                            type="checkbox"
                            disabled={
                              !active || !memoryEnabled || pending || epoch == null || !safeExcerpt(text)
                            }
                            checked={notes[field] === text}
                            onChange={() => {
                              const next = { ...notes };
                              if (next[field]) delete next[field];
                              else next[field] = text;
                              select({ notes: next });
                            }}
                          />
                          <span>
                            {label}
                            <small>{text}</small>
                          </span>
                        </label>
                        <button className="subtle" disabled={pending} onClick={() => forget(field)}>
                          {confirm === field ? (
                            say("Confirm forget", "确认遗忘")
                          ) : (
                            <Trash2 aria-label={say("Forget ", "遗忘") + label} size={15} />
                          )}
                        </button>
                      </div>
                    ),
                )}
                {parent?.folder && (
                  <>
                    <h3>
                      {say("Choose sources", "选择资料")} · {parent.folder}
                    </h3>
                    <small>
                      {readable
                        ? say("Optional. Pick up to four excerpts to replace automatic search this turn.", "可选。手动指定最多 4 段资料，本轮将优先使用所选内容并暂停自动检索。")
                        : say("Choose the original folder for five minutes of read-only access.", "选择原文件夹可临时只读访问 5 分钟。")}
                    </small>
                    {!grant ? (
                      <button className="secondary" disabled={pending} onClick={() => lookup()}>
                        <FolderOpen size={16} />
                        {readable ? say("Browse files", "浏览文件") : say("Choose once", "临时选择文件夹")}
                      </button>
                    ) : (
                      <>
                        <div className="source-search">
                          <input
                            maxLength={120}
                            value={query}
                            placeholder={say("Keyword or filename", "关键词或文件名")}
                            onChange={(e) => setQuery(e.target.value)}
                          />
                          <button
                            className="subtle"
                            disabled={pending}
                            onClick={() =>
                              lookup(
                                query.trim() ? { tool: "find", query: query.trim() } : { tool: "list" },
                              )
                            }
                          >
                            {say("Files", "文件名")}
                          </button>
                          <button
                            className="subtle"
                            disabled={pending || !query.trim()}
                            onClick={() => lookup({ tool: "search", query: query.trim() })}
                          >
                            <Search size={15} />
                            {say("Text", "正文")}
                          </button>
                          <button className="subtle" onClick={() => void reset()}>
                            {say("End preview", "结束预览")}
                          </button>
                        </div>
                        {active && question.trim() && (
                          <button
                            className="secondary"
                            disabled={pending}
                            onClick={() => lookup(undefined, true)}
                          >
                            {(question.trim() === searchPrompt
                              ? say("Send question to ", "发送问题给 ")
                              : say("Send the first 800 characters to ", "发送问题的前 800 字给 ")) +
                              active.model +
                              say(" to choose a local search", " 选择查找方式")}
                          </button>
                        )}
                        {results?.partial && (
                          <small>
                            {say(
                              "Partial results. Narrow your search.",
                              "已达到部分检索限制，请缩小范围。",
                            )}
                          </small>
                        )}
                        {!!results?.skipped && (
                          <small>
                            {say("Unsupported or excluded files · ", "不支持或已跳过的文件 · ") +
                              results.skipped}
                          </small>
                        )}
                        {!results?.items.length && (
                          <p>{say("No matching readable text.", "没有匹配的可读文本。")}</p>
                        )}
                        {results?.items.map((c) => (
                          <div key={c.token ?? c.version} className="source-result">
                            {!c.token ? (
                              <button
                                className="subtle"
                                disabled={pending}
                                onClick={() => lookup({ tool: "read", index: c.index })}
                              >
                                {c.path}
                              </button>
                            ) : (
                              <>
                                <label>
                                  <input
                                    type="checkbox"
                                    disabled={
                                      !active || pending || (clips.length >= 4 && !clips.includes(c))
                                    }
                                    checked={clips.includes(c)}
                                    onChange={() =>
                                      select({
                                        clips: clips.includes(c)
                                          ? clips.filter((t) => t !== c)
                                          : [...clips, c],
                                      })
                                    }
                                  />
                                  <span>
                                    {c.path} · L{c.first}–{c.last}
                                    <small>{c.excerpt}</small>
                                  </span>
                                </label>
                                <button
                                  className="subtle"
                                  disabled={pending}
                                  onClick={() =>
                                    lookup({ tool: "read", index: c.index, line: c.last + 1 })
                                  }
                                >
                                  {say("Next lines", "下一段")}
                                </button>
                              </>
                            )}
                          </div>
                        ))}
                        {results?.items.length === 30 && (
                          <button
                            className="subtle"
                            disabled={pending}
                            onClick={() =>
                              lookup({
                                tool: query ? "find" : "list",
                                query,
                                index: results.items.at(-1)!.index + 1,
                              })
                            }
                          >
                            {say("More files", "更多文件")}
                          </button>
                        )}
                        {clips.map((c) => (
                          <button
                            key={c.token}
                            disabled={pending}
                            className="subtle"
                            onClick={() => select({ clips: clips.filter((x) => x !== c) })}
                          >
                            {c.path} · L{c.first}–{c.last} ×
                          </button>
                        ))}
                        {active && clips.length > 0 && memoryEnabled && (
                          <details>
                            <summary>
                              {say("Turn selected excerpts into background", "用选段整理背景")}
                            </summary>
                            <button className="secondary" disabled={pending} onClick={suggest}>
                              {say("Send selected excerpts to ", "将选段发送给 ") +
                                active.model +
                                say(" for a draft", " 起草")}
                            </button>
                            {proposal !== undefined && (
                              <>
                                <Select
                                  ariaLabel={say("Target scope", "保存范围")}
                                  value={target}
                                  options={[
                                    { value: "project", label: say("This project", "仅当前项目") },
                                    {
                                      value: "station",
                                      label: say("Workspace · future projects", "工作站 · 仅影响未来项目"),
                                    },
                                  ]}
                                  onChange={(val) =>
                                    setTarget(val === "project" ? "project" : "station")
                                  }
                                />
                                <small>
                                  {say("Before · ", "原文 · ") +
                                    ((target === "project" ? project?.background : parent.background) ||
                                      "")}
                                </small>
                                <textarea
                                  rows={5}
                                  maxLength={500}
                                  value={proposal}
                                  onChange={(e) => setProposal(e.target.value)}
                                />
                                <button className="subtle" onClick={() => setProposal(undefined)}>
                                  {say("Discard", "放弃")}
                                </button>
                                <button
                                  className="primary"
                                  disabled={
                                    pending ||
                                    !safeExcerpt(proposal) ||
                                    editorDrafts.current.has(
                                      target === "project" ? scope.project_id : scope.station_id,
                                    )
                                  }
                                  onClick={save}
                                >
                                  {say("Replace background", "确认替换背景")}
                                </button>
                              </>
                            )}
                          </details>
                        )}
                      </>
                    )}
                  </>
                )}
              </>
            )}
            {error && <p role="alert">{error}</p>}
            <div className="row">
              <button
                className="subtle"
                disabled={pending}
                onClick={() => {
                  change(undefined);
                  setConfirm(undefined);
                  setProposal(undefined);
                }}
              >
                {say("Reset", "重置")}
              </button>
              <button className="primary" disabled={pending} onClick={() => setOpen(false)}>
                {pending ? say("Working…", "处理中…") : say("Done", "完成")}
              </button>
            </div>
          </dialog>,
          document.body,
        )}
    </>
  );
}

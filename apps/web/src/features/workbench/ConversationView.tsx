import { ChatContext } from "./ChatContext";
import { retrySource, type InsertDraft } from "../../core/preview/turnContext";
import type { WorkPin } from "../../core/ipc/work";
import { isWorkPin, pinFrom } from "../../core/preview/workflowChat";
import { ProjectCopy } from "./ProjectCopy";
import { Zap, AlertCircle, ArrowDown, ArrowRight, FolderOpen, Settings2, Trash2 } from "lucide-react";
import { DeleteChatDialog } from "../workspaces/DeleteDialogs";
import { retainedMessages } from "../../core/preview/desktop";
import { LocalProgress, ProjectResult } from "./ProjectResult";
import { Link, Navigate, useLocation, useNavigate, useParams } from "react-router-dom";
import { useLayoutEffect, useRef, useState } from "react";
import { useDesk } from "../../app/Workspace";
import { detail, paths } from "../../app/navigation/paths";
import { MemoryHint } from "../memory/MemoryHint";
import { RememberDetails } from "../memory/RememberDetails";
import { Reply } from "./Reply";
import { MessageComposer } from "./MessageComposer";
import { organization } from "../../core/preview/fileOrganization";
import { stageLabel } from "../../core/ipc/filingTypes";
import { studyStatus } from "../../core/preview/taskView";
import { StudyProgress } from "./run/TaskProgress";

export function ConversationView() {
  const { conversationId } = useParams();
  const { projects, chats, runs, reports, say, label, statuses, stopReply, contextEpoch } = useDesk();
  const chat = chats.find((c) => c.id === conversationId);
  const project = projects.find((p) => p.id === chat?.projectId);
  const displayedProject = useRef<{ chatId: string; projectId: string } | undefined>(undefined);
  useLayoutEffect(() => {
    if (chat && project) displayedProject.current = { chatId: chat.id, projectId: project.id };
  }, [chat, project]);
  const last = chat?.turns.at(-1);
  const insert = useRef<InsertDraft | null>(null);
  const feed = useRef<HTMLDivElement>(null);
  const followReply = useRef(true);
  const [showLatest, setShowLatest] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const lastConversation = useRef(conversationId);
  const lastTurns = useRef(chat?.turns.length ?? 0);
  useLayoutEffect(() => {
    const el = feed.current;
    if (!el) return;
    const switched = lastConversation.current !== conversationId;
    const appended = (chat?.turns.length ?? 0) > lastTurns.current;
    lastConversation.current = conversationId;
    lastTurns.current = chat?.turns.length ?? 0;
    if (switched || appended || followReply.current) {
      followReply.current = true;
      setShowLatest(false);
      el.scrollTop = el.scrollHeight;
    }
  }, [conversationId, chat?.turns.length, chat?.turns.at(-1)?.phase]);
  useLayoutEffect(() => {
    const el = feed.current;
    if (!el?.firstElementChild) return;
    // Keep the actions in view as the next suggestion appears, unless the reader scrolled up.
    const observer = new ResizeObserver(() => {
      if (followReply.current) el.scrollTop = el.scrollHeight;
      else if (el.scrollHeight <= el.clientHeight + 48) {
        followReply.current = true;
        setShowLatest(false);
      }
    });
    observer.observe(el);
    observer.observe(el.firstElementChild);
    return () => observer.disconnect();
  }, [conversationId]);
  const { search, state:entry, key:visit } = useLocation();
  const scope=[chat?.id,chat?.cleared,project?.id,project?.revision].join("/");
  const [reference,setReference]=useState<{scope:string;pin:WorkPin}>();
  useLayoutEffect(() => setReference(undefined), [scope]);
  const pick=(pin?:WorkPin)=>setReference(pin?{scope,pin}:undefined);
  const go = useNavigate();
  useLayoutEffect(() => {
    if (!entry?.openWork) return;
    if (project?.revision && entry.projectId === project.id && chat?.projectId === project.id &&
        entry.chatId === chat.id && isWorkPin(entry.openWork)) pick(entry.openWork);
    // Consume the navigation intent once so Back cannot attach it to a later message.
    void go({ search }, { replace: true, state: null });
  }, [visit, scope]);
  const message = Number(new URLSearchParams(search).get("message"));
  const retained = retainedMessages(chat, reports);
  useLayoutEffect(() => {
    if (!Number.isSafeInteger(message) || message <= 0) return;
    const el = feed.current?.querySelector('[data-message="' + message + '"]');
    if (!el) return;
    followReply.current = false;
    el.scrollIntoView({ block: "center" });
  }, [conversationId, message, retained.size]);
  if (chat?.projectId && !project)
    return (
      <p role="alert">
        {say("Project unavailable. Retry from Projects.", "项目暂不可用，请到项目列表重试。")}
      </p>
    );
  if (!chat) {
    const previous = displayedProject.current;
    if (previous && previous.chatId === conversationId) {
      const owner = projects.find(p => p.id === previous.projectId);
      const destination = owner ? detail("project", owner.id) : paths.workspaces;
      return <Navigate replace to={destination} />;
    }
    return <Navigate replace to={paths.history} state={{ missing: true }} />;
  }
  const sending = chat.turns.some((t) => t.phase === "sending");
  const removeLabel = say("Delete chat", "删除会话");
  const remove = (
    <button className="subtle danger-subtle" disabled={sending} aria-haspopup="dialog"
      title={removeLabel} aria-label={removeLabel} onClick={() => setDeleting(true)}>
      <Trash2 size={14} />{removeLabel}
    </button>
  );
  return (
    <div className="chat-layout">
    <div className="thread">
      {deleting && <DeleteChatDialog chat={chat} close={() => setDeleting(false)} />}
      <div
        className="scroll"
        ref={feed}
        onScroll={({ currentTarget: el }) => {
          followReply.current = el.scrollHeight - el.scrollTop - el.clientHeight <= 48;
          setShowLatest(!followReply.current);
        }}
      >
        <section className="content">
          {chat.workflow && !chat.turns.length && project && reference?.scope !== scope && (
            <button className="subtle workflow-origin" onClick={() => chat.workflow && pick(pinFrom(chat.workflow))}>
              <Zap size={14} /> {say("Attach workflow context", "引用工作流上下文")}
            </button>
          )}
          {chat.turns.map((turn, i) => {
            const ordinal = retained.get(turn) ?? 0;
            if (turn.artifactEvent || turn.localProgress) return (
              <article key={chat.id + "-" + i} className="turn" data-message={ordinal || undefined}>
                <div className="user-turn"><p className="bubble">{label(turn.user)}</p></div>
                {turn.localProgress && project?.revision ? <LocalProgress project={project} /> : <p>{label(turn.answer)}</p>}
              </article>
            );
            const run = runs.find((r) => r.id === turn.runId);
            const report = reports.find((r) => r.id === turn.runId);
            return (
              <article key={turn.messageId ?? turn.runId ?? i} className="turn"
                data-message={ordinal || undefined} data-source={!!ordinal && ordinal === message}>
                <div className="user-turn">
                  {turn.workSource && project && <button className="subtle" onClick={() => turn.workSource && pick(pinFrom(turn.workSource))}>{say("Reuse workflow context","再次引用工作流上下文")}</button>}
                  {project && !turn.runId && (
                    <RememberDetails
                      project={project}
                      message={label(turn.user)}
                      useOnce={(value) => insert.current?.(value)}
                    />
                  )}
                  <p className="bubble">{label(turn.user)}</p>
                </div>
                <Reply
                  turn={turn}
                  source={
                    run?.file
                      ? say("Local task", "本机任务")
                      : (turn.model ??
                        (turn.research === "report"
                          ? say("Offline research", "离线研究")
                          : run
                            ? label(organization) + say(" · Demo", " · 演示")
                            : say("Demo", "演示")))
                  }
                />
                {turn.manualTools && last===turn && (
                  <small>{say("This model used plain chat. Use /progress to check local records.", "当前模型仅进行了普通对话。输入 /进展 可查看本机记录。")}</small>
                )}
                {turn.panel && project?.revision && turn.timing?.epoch === contextEpoch && (
                  <ProjectResult key={[project.id,project.revision].join("/")} project={project}
                    instruction={label(turn.user)} chatId={chat.id} panel={turn.panel} latest={last===turn} />
                )}
                {turn.phase === "sending" && (
                  <button className="subtle" onClick={() => stopReply(chat.id)}>
                    {say("Stop", "停止生成")}
                  </button>
                )}
                {turn.phase === "failed" && (
                  <>
                    <button className="subtle" onClick={() => insert.current?.(label(turn.user), retrySource(turn))}>
                      {say("Edit and retry", "编辑后重试")}
                    </button>
                    <Link to={paths.models} className="subtle">
                      {say("Model settings", "模型设置")}
                    </Link>
                  </>
                )}
                {turn.timing?.truncated && (
                  <div className="truncation-notice" role="status">
                    <div className="truncation-notice-head">
                      <AlertCircle size={15} aria-hidden="true" />
                      <strong>
                        {turn.timing.max_tokens === "unlimited"
                          ? say("Reply incomplete", "回复未完整生成")
                          : turn.timing.truncated_in_thought
                          ? say(
                              `Output limit reached during thinking (${(turn.timing.max_tokens ?? 1024).toLocaleString()} tokens)`,
                              `思考阶段已耗尽输出上限（${(turn.timing.max_tokens ?? 1024).toLocaleString()} tokens）`,
                            )
                          : say(
                              `Reply paused at output limit (${(turn.timing.max_tokens ?? 1024).toLocaleString()} tokens)`,
                              `已达到单轮输出上限（${(turn.timing.max_tokens ?? 1024).toLocaleString()} tokens），内容尚未完整`,
                            )}
                      </strong>
                    </div>
                    <p>
                      {turn.timing.max_tokens === "unlimited"
                        ? say("Try a shorter reply or lower the thinking effort.", "可以要求分段回答，或调低思考档位后重试。")
                        : turn.timing.truncated_in_thought
                        ? say(
                            "The model used the entire output token limit on internal reasoning before writing the reply. Choose Unlimited or lower thinking effort, then retry.",
                            "模型在内部思考阶段就用完了当前的输出 Token 上限，正文尚未生成。建议将单次输出设为「无限制」，或调低思考程度后重试。",
                          )
                        : say(
                            "Internal reasoning on thinking models also counts toward this limit. You can continue generating from where it stopped, or raise the output token limit in Model settings.",
                            "思考模型的内部推理也会占用该上限。你可以紧接着继续生成，或在模型设置中调高单轮 Token 上限或选择「无限制」。",
                          )}
                    </p>
                    <div className="truncation-notice-actions">
                      <button
                        type="button"
                        className="secondary"
                        onClick={() => {
                          const originalQuestion = label(turn.user);
                          if (turn.timing?.truncated_in_thought) {
                            insert.current?.(originalQuestion, retrySource(turn));
                            return;
                          }
                          const tail = Array.from(label(turn.answer)).slice(-1200).join("");
                          insert.current?.(
                            say(
                              "Original question:\n" +
                                originalQuestion +
                                "\n\nContinue directly after the truncated excerpt below without repeating what was already written. Re-check any references if needed:\n\n" +
                                tail,
                              "原问题：\n" +
                                originalQuestion +
                                "\n\n请紧接下方被截断的内容继续往下写，不要重复已输出部分，如需引用资料请重新核对：\n\n" +
                                tail,
                            ),
                          );
                        }}
                      >
                        {turn.timing.truncated_in_thought
                          ? say("Retry question", "重试此问题")
                          : say("Continue reply", "接着继续生成")}
                      </button>
                      <Link to={paths.models} className="subtle">
                        <Settings2 size={14} aria-hidden="true" />
                        {say("Adjust token limit", "调整 Token 上限")}
                      </Link>
                    </div>
                  </div>
                )}
                {!!turn.timing?.omitted && (
                  <small>
                    {say("Earlier turns omitted for space · ", "因上下文预算省略较早轮次 · ") +
                      turn.timing.omitted}
                  </small>
                )}
                {turn.timing?.auto_partial != null && (
                  <details className="source-line">
                    <summary>
                      {say("Folder excerpts", "目录引用")} · {turn.timing.auto_sources?.length ?? 0}
                      {turn.timing.auto_partial && say(" · Limited coverage", " · 仅覆盖部分资料")}
                    </summary>
                    {turn.timing.auto_sources?.map(c => (
                      <small className="source-line" key={c.path + ":" + c.first}>
                        {c.path} · L{c.first}–{c.last}
                      </small>
                    ))}
                  </details>
                )}
                {turn.citations?.map((c) => (
                  <small key={c.version + c.first} className="source-line">
                    {c.path} · L{c.first}–{c.last} · {c.version.slice(0, 8)}
                  </small>
                ))}
                {project &&
                  turn === last &&
                  !turn.runId &&
                  (!turn.phase || turn.phase === "answered") && (
                    <MemoryHint
                      key={chat.id + ":" + i}
                      project={project}
                      chatId={chat.id}
                      user={turn.user}
                    />
                  )}
                {report && (
                  <section className="card study-card">
                    <Link className="row" to={detail("run", report.id)}>
                      <strong>{label(report.title)}</strong>
                      <span className="badge">
                        {report.source === "sample"
                          ? say("Sample", "合成示例")
                          : say("Pasted", "粘贴数据")}
                      </span>
                      <span aria-live="polite">
                        {label(studyStatus(report))} <ArrowRight size={15} />
                      </span>
                    </Link>
                    <StudyProgress report={report} />
                  </section>
                )}
                {run && (
                  <Link className="record card" to={detail("run", run.id)}>
                    <FolderOpen />
                    <strong>{label(run.title)}</strong>
                    <span className="badge">
                      {run.file ? label(stageLabel(run.file)) : statuses[run.status]}
                    </span>
                    <ArrowRight size={16} />
                  </Link>
                )}
              </article>
            );
          })}
        </section>
      </div>
      <div className="compose-bottom">
        {showLatest && (
          <button
            className="icon jump-latest"
            title={say("Jump to latest", "回到最新消息")}
            aria-label={say("Jump to latest", "回到最新消息")}
            onClick={() => {
              if (feed.current) feed.current.scrollTop = feed.current.scrollHeight;
            }}
          >
            <ArrowDown size={16} />
          </button>
        )}
        <MessageComposer workSelection={reference?.scope===scope?{pin:reference.pin,pick}:undefined} insertRef={insert} key={chat.id + ":" + (chat.cleared ?? 0)} chatId={chat.id} project={project} />
      </div>
    </div>
    <ChatContext project={project} chat={chat} pick={pick} actions={<>
      {!project && !!projects.length && <ProjectCopy key={chat.id} chat={chat} />}
      {remove}
    </>} />
    </div>
  );
}

import { retrySource, type InsertDraft } from "../../core/preview/turnContext";
import { ProjectCopy } from "./ProjectCopy";
import { ArrowDown, ArrowRight, FolderOpen } from "lucide-react";
import { Link, Navigate, useParams } from "react-router-dom";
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
import { goals, recommendGoal, researchPresetsEnabled } from "../../core/preview/research";
import { StudyProgress } from "./run/TaskProgress";
import { StudyButton } from "../research/StudyButton";

export function ConversationView() {
  const { conversationId } = useParams();
  const { projects, chats, runs, reports, say, label, statuses, stopReply } = useDesk();
  const chat = chats.find((c) => c.id === conversationId);
  const project = projects.find((p) => p.id === chat?.projectId);
  const last = chat?.turns.at(-1);
  const suggested = last?.research === "suggested" ? recommendGoal(last.user[0]) : undefined;
  const insert = useRef<InsertDraft | null>(null);
  const feed = useRef<HTMLDivElement>(null);
  const followReply = useRef(true);
  const [showLatest, setShowLatest] = useState(false);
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
  if (chat?.projectId && !project)
    return (
      <p role="alert">
        {say("Project unavailable. Retry from Workspaces.", "项目暂不可用，请到工作站重试。")}
      </p>
    );
  if (!chat) return <Navigate replace to={paths.history} state={{ missing: true }} />;
  return (
    <div className="thread">
      {!project && !!projects.length && <ProjectCopy key={chat.id} chat={chat} />}
      {project && (
        <Link className="project-return" to={detail("project", project.id)}>
          <span>
            {say("Project", "项目")} · {project.name}
          </span>
          <ArrowRight size={14} />
        </Link>
      )}
      <div
        className="scroll"
        ref={feed}
        onScroll={({ currentTarget: el }) => {
          followReply.current = el.scrollHeight - el.scrollTop - el.clientHeight <= 48;
          setShowLatest(!followReply.current);
        }}
      >
        <section className="content">
          {chat.turns.map((turn, i) => {
            const run = runs.find((r) => r.id === turn.runId);
            const report = reports.find((r) => r.id === turn.runId);
            return (
              <article key={turn.messageId ?? turn.runId ?? i} className="turn">
                <div className="user-turn">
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
                        (turn.research
                          ? say("Offline research", "离线研究")
                          : run
                            ? label(organization) + say(" · Demo", " · 演示")
                            : say("Demo", "演示")))
                  }
                />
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
                  <button
                    className="subtle"
                    onClick={() => {
                      const tail = Array.from(label(turn.answer)).slice(-1200).join("");
                      insert.current?.(
                        say(
                          "Continue after this excerpt. Check any required references again.",
                          "请接着这段回答继续，如需引用资料请重新核对。",
                        ) +
                          "\n\n" +
                          tail,
                      );
                    }}
                  >
                    {say("Reply cut short · Review continuation draft", "回复已截断 · 预览续写草稿")}
                  </button>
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
                      {say("Workspace excerpts", "工作站引用")} · {turn.timing.auto_sources?.length ?? 0}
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
          {researchPresetsEnabled && last?.research === "suggested" && (
            <div className="recommendation">
              <StudyButton
                key={chat.id + ":" + chat.turns.length}
                chatId={chat.id}
                presetGoal={suggested}
                projectId={chat.projectId}
              >
                {suggested && (
                  <>
                    {label(goals[suggested])} <ArrowRight size={15} />
                  </>
                )}
              </StudyButton>
            </div>
          )}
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
        <MessageComposer insertRef={insert} key={chat.id} chatId={chat.id} project={project} />
      </div>
    </div>
  );
}

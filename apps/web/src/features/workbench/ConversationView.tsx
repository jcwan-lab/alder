import { ArrowRight, FolderOpen } from "lucide-react";
import { Link, Navigate, useParams } from "react-router-dom";
import { useLayoutEffect, useRef } from "react";
import { useDesk } from "../../app/Workspace";
import { detail, paths } from "../../app/navigation/paths";
import { MessageComposer } from "./MessageComposer";
import { organization } from "../../core/preview/fileOrganization";
import { stageLabel } from "../../core/ipc/filingTypes";
import { studyStatus } from "../../core/preview/taskView";
import { goals, recommendGoal } from "../../core/preview/research";
import { StudyProgress } from "./run/TaskProgress";
import { StudyButton } from "../research/StudyButton";

export function ConversationView() {
  const { conversationId } = useParams();
  const { projects, chats, runs, reports, say, label, statuses } = useDesk();
  const chat = chats.find((c) => c.id === conversationId);
  const project = projects.find((p) => p.id === chat?.projectId);
  const last = chat?.turns.at(-1);
  const suggested = last?.research === "suggested" ? recommendGoal(last.user[0]) : undefined;
  const feed = useRef<HTMLDivElement>(null);
  const lastConversation = useRef(conversationId);
  const lastTurns = useRef(chat?.turns.length ?? 0);
  useLayoutEffect(() => {
    const el = feed.current;
    if (!el) return;
    const switched = lastConversation.current !== conversationId;
    const appended = (chat?.turns.length ?? 0) > lastTurns.current;
    lastConversation.current = conversationId;
    lastTurns.current = chat?.turns.length ?? 0;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight <= 120;
    if (switched || appended || nearBottom) el.scrollTop = el.scrollHeight;
  }, [conversationId, chat?.turns.length, chat?.turns.at(-1)?.phase]);
  if (!chat) return <Navigate replace to={paths.history} state={{ missing: true }} />;
  return (
    <div className="thread">
      {project && (
        <Link className="project-return" to={detail("project", project.id)}>
          <span>
            {say("Project", "项目")} · {project.name}
          </span>
          <ArrowRight size={14} />
        </Link>
      )}
      <div className="scroll" ref={feed}>
        <section className="content">
          {chat.turns.map((turn, i) => {
            const run = runs.find((r) => r.id === turn.runId);
            const report = reports.find((r) => r.id === turn.runId);
            return (
              <article key={turn.messageId ?? turn.runId ?? i} className="turn">
                <p className="bubble">{label(turn.user)}</p>
                <div className="reply">
                  <img src="/alder.svg" width="27" height="27" alt="ALDER" />
                  <div>
                    <strong>ALDER</strong>
                    <small className="tag">
                      {run?.file
                        ? say("Local task", "本机任务")
                        : (turn.model ??
                          (turn.research
                            ? say("Offline research", "离线研究")
                            : run
                              ? label(organization) + say(" · Demo", " · 演示")
                              : say("Demo", "演示")))}
                    </small>
                    <p aria-live="polite">{label(turn.answer)}</p>
                    {turn.phase === "failed" && (
                      <Link to={paths.models} className="subtle">
                        {say("Model settings", "模型设置")}
                      </Link>
                    )}
                  </div>
                </div>
                {report && (
                  <section className="card study-card">
                    <Link className="row" to={detail("run", report.id)}>
                      <strong>{label(report.title)}</strong>
                      <span className="badge">
                        {report.source === "sample" ? say("Sample", "合成示例") : say("Pasted", "粘贴数据")}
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
          {last?.research === "suggested" && (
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
        <MessageComposer key={chat.id} chatId={chat.id} project={project} />
      </div>
    </div>
  );
}

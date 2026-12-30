import { bucket, timestamp, workflowDate, workflowTitle, type WorkflowRow } from "./workflowModel";
import { feishuTask } from "../../core/preview/feishuTask";
import { Link, useNavigate } from "react-router-dom";
import { detail, paths } from "../../app/navigation/paths";
import { personalSources, type Source } from "../../core/ipc/feishuPersonal";
import { ArrowUpRight, Check, ChevronRight, CircleCheck, CircleDashed, Copy, LoaderCircle } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { WorkDetailView } from "../workbench/WorkPanel";
import { useDesk } from "../../app/Workspace";
import { copySelection } from "../../core/clipboard";
import { chatError } from "../../core/chatError";
import { binding } from "../../core/ipc/desk";
import { pinOf, work, type WorkPhase, type WorkSummary } from "../../core/ipc/work";
import type { Project } from "../../core/preview/research";

const phases: Record<WorkPhase, [string, string]> = {
  queued: ["Queued", "排队中"],
  blocked: ["Blocked", "等待依赖"],
  running: ["In progress", "处理中"],
  waiting: ["Needs input", "待确认"],
  paused: ["Paused", "已暂停"],
  failed: ["Failed", "处理失败"],
  cancelled: ["Cancelled", "已取消"],
  completed: ["Completed", "已完成"],
};

// WebKit requires clipboard.write to start within the click, before IPC resolves.
async function writeContext(text: Promise<string>) {
  if (navigator.clipboard?.write && typeof ClipboardItem !== "undefined") {
    const blob = text.then(value => new Blob([value], { type: "text/plain" }));
    try {
      await navigator.clipboard.write([new ClipboardItem({ "text/plain": blob })]);
      return;
    } catch {
      await blob;
    }
  }
  const value = await text;
  try {
    await navigator.clipboard.writeText(value);
  } catch {
    if (!copySelection(value)) throw Error("clipboard_unavailable");
  }
}

type Feedback = { run: string; state: "copying" | "copied" | "unavailable" | "denied"; issue?: string };

export function WorkflowList({ rows, all, initial, reload }: {
  rows: WorkflowRow[];
  all: WorkflowRow[];
  initial?: string;
  reload: () => void;
}) {
  const { say, locale, local } = useDesk();
  const { modes } = local;
  const go = useNavigate();
  const [sources, setSources] = useState<Source[]>([]);
  const hasSource = rows.some(row => row.item.source);
  useEffect(() => {
    if (!hasSource || modes.restoring) return;
    let active = true;
    void personalSources({ op: "progress" }).then(data => {
      if (active) setSources(data.sources);
    }).catch(() => { if (active) setSources([]); });
    return () => { active = false; };
  }, [hasSource, modes.restoring]);
  const [expanded, expand] = useState(initial);
  const selected = rows.find(r => r.item.work_session_id === expanded);
  const owner = selected?.project.mainConversationId;
  useLayoutEffect(() => {
    if (owner) local.choices.setScope(owner);
  }, [local.choices.setScope, owner]);
  const first = useRef<HTMLLIElement>(null);
  useEffect(() => {
    first.current?.scrollIntoView({ block: "start" });
  }, [initial]);
  const [feedback, setFeedback] = useState<Feedback>();
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    if (!feedback || feedback.state === "copying") return;
    const timer = window.setTimeout(() => setFeedback(undefined), 3200);
    return () => window.clearTimeout(timer);
  }, [feedback]);
  const busy = feedback?.state === "copying";

  async function copy(project: Project, row: WorkSummary) {
    const scope = binding(project);
    if (!scope || busy || row.phase === "cancelled") return;
    const run = row.run_id;
    setFeedback({ run, state: "copying" });
    let prepared = false;
    const text = work({
      op: "copy_context", project: scope, pin: pinOf(row), version: row.version, language: locale,
    }).then(page => {
      if (!mounted.current || !page.handoff) throw Error("unavailable");
      prepared = true;
      return page.handoff.text;
    });
    try {
      await writeContext(text);
      if (mounted.current) setFeedback({ run, state: "copied" });
    } catch (error) {
      if (!mounted.current) return;
      setFeedback({ run, state: prepared ? "denied" : "unavailable", issue: say(...chatError(error)) });
      if (!prepared) reload();
    }
  }
  return (
    <>
      <ul className="workflow-list" aria-label={say("Workflows", "工作流")}>
        {rows.map(({project, item: row}) => {
          const title = workflowTitle(row, say);
          const locator = row.source;
          const chat = locator && sources.find(s => s.key === locator.chat);
          const source = row.origin === "feishu"
            ? (chat ? say("Feishu", "飞书") + " · " + chat.label.split(" · ")[0] : say(...feishuTask(row.goal).title))
            : row.brief || say("Project task", "项目任务");
          const sourceLabel = project.name + " · " + source;
          const date = workflowDate(timestamp(row));
          const original = say("Source message", "查看原消息");
          const status = feedback?.run === row.run_id ? feedback.state : undefined;
          const copyLabel = say("Copy context", "复制上下文");
          const id = row.work_session_id;
          const open = expanded === id;
          const Icon = row.phase === "completed" ? CircleCheck : bucket(row.phase) === "active" ? LoaderCircle : CircleDashed;
          return (
            <li className="workflow-row" key={project.id+":"+id} ref={id === initial ? first : undefined}>
              <div className="workflow-line">
                <button type="button" className="workflow-item" aria-expanded={open} title={title}
                  aria-controls={open ? "work-" + id : undefined} onClick={() => expand(open ? undefined : id)}>
                  <ChevronRight className="workflow-chevron" size={15} aria-hidden />
                  <span className="workflow-brief">
                    <strong>{title}</strong>
                    {!locator && <small title={sourceLabel}>{sourceLabel}</small>}
                  </span>
                </button>
                {locator && <Link className="workflow-original" to={paths.messages} state={{ locator }}
                  title={original + " · " + sourceLabel} aria-label={original + " · " + sourceLabel}>
                  <span>{sourceLabel}</span><ArrowUpRight size={12}/>
                </Link>}
                <span className="workflow-phase" data-phase={row.phase}>
                  <Icon size={14} aria-hidden/>{say(...phases[row.phase])}
                </span>
                {date && <time dateTime={date}>{date}</time>}
                <button className="icon workflow-copy" type="button"
                  title={row.phase === "cancelled" ? say("Cancelled workflows are read-only", "已取消的工作流仅供查看") : copyLabel}
                  aria-label={copyLabel + " · " + title}
                  disabled={busy || row.phase === "cancelled"} onClick={() => void copy(project, row)}>
                  {status === "copying" ? <LoaderCircle size={15} className="sending" />
                    : status === "copied" ? <Check size={15} /> : <Copy size={15} />}
                </button>
              </div>
              {open && (
                <section id={"work-" + id} className="work-panel" aria-label={title}>
                  <WorkDetailView key={row.run_id} project={project} item={row}
                    sessions={all.filter(r => r.project.id === project.id).map(r => r.item)}
                    choose={(pin, conversation) => void go(detail("conversation", conversation), {
                      state: { projectId: project.id, chatId: conversation, openWork: pin },
                    })} />
                </section>
              )}
            </li>
          );
        })}
      </ul>
      <div className="workflow-feedback" role="status">
        {feedback?.state === "copied" && say("Context copied. Review before sharing.", "上下文已复制，粘贴后请核对再发送。")}
        {feedback?.state === "denied" && say("Could not write to the clipboard.", "无法写入剪贴板，请检查权限。")}
        {feedback?.state === "unavailable" && feedback.issue}
      </div>
    </>
  );
}

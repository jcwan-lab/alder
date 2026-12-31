import { feishuTask } from "../../core/preview/feishuTask";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Select } from "../../components/Select";
import { useDesk } from "../../app/Workspace";
import { AnswerText } from "./AnswerText";
import { paths } from "../../app/navigation/paths";
import type { TaskProposal } from "../../core/ipc/coordinator";
import { binding } from "../../core/ipc/desk";
import { key } from "../../core/ipc/tasks";
import {
  work,
  type Target,
  type WorkDetail,
  type DiscussionPoint,
  type DraftUpdate,
  type WorkPin,
  pinOf,
  type WorkItem,
  type WorkPage,
  type WorkPhase,
  type WorkSummary,
} from "../../core/ipc/work";
import type { Project } from "../../core/preview/research";
import "./work.css";

const cancellable: WorkPhase[] = ["running", "waiting", "blocked", "queued", "paused"];

function useTarget(project: Project, chatId?: string) {
  const { local, maxTokens, saveChat } = useDesk();
  const scope = chatId ?? project.mainConversationId;
  const active = local.active;
  if (!active || !scope || !saveChat || local.choices.blocked(scope, active.model)) return;
  const selection = local.choices.current(scope, active.model);
  if (!selection || !selection.revision || selection.fast) return;
  const defaults = local.choices.inherited(scope);
  const target: Target = {
    session: active.session,
    selection,
    max_tokens: defaults?.max_tokens ?? maxTokens,
    chat_revision: defaults ? local.modes.state?.chat_revision : undefined,
  };
  return { target, endpoint: active.endpoint };
}

function Recipient({ project, chatId }: { project: Project; chatId?: string }) {
  const recipient = useTarget(project, chatId);
  const { say } = useDesk();
  if (!recipient)
    return (
      <Link to={paths.models}>
        {say(
          "Enable local saving, refresh the model list and select a standard chat model.",
          "请开启本机保存，刷新模型列表并选择未加速的会话模型。",
        )}
      </Link>
    );
  return (
    <small>
      {recipient.target.selection.model} · {recipient.endpoint} ·{" "}
      {recipient.target.max_tokens === "unlimited"
        ? say("Unlimited output", "输出无限制")
        : Math.min(recipient.target.max_tokens, 4096) + " tokens"}
      <br />
      {say(
        "One call per run. Saves locally and sends the instruction, goal, decisions and referenced drafts to this model. No file access.",
        "每次运行最多调用一次。本机保存并向此模型发送原始指令、目标、补充决定及引用的草稿。不读取文件。",
      )}
    </small>
  );
}

function SubmitPlan({
  project,
  chatId,
  items,
  instruction,
  proposal,
  enabled,
}: {
  project: Project;
  chatId: string;
  items: WorkItem[];
  instruction: string;
  proposal: TaskProposal;
  enabled: boolean;
}) {
  const { say } = useDesk();
  const recipient = useTarget(project, chatId);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState(false);
  async function submit() {
    const ref = binding(project);
    if (!ref || !recipient || !enabled || busy || sent) return;
    setBusy(true);
    setError(false);
    try {
      await work({
        op: "submit",
        project: ref,
        request_id: proposal.proposal_id,
        instruction,
        plan: { items },
        target: recipient.target,
        from_proposal: true,
        confirmed: true,
      });
      setSent(true);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  if (sent) return <p role="status">{say("Dispatched", "已派发")}</p>;
  if (!enabled) return null;
  return (
    <>
      <Recipient project={project} chatId={chatId} />
      {error && (
        <p role="alert">
          {say(
            "Check project, model and distinct goals. Expired proposals need a new review.",
            "请核对项目、模型和目标是否重复。过期提案需重新确认。",
          )}
        </p>
      )}
      <button
        className="primary"
        disabled={
          !recipient ||
          busy ||
          !instruction.trim() ||
          instruction.length > 4000 ||
          items.some((i) => !i.goal.trim() || !i.acceptance.trim())
        }
        onClick={() => void submit()}
      >
        {say("Confirm dispatch", "确认派发")} · {items.length}
      </button>
    </>
  );
}

export function WorkProposal({
  project,
  chatId,
  proposal,
  instruction,
  enabled,
}: {
  project: Project;
  chatId: string;
  proposal: TaskProposal;
  instruction: string;
  enabled: boolean;
}) {
  const { say } = useDesk();
  const items = proposal.intent.plan?.items ?? [];
  return (
    <section className="work-proposal">
      <strong>{say("Review work plan", "核对任务计划")}</strong>
      {items.map((i, n) => (
        <div key={n}>
          <b>
            {n + 1}. {i.goal}
          </b>{" "}
          {i.depends_on.length > 0 && (
            <small>
              {say("After", "依赖")} {i.depends_on.join(", ")}
            </small>
          )}
          <p>
            {i.constraints} {i.acceptance}
          </p>
          {i.question && <p>{i.question}</p>}
        </div>
      ))}
      <SubmitPlan {...{ project, chatId, items, instruction, proposal, enabled }} />
    </section>
  );
}

const discussionLabels: Record<DiscussionPoint["kind"], [string, string]> = {
  goal: ["Goal", "目标"], fact: ["Reported", "已知线索"], constraint: ["Constraint", "约束"],
  option: ["Option", "备选方案"], hypothesis: ["Hypothesis", "待验证假设"],
  decision: ["Decision", "已确认决定"], question: ["Open question", "待核实"],
  conflict: ["Disputed", "存在分歧"], withdrawn: ["Withdrawn", "已撤回"],
};

const updateLabels: Record<DraftUpdate["state"], [string, string]> = {
  queued: ["Waiting to update draft", "草稿待更新"],
  updating: ["Updating draft…", "正在更新草稿…"],
  stale: ["Draft not updated. See the latest discussion.", "草稿尚未更新，请以最新讨论为准。"],
  synced: ["Draft updated", "草稿已更新"],
};

function Discussion({ points, update }: { points: DiscussionPoint[]; update?: DraftUpdate | null }) {
  const { say, locale } = useDesk();
  if (!points.length) return null;
  return <section className="work-discussion">
    <h2>{say("Discussion summary", "讨论摘要")}</h2>
    {update && <small role="status">
      {say(...updateLabels[update.state])}
      {update.updated_at_ms && " · " + say("Last update ", "上次更新 ") + new Date(update.updated_at_ms).toLocaleString(locale, {
        month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false,
      })}
    </small>}
    {points.map(({kind, source, text, from_self, available}, index) => {
      const time = new Date(source.created).toLocaleString(locale, {
        month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false,
      });
      const caption = (from_self ? say("Me · ", "我 · ") : "") + time;
      return <div className="discussion-line" key={source.event + index}>
        <strong data-kind={kind}>{say(...discussionLabels[kind])}</strong>
        <span>{update?.events.includes(source.event) && <small>{say("Changed · ", "变更 · ")}</small>}{text}</span>
        {available
          ? <Link to={paths.messages} state={{locator: source}} title={say("View source", "查看来源消息")}>{caption} ↗</Link>
          : <small>{caption} · {say("Not in inbox", "原文已不在收件箱")}</small>}
      </div>;
    })}
  </section>;
}

export function WorkDetailView({
  project,
  item,
  sessions,
  choose,
}: {
  choose: (pin: WorkPin, conversation: string) => void;
  project: Project;
  item: WorkSummary;
  sessions: WorkSummary[];
}) {
  const { say, chats, label, createWorkflowChat, saveChat } = useDesk();
  const discussions = chats.filter(c => c.projectId === project.id);
  const recipient = useTarget(project);
  const run = item.run_id;
  const [record, setRecord] = useState<WorkDetail>();
  const [update, setUpdate] = useState<DraftUpdate | null>();
  const [discussion, setDiscussion] = useState<DiscussionPoint[]>([]);
  const [decision, setDecision] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const request = useRef(key());
  useEffect(() => {
    let active = true;
    void work({
      op: "inspect",
      project: binding(project)!,
      work_session_id: item.work_session_id,
      run_id: run,
    }).then(
      (page) => {
        if (active) {
          setRecord(page.detail ?? undefined);
          setDiscussion(page.discussion ?? []);
          setUpdate(page.draft_update);
          setError(false);
        }
      },
      () => {
        if (active) {
          setDiscussion([]);
          setError(true);
        }
      },
    );
    return () => {
      active = false;
    };
  }, [run, item, project]);
  async function change(cancel: boolean) {
    if (busy) return;
    const ref = {
      project: binding(project)!,
      work_session_id: item.work_session_id,
      run_id: item.run_id,
      version: item.version,
    };
    setBusy(true);
    setError(false);
    try {
      if (cancel) await work({ ...ref, op: "cancel" });
      else if (recipient) {
        await work({
          ...ref,
          op: "continue",
          target: recipient.target,
          decision,
          request_id: request.current,
        });
        setDecision("");
        request.current = key();
      }
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  const same = recipient?.target.selection.model === item.model;
  return (
    <div className="work-detail">
      {error && (
        <p role="alert">
          {say(
            "Action unavailable. Refresh and check the original connection.",
            "操作不可用，请刷新并核对原连接。",
          )}
        </p>
      )}
      {!record && !error && <small role="status">{say("Loading…", "加载中…")}</small>}
      {record && record.run_id === run && (
        <>
          {record.dependencies.length > 0 && (
            <small>
              {say("Depends on", "依赖任务")} ·{" "}
              {record.dependencies
                .map((id) => sessions.find((s) => s.work_session_id === id)?.goal ?? id)
                .join(" · ")}
            </small>
          )}
          {record.phase === "paused" && (
            <small>{say("Paused. No automatic retry.", "已暂停，不会自动重试。")}</small>
          )}
          {record.instruction && <p><strong>{say("Request", "任务要求")}</strong> · {record.instruction}</p>}
          {record.constraints && <p>{record.origin === "feishu" ? say("Due · ", "截止时间 · ") : say("Constraints · ", "约束 · ")}{record.constraints}</p>}
          {record.origin === "feishu" && item.phase === "cancelled" &&
            <small>{say("This workflow was cancelled.", "工作流已取消。")}</small>}
          <p>
            {record.origin === "feishu"
              ? say(...feishuTask(record.goal).purpose)
                : say("Acceptance", "验收条件") + " · " + record.acceptance}
          </p>
          {record.decision && (
            <p>
              {say("Decision", "补充决定")} · {record.decision}
            </p>
          )}
          {record.question && <strong>{record.question}</strong>}
          {item.phase !== "cancelled" && <Discussion points={discussion} update={update} />}
          {record.delivery?.draft && (
            <section className="work-draft">
              <h2>{say("Draft", "草稿")}</h2>
              <AnswerText text={record.delivery.draft} />
            </section>
          )}
          <details>
            <summary>{say("Sources and run details", "依据与运行记录")}</summary>
            {record.delivery?.evidence.map((e,i) => <p key={i}>“{e.quote}”</p>)}
            <small>{record.model} · {record.endpoint}</small>
            <small>{say("Run", "运行编号")} · {record.run_id}</small>
            {record.inputs.map(input => (
              <small key={input.run_id}>{say("Input", "依赖结果")} · {input.run_id}</small>
            ))}
          </details>
          <div className="work-row">
            {record.phase === "completed" && item.phase === "completed" && (
              <>
                <button className="primary" disabled={busy || !saveChat}
                  title={!saveChat ? say("Enable local saving to create a chat", "开启本机保存后可转为会话") : undefined}
                  onClick={() => {
                    const id = createWorkflowChat(project, record);
                    if (id) choose(pinOf(record), id);
                    else setError(true);
                  }}>
                  {say("New chat", "新建会话")}
                </button>
                {!!discussions.length && (
                  <Select
                    size="compact"
                    ariaLabel={say("Add to existing chat", "加入已有会话")}
                    placeholder={say("Add to existing chat", "加入已有会话")}
                    value=""
                    options={discussions.map(c => {
                      const name = label(c.title);
                      const duplicate = discussions.some(other => other.id !== c.id && label(other.title) === name);
                      return { value: c.id, label: duplicate ? name + " · " + c.id.slice(0, 6) : name };
                    })}
                    onChange={id => choose(pinOf(record), id)}
                  />
                )}
              </>
            )}
            {cancellable.includes(item.phase) && (
              <button className="subtle danger-subtle" disabled={busy} onClick={() => void change(true)}>
                {say("Cancel this item", "取消此任务")}
              </button>
            )}
          </div>
          {item.origin === "human" &&
            ["waiting", "paused", "failed"].includes(item.phase) && (
              <>
                <input
                  maxLength={500}
                  value={decision}
                  onChange={(e) => {
                    request.current = key();
                    setDecision(e.target.value);
                  }}
                  placeholder={say("Your answer or next instruction", "补充决定或续办要求")}
                />
                <Recipient project={project} />
                <button
                  className="secondary"
                  disabled={busy || !decision.trim() || !same}
                  onClick={() => void change(false)}
                >
                  {same
                    ? say("Continue work", "继续处理")
                    : say("Select the original model", "请切回原模型")}
                </button>
              </>
            )}
        </>
      )}
    </div>
  );
}

export function useWorkPage(project: Project, before: number) {
  const { local } = useDesk();
  const listening = local.modes.state?.projects.some(p => p.project_id === project.id);
  const [page, setPage] = useState<WorkPage>();
  const [tick, refresh] = useState(0);
  const [error, setError] = useState(false);
  useEffect(() => {
    function changed(e: Event) {
      if ((e as CustomEvent<string>).detail !== project.id) return;
      refresh((n) => n + 1);
    }
    window.addEventListener("alder-work", changed);
    return () => window.removeEventListener("alder-work", changed);
  }, [project.id]);
  useEffect(() => {
    let live = true;
    let timer: number | undefined;
    async function load() {
      try {
        const ref = binding(project);
        if (!ref) return;
        const data = await work({ op: "list", project: ref, before, exclude_synthetic: true });
        if (!live) return;
        setPage(data);
        window.dispatchEvent(new CustomEvent("alder-work-count", { detail: { id: project.id, waiting: data.waiting } }));
        setError(false);
        if (data.active) timer = window.setTimeout(load, 850);
        else if (listening && !before) timer = window.setTimeout(load, 5000);
      } catch {
        if (live) { setError(true); setPage(undefined); }
      }
    }
    void load();
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [project, before, tick, listening]);
  return { page, error, reload: () => refresh((n) => n + 1) };
}

import { AudioLines, Check, ChevronRight, Copy, LoaderCircle, Sparkles } from "lucide-react";
import { useEffect, useState } from "react";
import { AnswerText } from "./AnswerText";
import { useDesk } from "../../app/Workspace";
import { duration } from "../../core/chatTime";
import type { ThinkingStep, Turn } from "../../core/preview/workspace";
import { ModelDetails } from "./ModelPicker";

// Some desktop WebViews do not expose the asynchronous clipboard API.
function copySelection(text: string): boolean {
  const previous = document.activeElement;
  const field = document.createElement("textarea");
  field.value = text;
  field.readOnly = true;
  field.style.position = "fixed";
  field.style.opacity = "0";
  document.body.append(field);
  try {
    field.select();
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    field.remove();
    if (previous instanceof HTMLElement) previous.focus({ preventScroll: true });
  }
}

function CopyReply({ text }: { text: string }) {
  const { say } = useDesk();
  const [status, set] = useState<"idle" | "ok" | "failed">("idle");
  useEffect(() => {
    if (status === "idle") return;
    const timer = window.setTimeout(() => set("idle"), 2200);
    return () => clearTimeout(timer);
  }, [status]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      set("ok");
    } catch {
      set(copySelection(text) ? "ok" : "failed");
    }
  }
  const title = say("Copy reply", "复制回复");
  return (
    <>
      <button type="button" className="icon" title={title} aria-label={title} onClick={copy}>
        {status === "ok" ? <Check size={15} /> : <Copy size={15} />}
      </button>
      <span role="status">
        {status === "ok"
          ? say("Copied", "已复制")
          : status === "failed"
            ? say("Select the text to copy manually", "复制失败，请选中文字手动复制")
            : ""}
      </span>
    </>
  );
}

function Waiting({ start, labelText }: { start: number; labelText?: string }) {
  const { say, locale } = useDesk();
  const [now, update] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => update(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <div className="reply-meta">
      <LoaderCircle className="sending" size={14} />
      {labelText ?? say("Working", "正在回复")} · {duration(now - start, locale === "zh-CN")}
    </div>
  );
}

function ThinkingTimeline({
  steps,
  thinking,
  sending,
  hasAnswer,
  start,
}: {
  steps?: ThinkingStep[];
  thinking?: string;
  sending: boolean;
  hasAnswer: boolean;
  start: number;
}) {
  const { say, locale } = useDesk();
  const [now, update] = useState(Date.now);
  const [manualOpen, setManualOpen] = useState<boolean | undefined>(undefined);
  const activeStep = steps?.at(-1);
  const stillThinking = sending && !hasAnswer;

  useEffect(() => {
    if (!stillThinking) return;
    const timer = window.setInterval(() => update(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [stillThinking]);

  const timelineSteps: ThinkingStep[] = steps?.length
    ? steps
    : thinking
      ? [{ kind: "thinking", startedAt: start }]
      : [];
  if (!timelineSteps.length && !thinking) return null;

  const isOpen = manualOpen ?? stillThinking;
  const zh = locale === "zh-CN";
  const thoughtSteps = timelineSteps.filter((s) => s.kind !== "answering");
  const totalStart = thoughtSteps[0]?.startedAt ?? timelineSteps[0].startedAt;
  const totalEnd = thoughtSteps.at(-1)?.finishedAt ?? (stillThinking ? now : Date.now());
  const elapsed = duration(Math.max(0, totalEnd - totalStart), zh);

  const summaryTitle = stillThinking
    ? activeStep?.kind === "workspace_search"
      ? say("Searching workspace", "正在检索工作站资料") + " · " + elapsed
      : say("Thinking", "正在思考") + " · " + elapsed
    : say("Thinking process · ", "思考过程 · ") + elapsed;

  function stepLabel(kind: ThinkingStep["kind"]) {
    if (kind === "workspace_search") return say("Workspace lookup", "检索工作站资料");
    if (kind === "thinking") return say("Reasoning", "思考推理");
    return say("Drafting reply", "生成回复");
  }

  return (
    <div className="thinking-timeline" data-open={isOpen} data-active={stillThinking}>
      <button
        type="button"
        className="thinking-summary"
        aria-expanded={isOpen}
        onClick={() => setManualOpen((prev) => !(prev ?? stillThinking))}
      >
        {stillThinking ? (
          <LoaderCircle className="sending" size={14} aria-hidden="true" />
        ) : (
          <Sparkles size={14} aria-hidden="true" />
        )}
        <span>{summaryTitle}</span>
        <ChevronRight className="thinking-chevron" size={13} aria-hidden="true" />
      </button>
      {isOpen && (
        <ol className="thinking-steps">
          {timelineSteps.map((step, index) => {
            const isCurrent = sending && index === timelineSteps.length - 1 && !step.finishedAt;
            const stepEnd = step.finishedAt ?? (isCurrent ? now : step.startedAt);
            const stepTime =
              stepEnd - step.startedAt >= 200 ? duration(stepEnd - step.startedAt, zh) : "";
            return (
              <li key={step.kind + index} data-active={isCurrent}>
                <span className="thinking-dot" aria-hidden="true" />
                <div className="thinking-step-body">
                  <div className="thinking-step-head">
                    <strong>{stepLabel(step.kind)}</strong>
                    {stepTime && <small>{stepTime}</small>}
                  </div>
                  {step.kind === "thinking" && thinking && (
                    <div className="thinking-prose">{thinking}</div>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

export function Reply({ turn, source }: { turn: Turn; source: string }) {
  const { label, say, locale } = useDesk();
  const text = label(turn.answer);
  const start = turn.startedAt ?? Date.now();
  const hasTimeline = Boolean(turn.thinking || turn.steps?.some((s) => s.kind !== "answering"));

  if (turn.phase === "sending") {
    if (!text && !hasTimeline) return <Waiting start={start} />;
    return (
      <div className="reply">
        <div>
          {hasTimeline ? (
            <ThinkingTimeline
              steps={turn.steps}
              thinking={turn.thinking}
              sending
              hasAnswer={!!text}
              start={start}
            />
          ) : (
            <Waiting start={start} />
          )}
          {text && (
            <div aria-live="polite">
              <AnswerText text={text} />
            </div>
          )}
        </div>
      </div>
    );
  }
  const finished = turn.timing && new Date(turn.timing.completed_at_ms);
  const elapsed = turn.timing && duration(turn.timing.elapsed_ms, locale === "zh-CN");
  const meta = elapsed
    ? say("Worked for ", elapsed.startsWith("不到") ? "用时" : "用时 ") + elapsed
    : source;
  return (
    <div className="reply">
      <div>
        {turn.receipt ? (
          <ModelDetails receipt={turn.receipt} title={meta} />
        ) : (
          <div className="reply-meta">
            {elapsed && <AudioLines size={16} aria-hidden="true" />}
            {meta}
          </div>
        )}
        {hasTimeline && (
          <ThinkingTimeline
            steps={turn.steps}
            thinking={turn.thinking}
            sending={false}
            hasAnswer={!!text}
            start={start}
          />
        )}
        {!(turn.timing?.truncated_in_thought && text === "…") && (
          <div aria-live="polite">
            <AnswerText text={text} />
          </div>
        )}
        <div className="reply-tools">
          {turn.phase !== "failed" && <CopyReply text={text} />}
          {finished && (
            <time dateTime={finished.toISOString()} title={finished.toLocaleString(locale)}>
              {finished.toLocaleTimeString(locale, {
                hour: "2-digit",
                minute: "2-digit",
                hourCycle: "h23",
              })}
            </time>
          )}
          {elapsed && <span className="reply-source">{source}</span>}
        </div>
      </div>
    </div>
  );
}

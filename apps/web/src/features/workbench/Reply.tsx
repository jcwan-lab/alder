import { AudioLines, Check, Copy, LoaderCircle } from "lucide-react";
import { useEffect, useState } from "react";
import { AnswerText } from "./AnswerText";
import { useDesk } from "../../app/Workspace";
import { duration } from "../../core/chatTime";
import type { Turn } from "../../core/preview/workspace";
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

function Waiting({ start }: { start: number }) {
  const { say, locale } = useDesk();
  const [now, update] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => update(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <div className="reply-meta">
      <LoaderCircle className="sending" size={14} />
      {say("Working", "正在回复")} · {duration(now - start, locale === "zh-CN")}
    </div>
  );
}

export function Reply({ turn, source }: { turn: Turn; source: string }) {
  const { label, say, locale } = useDesk();
  const text = label(turn.answer);
  if (turn.phase === "sending") return <Waiting start={turn.startedAt ?? Date.now()} />;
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
        <div aria-live="polite">
          <AnswerText text={text} />
        </div>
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

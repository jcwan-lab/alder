import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Check, Sparkles, X } from "lucide-react";
import { useDesk } from "../../app/Workspace";
import { paths } from "../../app/navigation/paths";
import { key } from "../../core/ipc/tasks";
import {
  fieldNames,
  withPadding,
  type EditorField,
  passageOf,
  revisionPatch,
  rewriteRequest,
  type Target,
  type Revision,
} from "../../core/preview/projectEditor";

export function DocumentRefinement({
  target,
  onAccept,
  close,
  composing,
  removeQuote,
}: {
  target: Target;
  composing: boolean;
  onAccept: (patch: Partial<Record<EditorField, string>>) => void;
  close: () => void;
  removeQuote: () => void;
}) {
  const { say, label, local } = useDesk();
  const [instruction, setInstruction] = useState("");
  const [live, setLive] = useState(false);
  const [pending, setPending] = useState(false);
  const [suggestion, setSuggestion] = useState<Revision>();
  const [problem, setProblem] = useState("");
  const { file, quote } = target;
  const before = file.body;
  const passage = passageOf(target);
  const line = (offset: number) => before.slice(0, offset).split("\n").length;
  const liveBaseline = useRef(before);
  const sequence = useRef(0);
  const panel = useRef<HTMLDivElement>(null);
  const request = rewriteRequest(target, instruction, say);
  function ask() {
    if (!request || local.busy) return;
    const id = ++sequence.current;
    setProblem("");
    setSuggestion(undefined);
    const sent = local.ask(
      key(),
      request,
      (answer, failed) => {
        if (sequence.current !== id) return;
        setPending(false);
        if (failed) return setProblem(label(answer));
        const response = label(answer).replace(/\r\n/g, "\n").trim();
        const revision = { ...target, replacement: quote ? withPadding(passage, response) : response };
        const next = revisionPatch(revision, file);
        if (next === undefined)
          return setProblem(
            say(
              "Keep the Markdown structure and shorten the text, or quote a smaller passage.",
              "建议改变了文档结构或超出字数，请保留原格式并精简，或缩小引用范围。",
            ),
          );
        if (!Object.keys(next).length) return setProblem(say("No changes suggested.", "当前表述无需调整。"));
        setSuggestion(revision);
        requestAnimationFrame(() => panel.current?.scrollIntoView({ block: "nearest" }));
      },
      { one_shot: true },
    );
    if (sent) {
      liveBaseline.current = before;
      setPending(true);
    }
  }

  useEffect(() => {
    panel.current?.scrollIntoView({ block: "nearest" });
  }, [quote?.start, quote?.end]);

  // Invalidate pending results even if text changes back to its earlier value.
  useEffect(() => {
    setProblem("");
    setSuggestion(undefined);
    setPending(false);
    return () => {
      sequence.current++;
    };
  }, [file.path, before, quote?.start, quote?.end, instruction, live]);
  useEffect(() => {
    if (composing || !live || quote || !request || local.busy || liveBaseline.current === before) return;
    const timer = window.setTimeout(ask, 1000);
    return () => window.clearTimeout(timer);
  }, [composing, live, quote, request, local.busy, before]);

  const next = suggestion && revisionPatch(suggestion, file);
  return (
    <div className="editor-refine" ref={panel}>
      <div className="editor-caption">
        <strong>
          <Sparkles size={14} />
          {quote ? say("Quote", "引用") : say("Whole document", "全文")} · {file.path}
          {quote && (
            <span>
              L{line(quote.start)}
              {line(quote.end - 1) !== line(quote.start) && "–" + line(quote.end - 1)}
            </span>
          )}
        </strong>
        <button className="icon" onClick={close} aria-label={say("Close suggestions", "关闭润色")}>
          <X size={15} />
        </button>
      </div>
      {quote && (
        <div className="editor-quote">
          <blockquote>{passage}</blockquote>
          <button className="subtle" onClick={removeQuote}>
            {say("Remove quote", "移除引用")}
          </button>
        </div>
      )}
      {!request && (
        <small role="alert">
          {say("Select editable text, or shorten your selection.", "请选择可编辑的正文，或缩短引用内容。")}
        </small>
      )}
      {!local.active ? (
        <small>
          {say("Manual editing is available. To get suggestions, ", "可以继续手动编辑。要获取建议，请先")}
          <Link to={paths.models}>{say("connect a local model", "连接本机模型")}</Link>
        </small>
      ) : (
        <>
          <input
            type="text"
            aria-label={say("Editing instructions", "润色要求")}
            maxLength={240}
            value={instruction}
            onChange={(e) => setInstruction(e.target.value)}
            placeholder={say(
              "Optional · e.g. Make it specific and concise",
              "可选，例如「更具体，保留我的语气」",
            )}
          />
          <div className="editor-refine-actions">
            {quote ? (
              <small>{say("Selection only", "仅润色选区")}</small>
            ) : (
              <label>
                <input
                  type="checkbox"
                  checked={live}
                  onChange={(e) => {
                    liveBaseline.current = before;
                    setLive(e.target.checked);
                  }}
                />
                {say("Suggest as I type", "边写边润色")}
              </label>
            )}
            <button
              className="primary"
              disabled={composing || !request || !!local.busy || pending}
              onClick={ask}
            >
              {pending
                ? say("Refining…", "润色中…")
                : suggestion
                  ? say("Try again", "再润色一次")
                  : say("Get suggestion", "生成建议")}
            </button>
          </div>
          <small>
            {quote
              ? say("Send the file name, quote and instructions to ", "仅将文件名、引用和要求发给 ")
              : live
                ? say(
                    "After a one-second pause, send the full document and instructions to ",
                    "编辑停顿一秒后，自动将当前文档全文和要求发给 ",
                  )
                : say("Send the full document and your instructions to ", "将当前文档全文和要求发给 ")}
            {local.active.model} · {local.active.endpoint}
          </small>
          {problem && <p role="alert">{problem}</p>}
          {suggestion && next !== undefined && (
            <div className="editor-comparison" aria-live="polite">
              {quote ? (
                <>
                  <small>{say("Suggestion", "建议")}</small>
                  <p className="editor-suggestion">{suggestion.replacement}</p>
                </>
              ) : (
                file.spans.map(
                  ({ field, start, end }) =>
                    next[field] !== undefined && (
                      <div className="editor-change" key={field}>
                        <strong>{label(fieldNames[field])}</strong>
                        <small>{say("Original", "原文")}</small>
                        <p>{before.slice(start, end)}</p>
                        <small>{say("Suggestion", "建议")}</small>
                        <p className="editor-suggestion">{next[field]}</p>
                      </div>
                    ),
                )
              )}
              <div className="editor-refine-actions">
                <button className="subtle" onClick={() => setSuggestion(undefined)}>
                  {say("Dismiss", "保留原文")}
                </button>
                <button className="primary" onClick={() => onAccept(next)}>
                  <Check size={14} />
                  {say("Use in draft", "采纳到草稿")}
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

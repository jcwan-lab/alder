import { useId, useEffect, useRef, useState } from "react";
import { ArrowUp, Check, Sparkles, Undo2 } from "lucide-react";
import { useDesk } from "../../app/Workspace";
import { key } from "../../core/ipc/tasks";
import { fieldLimits, type ProjectProfile } from "../../core/preview/projectTemplates";
import {
  coachingRequest,
  parseCoachingReply,
  coachingFields,
  preferences,
  togglePreference,
  workspaceExample,
  workspaceQuestions,
  type CoachingReply,
  type CoachingTurn,
  type CoachingField,
} from "../../core/preview/projectCoach";

export function WorkspaceFields({
  original,
  values,
  change,
  busy = false,
}: {
  original: ProjectProfile;
  values: CoachingReply["changes"];
  change: (field: CoachingField, value: string) => void;
  busy?: boolean;
}) {
  const { say, label } = useDesk();
  const prefix = useId();
  return (
    <div className="folder-suggestions">
      {coachingFields.map((field) => {
        const value = values[field] ?? original[field] ?? "";
        const before = original[field] ?? "";
        return (
          <div className="profile-field" key={field}>
            <div className="row">
              <label htmlFor={prefix + field}>{label(workspaceQuestions[field])}</label>
              {value !== before && (
                <button className="subtle" disabled={busy} onClick={() => change(field, before)}>
                  {before ? say("Restore original", "恢复原文") : say("Clear", "清空")}
                </button>
              )}
            </div>
            {before && before !== value && (
              <small>
                {say("Original · ", "原文 · ")}
                {before}
              </small>
            )}
            {field === "guide" && (
              <div className="focus-options preference-options">
                {preferences.map((copy) => {
                  const phrase = label(copy);
                  const selected = value.split("\n").includes(phrase);
                  const next = togglePreference(value, phrase);
                  return (
                    <button
                      type="button"
                      key={phrase}
                      aria-pressed={selected}
                      disabled={busy || next.length > fieldLimits.guide}
                      onClick={() => change(field, next)}
                    >
                      {selected && <Check size={13} />}
                      {phrase}
                    </button>
                  );
                })}
              </div>
            )}
            <textarea
              id={prefix + field}
              disabled={busy}
              rows={2}
              maxLength={fieldLimits[field]}
              value={value}
              placeholder={workspaceExample(original, field, say)}
              onChange={(e) => change(field, e.target.value)}
            />
          </div>
        );
      })}
    </div>
  );
}

type Props = {
  draft: ProjectProfile;
  replace: (profile: ProjectProfile) => void;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  setUnsent: (unsent: boolean) => void;
};

export function ProjectCoach({ draft, replace, busy, setBusy, setUnsent }: Props) {
  const { local, say, label } = useDesk();
  const [conversation, resetConversation] = useState(key);
  const [rounds, setRounds] = useState<CoachingTurn[]>([]);
  const [text, setText] = useState("");
  const [problem, setProblem] = useState("");
  const original = useRef(draft);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const current = rounds.at(-1);
  function input(value: string) {
    setProblem("");
    setText(value);
    setUnsent(!!value.trim());
  }
  function submit() {
    const submittedText = text.trim();
    if (!submittedText || busy || !local.active) return;
    const submittedDraft = draft;
    const request = coachingRequest(submittedDraft, submittedText, say);
    if (!request) return setProblem(say("Please shorten the draft or feedback.", "请缩短草稿或本轮补充。"));
    setProblem("");
    // A private, unsaved chat. Never use the workbench's persisted send path.
    const sent = local.ask(conversation, request, (answer, failed) => {
      if (!mounted.current) return;
      setBusy(false);
      if (failed) return setProblem(label(answer));
      const result = parseCoachingReply(label(answer));
      if (!result) {
        resetConversation(key());
        return setProblem(
          say(
            "I couldn't apply that reply. Your draft is unchanged. Retry or edit it below.",
            "未能解析模型建议，草稿未变。可重试或直接微调。",
          ),
        );
      }
      setRounds((prev) => [...prev, { message: submittedText, answer: result.reply, previous: submittedDraft }]);
      replace({ ...submittedDraft, ...result.changes });
      input("");
    }, {one_shot:true});
    if (sent) setBusy(true);
    else setProblem(say("Model busy. Try again shortly.", "模型正忙，请稍后重试。"));
  }
  return (
    <section className="project-coach">
      <p>
        {say(
          "All three are optional. Use your own words or pick a few preferences below.",
          "这三项都选填。写一两句就好，也可以直接选喜欢的回答方式。",
        )}
      </p>
      {!local.active && text.trim() && (
        <div className="coach-actions">
          <p role="alert">{problem || say("The model disconnected.", "模型已断开。")}</p>
          <button className="subtle" onClick={() => input("")}>
            {say("Clear feedback and edit below", "清空补充，直接修改下方内容")}
          </button>
        </div>
      )}
      {local.active && (
        <>
          <div className="coach-meta">
            <Sparkles size={15} />
            {local.active.model} · {local.active.endpoint}
          </div>
          {rounds.length > 1 && (
            <details>
              <summary>
                {say("Earlier rounds", "之前的讨论")} · {rounds.length - 1}
              </summary>
              {rounds.slice(0, -1).map((round, index) => (
                <div key={index}>
                  <p className="coach-user">{round.message}</p>
                  <p>{round.answer}</p>
                </div>
              ))}
            </details>
          )}
          <div aria-live="polite">
            {current && <p className="coach-user">{current.message}</p>}
            {current && (
              <div className="coach-preview">
                <p>{current.answer}</p>
                <button
                  className="subtle"
                  disabled={busy}
                  onClick={() => {
                    replace(current.previous);
                    setRounds(rounds.slice(0, -1));
                    resetConversation(key());
                    setProblem("");
                  }}
                >
                  <Undo2 size={13} />
                  {say("Undo last round", "撤回本轮")}
                </button>
              </div>
            )}
          </div>
          <div className="coach-box">
            <textarea
              aria-label={say("Feedback", "补充想法")}
              rows={2}
              maxLength={600}
              disabled={busy}
              value={text}
              onChange={(e) => input(e.target.value)}
              placeholder={say(
                "Tell me what to change, e.g. I’m new to this. Explain each step.",
                "想让我帮你怎么改？比如，我刚入门，想让你讲得更简单些。",
              )}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  submit();
                }
              }}
            />
            <div className="coach-actions">
              <small>
                {say(
                  "Send the details below and your feedback to the connected model. ALDER does not save a chat.",
                  "把下方内容和补充发给已连接的模型润色，不保存为会话。",
                )}
              </small>
              {text.trim() && !busy && (
                <button className="subtle" onClick={() => input("")}>
                  {say("Clear", "清空")}
                </button>
              )}
              <button className="primary" onClick={submit} disabled={busy || !text.trim() || !!local.busy}>
                {busy ? say("Refining…", "润色中…") : say("Send", "发送")}
                <ArrowUp size={14} />
              </button>
            </div>
          </div>
          {problem && <p role="alert">{problem}</p>}
          {text.trim() && !busy && (
            <small>{say("Send or clear your feedback to continue.", "请先发送或清空补充，再继续。")}</small>
          )}
        </>
      )}
      <WorkspaceFields
        original={original.current}
        values={draft}
        busy={busy}
        change={(field, value) => {
          replace({ ...draft, [field]: value });
          if (rounds.length) {
            setRounds([]);
            resetConversation(key());
          }
        }}
      />
    </section>
  );
}

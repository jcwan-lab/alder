import { ArrowUp, LoaderCircle, ChevronDown, Cpu, ShieldCheck } from "lucide-react";
import { useState, useRef } from "react";
import { Link, useNavigate } from "react-router-dom";
import { paths, detail } from "../../app/navigation/paths";
import { useDesk } from "../../app/Workspace";
import { StudyButton } from "../research/StudyButton";
import { localQuestions } from "../../core/preview/recommendations";
import { recommendGoal, tableDraft, type Project } from "../../core/preview/research";

export function MessageComposer({ chatId, project }: { chatId?: string; project?: Project }) {
  const { say, recommendations, send, local, saveChat, setSaveChat, projectDrafts } = useDesk();
  const draftKey = project ? project.id + ":" + (chatId ?? "new") : undefined;
  const [text, changeText] = useState(() => (draftKey ? (projectDrafts.current.get(draftKey) ?? "") : ""));
  const input = useRef<HTMLTextAreaElement>(null);
  function setText(value: string) {
    changeText(value);
    if (!draftKey) return;
    if (value) projectDrafts.current.set(draftKey, value);
    else projectDrafts.current.delete(draftKey);
  }
  function insert(value: string) {
    setText(text.trim() ? text + "\n" + value : value);
    input.current?.focus();
  }
  const result = project && !chatId ? recommendations.read("questions", project) : undefined;
  const generated = typeof result === "object" && result.kind === "questions";
  const questions = generated ? result.items : project && !chatId ? localQuestions(project, say) : [];
  const starters = new Set([...(project?.opener ? [project.opener] : []), ...questions]);
  const context = [
    project?.summary && say("Overview · ", "项目介绍 · ") + project.summary,
    project?.objective && say("Goal · ", "研究目标 · ") + project.objective,
    project?.background && say("Background · ", "项目背景 · ") + project.background,
    project?.guide && say("Working style · ", "协作方式 · ") + project.guide,
    project?.stage && say("Stage · ", "当前阶段 · ") + project.stage,
  ]
    .filter(Boolean)
    .join("\n");
  const go = useNavigate();
  const table = tableDraft(text);
  function submit() {
    if (table || text.length > 3000 || !text.trim()) return;
    const id = send(text.trim(), chatId, project?.id);
    if (!id) return;
    setText("");
    if (!chatId) void go(detail("conversation", id));
  }
  return (
    <div className="composer-area">
      <div className="composer">
        <textarea
          rows={2}
          ref={input}
          autoFocus={!!project && !chatId}
          value={text}
          aria-label={say("Message", "消息")}
          placeholder={
            project && !chatId
              ? say(
                  "What would you like to explore in " + project.name + "?",
                  "围绕「" + project.name + "」，想先聊什么？",
                )
              : local.active
                ? say("Chat with your model…", "与本机模型对话…")
                : say(
                    "Compare AI models, research competitors, or paste a table…",
                    "比如，对比两款模型的评测结果，或粘贴一份对照表…",
                  )
          }
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && !table) {
              e.preventDefault();
              submit();
            }
          }}
        />
        <div className="actions">
          <StudyButton
            projectId={project?.id}
            chatId={chatId}
            presetGoal={recommendGoal(text)}
            table={table}
          />
          {project && context && !table && (
            <button
              type="button"
              className="subtle add-context"
              title={say(
                "Insert project notes into the draft",
                "将项目背景和协作方式加入输入框，发送前可编辑",
              )}
              disabled={text.includes(context)}
              onClick={() => insert(context)}
            >
              {say("Add background", "带入背景")}
            </button>
          )}
          <Link className="model subtle" to={paths.models} title={local.active?.endpoint}>
            <Cpu size={15} />
            <span>{local.active?.model ?? say("Demo mode", "演示模式")}</span>
            <ChevronDown size={13} />
          </Link>
          <button
            className="send"
            aria-label={say("Send", "发送")}
            title={say("Send", "发送")}
            onClick={submit}
            disabled={!!table || !text.trim() || text.length > 3000 || !!local.busy}
          >
            {local.busy === "send" ? <LoaderCircle className="sending" size={19} /> : <ArrowUp size={21} />}
          </button>
        </div>
      </div>
      {table ? (
        <p role="status" className="footnote">
          {say(
            "Table detected. Review it in Deep research. It won’t go to chat.",
            "已识别表格。点击「深度研究」核对资料，表格不会发到聊天中。",
          )}
        </p>
      ) : text.length > 3000 ? (
        <p role="alert">{say("Chat messages have a 3,000 character limit.", "聊天消息最多 3000 字。")}</p>
      ) : project ? (
        <>
          {!chatId && (
            <>
              <div className="suggestion-heading">
                <span role="status">
                  {result === "busy"
                    ? say("Finding questions…", "正在为你推荐问题…")
                    : generated
                      ? say("Agent suggestions · Click to draft", "Agent 推荐问题 · 点击填入")
                      : result === "failed"
                        ? say("Showing local ideas · Click to draft", "已改用本地建议 · 点击填入")
                        : say("Try asking · Click to draft", "可以这样问 · 点击填入")}
                </span>
                {local.active && (
                  <button
                    className="subtle"
                    disabled={!!local.busy}
                    title={
                      say(
                        "Send project name, type, interests and goal to ",
                        "将项目名、类型、关注方向和目标发给 ",
                      ) + local.active.endpoint
                    }
                    onClick={() => recommendations.generate("questions", project.id, project)}
                  >
                    {generated ? say("Suggest more", "换一批") : say("Ask Agent", "请 Agent 推荐")}
                  </button>
                )}
              </div>
              {result !== "busy" && (
                <div className="project-prompts">
                  {[...starters].map((prompt) => (
                    <button type="button" key={prompt} onClick={() => insert(prompt)}>
                      {prompt}
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
          {local.active && (
            <small className="project-privacy">
              {say(
                "Temporary chat · Only the message you send goes to ",
                "临时会话 · 仅发送输入框中的消息至 ",
              )}
              {local.active.endpoint}
            </small>
          )}
        </>
      ) : local.active ? (
        <>
          <label className="footnote">
            <input type="checkbox" checked={saveChat} onChange={(e) => setSaveChat(e.target.checked)} />
            {say(
              "Save new chat turns on this Mac until switched off",
              "开启后在本机保存新问答，直至关闭此选项",
            )}
          </label>
          <p className="footnote">
            <ShieldCheck size={14} />
            {local.active.endpoint} ·{" "}
            {saveChat
              ? say("New messages saved on this Mac · No file access", "新问答保存到本机 · 不访问文件")
              : say("Temporary chat · No file access", "临时对话 · 不访问文件")}
          </p>
        </>
      ) : (
        !chatId && (
          <p className="footnote">
            <ShieldCheck size={14} />
            {say("Offline research · Samples or pasted tables only", "离线研究 · 仅分析示例或你粘贴的表格")}
          </p>
        )
      )}
    </div>
  );
}

import { desktop } from "../../core/ipc/sample";
import { LockKeyhole, ChevronDown, X } from "lucide-react";
import { Link } from "react-router-dom";
import { paths } from "../../app/navigation/paths";
import { useDesk } from "../../app/Workspace";
import { WorkspaceAccess } from "./WorkspaceAccess";
import type { Project, Station } from "../../core/preview/research";
import { useComposerMenu } from "./anchor";

type Props = {
  project?: Project;
  station?: Station;
  paused?: boolean;
  model?: string;
  recent: number;
  table: boolean;
  focus: () => void;
};

export function Permissions({ project, station, paused, model, recent, table, focus }: Props) {
  const { local, workspaceAccess, memoryHints, saveChat, setSaveChat, say } = useDesk();
  const mode = project && memoryHints.mode(project.id);
  const { trigger, dialog, show } = useComposerMenu("right");
  const title = say("Chat permissions", "会话权限");
  const access = station?.folder && desktop ? workspaceAccess.get(station.id) : undefined;
  const state = !desktop
    ? say("Preview", "预览")
    : saveChat
      ? say("Save locally", "本机保存")
      : say("Temporary", "临时会话");
  const label =
    !access || !local.active
      ? state
      : access.pending
        ? say("Checking…", "核验中…")
        : access.grant && !paused
          ? say("Read-only", "只读检索")
          : paused
            ? say("Manual", "本轮指定")
            : say("Search off", "检索未开启");
  const description = [...new Set([title, label, state])].join(" · ");
  return (
    <>
      <button
        type="button"
        className="access-trigger subtle"
        aria-haspopup="dialog"
        title={description}
        aria-label={description}
        ref={trigger}
        onClick={show}
      >
        <LockKeyhole size={14} />
        <span>{label}</span>
        <ChevronDown size={13} />
      </button>
      <dialog
        className="composer-panel access-panel"
        ref={dialog}
        aria-label={title}
        onClick={(e) => {
          if (e.target === dialog.current) dialog.current.close();
        }}
        onClose={focus}
      >
        <div>
          <header>
            <strong>{title}</strong>
            <button
              type="button"
              className="icon"
              onClick={() => dialog.current?.close()}
              aria-label={say("Close", "关闭")}
            >
              <X size={15} />
            </button>
          </header>
          <WorkspaceAccess
            key={station?.id + "/" + local.active?.session}
            station={station}
            paused={paused}
          />
          {table ? (
            <p>
              {say(
                "Confirm this table in the composer to send it once.",
                "如需发送这份表格，请在输入框下方确认本次发送。",
              )}
            </p>
          ) : local.active ? (
            <>
              <details className="chat-sources">
                <summary>
                  {say("Message details", "发送详情")} · {local.active.provider}
                </summary>
                <div>
                  {local.active.endpoint} · {model ?? local.active.model}
                </div>
                <p>
                  {say("Chat instructions and the message above", "会话指令与上方输入内容")}
                  {recent
                    ? say(
                        " plus up to " + recent + " previous turns that fit.",
                        "，以及可容纳的最近最多 " + recent + " 轮对话。",
                      )
                    : say(". No prior turns.", "。无历史轮次。")}
                  {say(
                    " Review included project notes and excerpts under References.",
                    " 可在「本次参考」勾选或移除项目资料和摘录。",
                  )}
                </p>
              </details>
              {project && (
                <>
                  {project.revision && memoryHints.enabled && (
                    <details className="memory-options">
                      <summary>
                        {mode === "rules"
                          ? say("Memory suggestions · Local rules", "记忆建议 · 本机规则")
                          : mode === "compare"
                            ? say("Memory suggestions · Compare with model", "记忆建议 · 模型比对")
                            : say("Memory suggestions · Model", "记忆建议 · 模型提取")}
                      </summary>
                      <p>
                        {say(
                          "For this project until disconnect. After a reply, send the latest typed message (one line, up to 500 characters) separately to ",
                          "仅当前项目，断开后失效。回复后，单独发送本轮输入的单行消息（最多 500 字）至 ",
                        )}
                        {local.active.endpoint} · {model ?? local.active.model}
                        {say(
                          ". Uncheck to stop. Saving always requires confirmation.",
                          "。取消勾选即可停止，保存前会请你确认。",
                        )}
                      </p>
                      <label>
                        <input
                          type="checkbox"
                          checked={mode !== "rules"}
                          onChange={(e) =>
                            memoryHints.select(project.id, e.target.checked ? "model" : "rules")
                          }
                        />
                        {say("Let the model suggest memories", "让模型提取值得记住的内容")}
                      </label>
                      {mode !== "rules" && (
                        <label>
                          <input
                            type="checkbox"
                            checked={mode === "compare"}
                            onChange={(e) =>
                              memoryHints.select(project.id, e.target.checked ? "compare" : "model")
                            }
                          />
                          {say(
                            "Also send this project's goal, background and response style for comparison",
                            "另行发送本项目的目标、背景和回答偏好，用于去重和比较",
                          )}
                        </label>
                      )}
                    </details>
                  )}
                </>
              )}
            </>
          ) : (
            <p>{say("Demo replies do not use a model.", "演示问答不会发送给模型。")}</p>
          )}
          {desktop && (
            <label className="save-option">
              <input
                type="checkbox"
                checked={saveChat}
                onChange={(e) => setSaveChat(e.target.checked)}
              />
              {say(
                "Save new messages and drafts on this Mac for all chats. Turn off for temporary messages. Existing history stays saved. Saved chats may use one extra model request to title the chat from your first question.",
                "在本机保存所有会话的新问答和输入草稿。关闭后使用临时模式，保留已有历史问答。保存会话时，可能额外调用一次模型，根据首问生成会话标题。",
              )}
            </label>
          )}
          <Link to={paths.models} onClick={() => dialog.current?.close()}>
            {say("Manage connection", "管理模型连接")}
          </Link>
        </div>
      </dialog>
    </>
  );
}

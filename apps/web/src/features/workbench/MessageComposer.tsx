import { localCommand } from "../../core/preview/projectActions";
import { Link } from "react-router-dom";
import { paths } from "../../app/navigation/paths";
import { TurnSources, type ReferenceChoice } from "./TurnSources";
import { binding, type Review } from "../../core/ipc/desk";
import { previous, draftPolicy, type DraftSource, type InsertDraft } from "../../core/preview/turnContext";
import { useContext, useLayoutEffect, useMemo } from "react";
import { ContextVisibility } from "./ChatContext";
import { desktop } from "../../core/ipc/sample";
import { desktopState } from "../../core/ipc/desktop";
import { Permissions } from "./Permissions";

import { WorkCard, useWorkReview } from "./WorkReference";
import type { WorkPin } from "../../core/ipc/work";
import { ModelPicker } from "./ModelPicker";
import { choiceKey } from "../../app/useModelChoices";
import { ArrowUp, LoaderCircle } from "lucide-react";
import { useEffect, useState, useRef, useImperativeHandle, type Ref } from "react";
import { useNavigate } from "react-router-dom";
import { detail } from "../../app/navigation/paths";
import { workspaceOrigin } from "../../core/preview/projects";
import { useDesk } from "../../app/Workspace";
import { tableDraft, type Project } from "../../core/preview/research";

export function MessageComposer({
  workSelection,
  chatId,
  project,
  insertRef,
}: {
  workSelection?:{pin:WorkPin;pick:(pin?:WorkPin)=>void};
  chatId?: string;
  project?: Project;
  insertRef?: Ref<InsertDraft>;
}) {
  const { say, stations, chats, projects, localProgressTurn, contextEpoch, memoryEnabled, send, local, projectDrafts, movedDraft, saveChat, workspaceAccess } =
    useDesk();
  const scope = choiceKey(chatId, project?.id);
  const context = useContext(ContextVisibility);
  const workReview=useWorkReview(chatId,project,workSelection);
  useLayoutEffect(() => {
    local.choices.setScope(scope);
  }, [scope, local.choices.setScope]);
  const linked = project?.folder ? project : stations.find((s) => s.id === project?.stationId);
  const task = !chatId && linked && workspaceOrigin(linked) === "existing_folder";
  const folder = desktop && linked?.folder ? linked.id : undefined;
  const access = folder ? workspaceAccess.get(folder) : undefined;
  const blocked =
    (!!folder && !!local.active && (!access || access.pending || (access.grant && contextEpoch === undefined))) ||
    !!local.choices.missing ||
    (local.active && local.choices.blocked(scope, local.active.model));
  const selection = local.active && local.choices.current(scope, local.active.model);
  const selected = selection?.model ?? local.active?.model;
  const chat = chats.find((c) => c.id === chatId);
  const recent = useMemo(
    () =>
      local.active && selected
        ? previous(chat, local.active.endpoint, selected, saveChat, contextEpoch)
        : [],
    [chat, local.active, selected, saveChat, contextEpoch],
  );
  const owner = [
    scope,
    local.active?.session,
    selected,
    project?.revision,
    contextEpoch,
    memoryEnabled,
    saveChat,
    chat?.turns.length,
    recent.length,
  ].join("/");
  const [picked, pick] = useState<ReferenceChoice>();
  const choice = picked?.owner === owner ? picked : undefined;
  const [approved, approve] = useState("");
  useEffect(() => {
    approve("");
    pick(undefined);
  }, [owner]);
  const occupied = local.blocked(chatId);

  const [text, changeText] = useState(() => projectDrafts.current.get(scope) ?? "");
  const [source, setSource] = useState<DraftSource>(() =>
    movedDraft.current?.scope === scope
      ? movedDraft.current.source
      : projectDrafts.current.get(scope) ? "restored" : "typed",
  );
  useEffect(() => {
    if (movedDraft.current?.scope === scope) movedDraft.current = undefined;
  }, [movedDraft, scope]);

  const input = useRef<HTMLTextAreaElement>(null);
  function setText(value: string) {
    approve("");
    if (tableDraft(value)) pick(undefined);
    if (!value) setSource("typed");
    setSelectProgress(false);
    changeText(value);
    desktopState.draft(scope, saveChat && !tableDraft(value) ? value : "");
    if (value) projectDrafts.current.set(scope, value);
    else projectDrafts.current.delete(scope);
  }
  const insert: InsertDraft = (value, origin = "reference") => {
    // Adding a suggested question to a restricted draft must keep its restrictions.
    if (!text.trim() || origin === "reference" || source === "typed") setSource(origin);
    setText(text.trim() ? text + "\n" + value : value);
    input.current?.focus();
  };
  useImperativeHandle(insertRef, () => insert);
  const go = useNavigate();
  const table = tableDraft(text);
  const included = table || workSelection ? [] : recent.filter((_, index) => !choice?.excluded?.includes(index));
  const policy = workSelection ? draftPolicy("reference",false,true) : draftPolicy(source, !!table, !!choice);
  const paused = policy.privateTurn;
  const tableBlocked = !!table && approved !== owner;
  const tooLong = Array.from(text).length > 12000;
  const [selectProgress, setSelectProgress] = useState(false);
  const command = !workSelection && desktop && !table ? localCommand(text) : undefined;
  const blockedSend = (!!workSelection && (!workReview.reference || !!table || !local.active || !saveChat)) || occupied || tableBlocked || tooLong || !text.trim() || (!command && blocked);
  function queryProgress(destination?: Project) {
    if (occupied) return;
    if (!destination) return setSelectProgress(true);
    const id = localProgressTurn(say("Project progress", "项目进展"), destination.id, project?.id === destination.id ? chatId : undefined);
    if (!id) return setSelectProgress(true);
    setSelectProgress(false);
    setText("");
    pick(undefined);
    if (id !== chatId) void go(detail("conversation", id));
  }
  function submit() {
    if (blockedSend) return;
    if (command) return queryProgress(project);

    const review: Review | undefined =
      local.active && selected
        ? {
            work:workSelection?workReview.reference:undefined,
            model: selected,
            endpoint: local.active.endpoint,
            project: binding(project),
            recent: included,
            notes: table || workSelection ? undefined : choice?.notes,
            sources: table || workSelection ? undefined : choice?.clips.map((c) => c.token!),
            epoch: project ? (workSelection ? contextEpoch : choice?.epoch ?? contextEpoch) : undefined,
            private_turn: policy.privateTurn,
          }
        : undefined;
    const id = send(
      text.trim(),
      chatId,
      project?.id,
      policy,
      scope,
      review,
      table || workSelection ? undefined : choice?.clips,
    );
    if (!id) return;
    workSelection?.pick();
    setText("");
    pick(undefined);
    if (!chatId) void go(detail("conversation", id));
  }
  return (
    <div className="composer-area">
      {workSelection&&<WorkCard selection={workSelection} review={workReview}/>}
      {workSelection&&table&&<p role="alert">{say("Remove the work reference to share a table separately.","表格需要单独发送，请先移除事项参考。")}</p>}
      {selectProgress && (
        <section className="progress-picker" aria-live="polite">
          <strong>{project ? say("Chat unavailable. Try again later.", "会话暂不可用，请稍后再试。") :
            say("Choose a project for a new chat", "选择项目，在新会话中查询")}</strong>
          {!project && projects.filter(p => p.revision).map(p => (
            <button key={p.id} disabled={occupied} onClick={() => queryProgress(p)}>
              {p.name}{projects.some(other => other.id !== p.id && other.name === p.name) && " · " + p.id.slice(0, 8)}
            </button>
          ))}
          <Link to={paths.workspaces}>{say("Projects", "项目")}</Link>
          <button onClick={() => setSelectProgress(false)}>{say("Cancel", "取消")}</button>
        </section>
      )}
      {tooLong ? (
        <p className="footnote" role="alert">
          {say("Limit: 12,000 characters. Split this message.", "消息超过 12000 字，请分段发送。")}
        </p>
      ) : table ? (
        <div className="footnote">
          {local.active ? (
            <label>
              <input
                type="checkbox"
                checked={!tableBlocked}
                onChange={(e) => approve(e.target.checked ? owner : "")}
              />
              {say("Send this table once to ", "仅本次发送表格给 ") +
                selected +
                " · " +
                local.active.endpoint}
            </label>
          ) : (
            say(
              "Connect a model to decide whether to send this table.",
              "表格保留在本机。连接模型后可选择本次发送。",
            )
          )}
        </div>
      ) : null}
      {!workSelection && folder && local.active && !table && !choice && source === "restored" && (
        <p className="footnote">
          {say("Restored draft · Search paused", "已恢复草稿 · 暂停检索")}
          <button type="button" className="subtle" onClick={() => setSource("project")}>
            {say("Include folder search", "本轮也检索项目目录")}
          </button>
        </p>
      )}
      {access?.error && (
        <p role="alert" className="footnote">{say("Folder unavailable. Search paused. Retry in chat permissions.", "目录核验失败，检索已暂停。可在会话权限中重试。")}</p>
      )}
      <div className="composer-shell">
        <div className="composer">
          <textarea
            rows={1}
            ref={input}
            autoFocus={!chatId}
            value={text}
            aria-label={say("Message", "消息")}
            placeholder={
              task
                ? say("Ask about code or documents in this folder…", "询问目录里的代码或文档…")
                : chatId
                  ? say("Ask a follow-up…", "继续提问…")
                  : project
                    ? say(
                        "What would you like to do in " + project.name + "?",
                        "围绕「" + project.name + "」，想先聊什么？",
                      )
                    : say(
                        "Ask a question or describe what you want to do…",
                        "问个问题，或说说你想做的事…",
                      )
            }
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (e.key === "Enter" && !e.shiftKey && !tableBlocked) {
                e.preventDefault();
                submit();
              }
            }}
          />
          <div className="actions">
            {!workSelection && !table && (
              <TurnSources
                key={owner}
                project={project}
                recent={recent}
                owner={owner}
                model={selected ?? ""}
                question={text}
                value={choice}
                change={pick}
                onWorkflow={
                  chatId && project?.revision && !context.open ? () => context.setOpen(true) : undefined
                }
              />
            )}
            <ModelPicker scope={scope} focus={() => input.current?.focus()} />
            <Permissions
              station={linked}
              paused={paused}
              project={project}
              model={selection?.model}
              recent={included.length}
              table={tableBlocked}
              focus={() => input.current?.focus()}
            />
            <button
              className="send"
              aria-label={say("Send", "发送")}
              title={say("Send", "发送")}
              onClick={() => submit()}
              disabled={blockedSend}
            >
              {chatId && local.sending(chatId) ? (
                <LoaderCircle className="sending" size={19} />
              ) : (
                <ArrowUp size={18} />
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

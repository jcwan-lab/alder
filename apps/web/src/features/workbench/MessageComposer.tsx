import { TurnSources, type ReferenceChoice } from "./TurnSources";
import { binding, type Review } from "../../core/ipc/desk";
import { previous, draftPolicy, type DraftSource, type InsertDraft } from "../../core/preview/turnContext";
import { useLayoutEffect, useMemo } from "react";
import { NewProjectDialog } from "../workspaces/NewProjectDialog";
import { desktop } from "../../core/ipc/sample";
import { desktopState } from "../../core/ipc/desktop";
import { Permissions } from "./Permissions";
import { WorkspaceAccess } from "./WorkspaceAccess";
import { WorkspacePicker } from "./WorkspacePicker";
import { ModelPicker } from "./ModelPicker";
import { choiceKey } from "../../app/useModelChoices";
import { ArrowUp, LoaderCircle, Monitor, Plus, Telescope, X } from "lucide-react";
import { useEffect, useId, useState, useRef, useImperativeHandle, type Ref } from "react";
import { useNavigate } from "react-router-dom";
import { detail } from "../../app/navigation/paths";
import { workspaceOrigin } from "../../core/preview/projects";
import { useDesk } from "../../app/Workspace";
import { StudyDialog } from "../research/StudyButton";
import {
  recommendGoal,
  researchPresetsEnabled,
  tableDraft,
  type Project,
} from "../../core/preview/research";

import { matchesResearch } from "./skillShortcut";

export function MessageComposer({
  chatId,
  project,
  insertRef,
  initialQuestion,
}: {
  initialQuestion?: string;
  chatId?: string;
  project?: Project;
  insertRef?: Ref<InsertDraft>;
}) {
  const { say, stations, chats, contextEpoch, memoryEnabled, send, local, projectDrafts, movedDraft, saveChat, workspaceAccess } =
    useDesk();
  const canPickWorkspace = !chatId && !project;
  const [stationId, selectStation] = useState<string>();
  const station =
    canPickWorkspace && stationId ? stations.find((item) => item.id === stationId) : undefined;
  const missingStation = canPickWorkspace && !!stationId && !station;
  // The global draft keeps its text and model when changing the destination before the first send.
  const scope = choiceKey(chatId, project?.id);
  useLayoutEffect(() => {
    local.choices.setScope(scope);
  }, [scope, local.choices.setScope]);
  const linked = stations.find((s) => s.id === project?.stationId);
  const task = linked && workspaceOrigin(linked) === "existing_folder";
  const folder = desktop && linked?.folder ? linked.id : undefined;
  const access = folder ? workspaceAccess.get(folder) : undefined;
  const blocked =
    (!!folder && !!local.active && (!access || access.pending || (access.grant && contextEpoch === undefined))) ||
    missingStation ||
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

  const [text, changeText] = useState(() => projectDrafts.current.get(scope) ?? initialQuestion ?? "");
  const [method, setMethod] = useState<"menu" | "slash" | "guide" | "selected" | null>(null);
  const menuOpen = researchPresetsEnabled && (method === "menu" || method === "slash");
  const research = researchPresetsEnabled && (method === "guide" || method === "selected");
  const menuId = useId();
  const picker = useRef<HTMLDivElement>(null);
  const [source, setSource] = useState<DraftSource>(() =>
    movedDraft.current?.scope === scope
      ? movedDraft.current.source
      : projectDrafts.current.get(scope) ? "restored" : initialQuestion ? "project" : "typed",
  );
  useEffect(() => {
    if (movedDraft.current?.scope === scope) movedDraft.current = undefined;
  }, [movedDraft, scope]);

  const input = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (method === "selected") input.current?.focus();
    if (!menuOpen) return;
    function outside(event: Event) {
      if (
        event.target instanceof Node &&
        !picker.current?.contains(event.target) &&
        !(method === "slash" && event.target === input.current)
      )
        setMethod(null);
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
    };
  }, [menuOpen, method]);
  function setText(value: string) {
    approve("");
    if (tableDraft(value)) pick(undefined);
    if (!value) setSource("typed");
    changeText(value);
    desktopState.draft(scope, saveChat && !tableDraft(value) ? value : "");
    if (value) projectDrafts.current.set(scope, value);
    else projectDrafts.current.delete(scope);
  }
  function chooseResearch() {
    if (method === "slash") setText("");
    setMethod("guide");
  }
  const insert: InsertDraft = (value, origin = "reference") => {
    if (menuOpen) setMethod(null);
    // Adding a suggested question to a restricted draft must keep its restrictions.
    if (!text.trim() || origin === "reference" || source === "typed") setSource(origin);
    setText(text.trim() ? text + "\n" + value : value);
    input.current?.focus();
  };
  useImperativeHandle(insertRef, () => insert);
  const go = useNavigate();
  const table = tableDraft(text);
  const included = table ? [] : recent.filter((_, index) => !choice?.excluded?.includes(index));
  const policy = draftPolicy(source, !!table, !!choice);
  const paused = policy.privateTurn;
  const [consent, setConsent] = useState<{ owner: string; text: string; waiting: boolean }>();
  const tableBlocked = !!table && approved !== owner;
  const tooLong = Array.from(text).length > 12000;
  useEffect(() => {
    if (!consent) return;
    if (consent.owner !== owner || consent.text !== text || paused || access?.error) {
      setConsent(undefined);
    } else if (consent.waiting && access?.grant && !blocked) {
      setConsent(undefined);
      submit();
    }
  }, [consent, owner, text, paused, access, blocked]);
  function submit(skipSearch = false) {
    if (research) return setMethod("guide");
    if (blocked || occupied || tableBlocked || tooLong || !text.trim()) return;
    if (folder && local.active && !paused && !skipSearch && !access?.grant && !access?.dismissed && !access?.error) {
      setConsent({ owner, text, waiting: false });
      return;
    }
    const requestPolicy = skipSearch ? { ...policy, privateTurn: true } : policy;
    const review: Review | undefined =
      local.active && selected
        ? {
            model: selected,
            endpoint: local.active.endpoint,
            project: binding(project),
            recent: included,
            notes: table ? undefined : choice?.notes,
            sources: table ? undefined : choice?.clips.map((c) => c.token!),
            epoch: project ? (choice?.epoch ?? contextEpoch) : undefined,
            private_turn: requestPolicy.privateTurn,
          }
        : undefined;
    const id = send(
      text.trim(),
      chatId,
      project?.id,
      requestPolicy,
      scope,
      review,
      table ? undefined : choice?.clips,
    );
    if (!id) return;
    setText("");
    pick(undefined);
    if (!chatId) void go(detail("conversation", id));
  }
  return (
    <div className="composer-area">
      {station && (
        <NewProjectDialog
          key={station.id}
          station={station}
          close={() => { selectStation(undefined); input.current?.focus(); }}
          created={(id) => {
            const next = choiceKey(undefined, id);
            if (text) {
              projectDrafts.current.set(next, text);
              movedDraft.current = { scope: next, source };
              if (saveChat && !table) desktopState.draft(next, text);
              projectDrafts.current.delete(scope);
              desktopState.draft(scope, "");
            }
            local.choices.bind(scope, next, selection);
            void go(detail("projectChat", id));
          }}
        />
      )}
      {missingStation ? (
        <p role="alert" className="footnote">
          {say(
            "Workspace unavailable. Choose another workspace or a standalone chat.",
            "工作站不可用，请重新选择工作站或改为独立会话。",
          )}
        </p>
      ) : research ? (
        <p role="status" className="footnote">
          {say(
            "Open the guide to review your data before starting.",
            "打开引导核对资料，确认后再开始研究。",
          )}
        </p>
      ) : tooLong ? (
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
      {folder && local.active && !table && !choice && source === "restored" && (
        <p className="footnote">
          {say("Restored draft · Search paused", "已恢复草稿 · 暂停检索")}
          <button type="button" className="subtle" onClick={() => setSource("project")}>
            {say("Include workspace search", "本轮也检索工作站")}
          </button>
        </p>
      )}
      {access?.error && (
        <p role="alert" className="footnote">{say("Folder unavailable. Search paused. Retry in chat permissions.", "目录核验失败，检索已暂停。可在会话权限中重试。")}</p>
      )}
      {consent?.owner === owner && !consent.waiting && consent.text === text && (
        <WorkspaceAccess station={linked} onDecision={(decision) => {
          setConsent(decision === "allow" ? { owner, text, waiting: true } : undefined);
          if (decision === "skip") submit(true);
        }} />
      )}
      <div
        className="composer-shell"
        onKeyDown={(e) => {
          if (menuOpen && e.key === "Escape" && !e.nativeEvent.isComposing) {
            e.preventDefault();
            setMethod(null);
            input.current?.focus();
          }
        }}
      >
        {canPickWorkspace && (
          <div className="composer-context">
            <span>
              <Monitor size={15} />
              {say("This computer", "此电脑")}
            </span>
            <WorkspacePicker
              selected={stationId}
              choose={selectStation}
              focus={() => input.current?.focus()}
            />
          </div>
        )}
        <div className="composer">
          {research && (
            <div className="skill-chip">
              <button onClick={() => setMethod("guide")} aria-haspopup="dialog">
                <Telescope size={15} />
                {say("Deep research", "深度研究")}
              </button>
              <button
                aria-label={say("Remove skill", "移除技能")}
                onClick={() => {
                  setMethod(null);
                  input.current?.focus();
                }}
              >
                <X size={14} />
              </button>
            </div>
          )}
          {method === "guide" && (
            <StudyDialog
              projectId={project?.id}
              chatId={chatId}
              presetGoal={recommendGoal(text)}
              table={table}
              onTableUsed={() => setText("")}
              close={() => setMethod("selected")}
            />
          )}
          <textarea
            rows={1}
            ref={input}
            autoFocus={!!project && !chatId}
            value={text}
            aria-label={say("Message", "消息")}
            aria-controls={menuOpen ? menuId : undefined}
            placeholder={
              task
                ? say("Ask about code or documents in this folder…", "询问目录里的代码或文档…")
                : research
                  ? say("Describe what to compare or paste a table…", "说说想比较什么，或粘贴表格…")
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
            onChange={(e) => {
              const value = e.target.value;
              setText(value);
              if (!researchPresetsEnabled || research) return;
              const event = e.nativeEvent as InputEvent;
              const typing =
                event.inputType === "insertText" || event.inputType === "deleteContentBackward";
              const slash =
                (method === "slash" || (!text && value === "/")) && typing && !event.isComposing;
              setMethod(slash && matchesResearch(value) ? "slash" : null);
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (e.key === "ArrowDown" && menuOpen) {
                e.preventDefault();
                picker.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
              } else if (e.key === "Enter" && !e.shiftKey) {
                if (method === "slash") {
                  e.preventDefault();
                  chooseResearch();
                } else if (!tableBlocked || research) {
                  e.preventDefault();
                  submit();
                }
              }
            }}
          />
          <div className="actions">
            {researchPresetsEnabled && !research && (
              <div className="skill-picker" ref={picker}>
                <button
                  type="button"
                  className="subtle skill-trigger"
                  aria-label={say("Choose skill", "选择技能")}
                  title={say("Choose skill (/)", "选择技能（/）")}
                  aria-expanded={menuOpen}
                  aria-controls={menuOpen ? menuId : undefined}
                  aria-haspopup="menu"
                  onClick={() => setMethod(menuOpen ? null : "menu")}
                >
                  <Plus size={19} />
                  <span>{say("Skills", "技能")}</span>
                </button>
                {menuOpen && (
                  <div className="skill-menu" id={menuId} role="menu" aria-label={say("Skills", "技能")}>
                    <button
                      type="button"
                      role="menuitem"
                      aria-haspopup="dialog"
                      aria-current={method === "slash"}
                      autoFocus={method === "menu"}
                      onClick={chooseResearch}
                    >
                      <Telescope size={20} />
                      <span>
                        <strong>{say("Deep research", "深度研究")}</strong>
                        <small>
                          {say("Compare table data in a local report", "对比表格数据，生成本机研究报告")}
                        </small>
                      </span>
                      <kbd>/research</kbd>
                    </button>
                  </div>
                )}
              </div>
            )}
            {!table && (
              <TurnSources
                key={owner}
                project={project}
                recent={recent}
                owner={owner}
                model={selected ?? ""}
                question={text}
                value={choice}
                change={pick}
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
              aria-label={research ? say("Open research guide", "打开研究引导") : say("Send", "发送")}
              title={research ? say("Open research guide", "打开研究引导") : say("Send", "发送")}
              onClick={() => submit()}
              disabled={!research && (blocked || tableBlocked || !text.trim() || tooLong || occupied)}
            >
              {!research && chatId && local.sending(chatId) ? (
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

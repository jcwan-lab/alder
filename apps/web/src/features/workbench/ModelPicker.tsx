import {
  AudioLines,
  Check,
  Settings2,
  Search,
  ChevronDown,
  ChevronRight,
  RefreshCw,
  SlidersHorizontal,
  X,
  Zap,
} from "lucide-react";
import { ProviderIcon } from "../../components/ProviderIcon";
import { Select } from "../../components/Select";
import { useComposerMenu } from "./anchor";
import type { Connection } from "../../app/useModelChoices";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useDesk } from "../../app/Workspace";
import { paths } from "../../app/navigation/paths";
import { isCloud } from "../../core/localModel";
import { TOKEN_PRESETS } from "../../core/tokenLimit";
import type { ModelEntry, Receipt, Selection } from "../../core/ipc/chat";
import "./modelPicker.css";

import { levels } from "../../core/effort";

export function ModelDetails({ receipt, title }: { receipt: Receipt; title: string }) {
  const { say } = useDesk();
  const downgraded = receipt.fast && (receipt.actual === "standard" || receipt.actual === "default");
  return (
    <details className="model-receipt">
      <summary>
        <AudioLines size={16} aria-hidden="true" />
        {title} <ChevronRight size={13} />
        {receipt.fast &&
          " · " +
            (downgraded
              ? say("Standard service used", "已回落到标准档")
              : receipt.actual === "priority" || receipt.actual === "fast"
                ? say("Fast applied", "已加速")
                : say("Fast requested", "已请求加速"))}
      </summary>
      {say("Thinking", "思考")} · {say(...levels[receipt.effort ?? "auto"])}
      <br />
      {say("Reported model", "返回模型")} · {receipt.reported_model ?? say("Not reported", "未报告")}
      <br />
      {say("Service tier", "实际服务档")} · {receipt.actual ?? say("Not reported", "未报告")}
      <br />
      {say("Previous turns sent", "已发送历史轮数")} · {receipt.history_turns}
    </details>
  );
}

type PickerProps = { scope: string; focus: () => void };

export function ModelPicker({ scope, focus }: PickerProps) {
  const { local, say } = useDesk();
  const { choices, active, busy, connections, profiles } = local;
  const navigate = useNavigate();
  const current = active && choices.current(scope, active.model);
  const entry = choices.catalog?.models.find((m) => m.model === current?.model);
  const selected = entry && current?.revision === choices.catalog?.revision ? current : undefined;
  const name = choices.missing ?? current?.model ?? active?.model ?? say("Demo mode", "演示模式");
  const title = say("Chat model", "会话模型");
  const { trigger, dialog, show } = useComposerMenu("left");
  const [optionsOpen, setOptionsOpen] = useState(false);
  const optionsTitle = say("Model options", "模型参数");
  const optionsAvailable = !choices.missing && selected && entry;
  const editing = optionsOpen && !!optionsAvailable;
  const effort = selected?.effort && say(...levels[selected.effort]);
  const summary = [name, effort, selected?.fast && say("Fast mode", "加速模式")]
    .filter(Boolean)
    .join(" · ");
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<string>();
  const group = connections.find((c) => c.session === expanded);
  const { catalog, status, expired, updated } = choices.directory(expanded);
  const loading = status === "loading";
  const connected = active ? [active, ...connections.filter((c) => c !== active)] : connections;
  const offline = profiles.filter((p) => !connections.some((c) => c.provider === p.provider));
  const visible =
    catalog?.models.filter((item) => item.model.toLowerCase().includes(query.trim().toLowerCase())) ?? [];
  const statusText = loading
    ? say("Loading models…", "正在查询模型…")
    : status === "denied"
      ? say("Access denied. Reconnect in Settings.", "无权访问，请重新连接。")
      : status === "limited"
        ? say("Rate limited. Refresh later.", "查询已限流，请稍后刷新。")
        : status === "failed"
          ? say("Refresh failed. Retry or check your connection.", "刷新失败，请重试或检查连接。")
          : expired
            ? say("List expired. Refresh to continue.", "列表已过期，请刷新。")
            : !catalog?.models.length
              ? say("No chat models available", "暂无可用的聊天模型")
              : "";
  const review =
    !!choices.missing || (active && choices.blocked(scope, active.model) && choices.status !== "loading");
  function expand(connection: Connection) {
    setQuery("");
    setExpanded(connection.session);
    void choices.refresh(connection.session);
  }
  function openMenu() {
    show();
    if (active && !choices.missing) {
      if (choices.catalog && !choices.expired && choices.status === "idle") setExpanded(active.session);
      else expand(active);
    }
  }
  useEffect(() => {
    const panel = dialog.current;
    if (!panel?.open || editing || !expanded || status !== "idle") return;
    const row = panel.querySelector<HTMLButtonElement>('[aria-checked="true"]');
    row?.scrollIntoView({ block: "nearest" });
  }, [expanded, status, catalog, dialog, editing]);
  useEffect(() => {
    const panel = dialog.current;
    if (panel?.open) {
      panel.querySelector<HTMLButtonElement>(editing ? "header .icon" : ".model-options")?.focus();
    }
  }, [editing, dialog]);
  function select(value: string, connection: Connection) {
    if (busy || statusText || !catalog) return;
    if (connection !== active || value !== selected?.model || choices.missing) {
      choices.choose(scope, { revision: catalog.revision, model: value, fast: false }, connection);
    }
    dialog.current?.close();
    focus();
  }
  function manage(provider?: string) {
    dialog.current?.close();
    void navigate(paths.models, { state: { provider } });
  }

  return (
    <>
      <button
        type="button"
        ref={trigger}
        className="model subtle model-trigger"
        title={active ? active.provider + " · " + summary : summary}
        aria-label={title + " · " + summary}
        aria-haspopup="dialog"
        disabled={!!busy}
        onClick={openMenu}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            openMenu();
          }
        }}
      >
        <ProviderIcon provider={choices.missing ?? active?.provider} />
        <span>{name}</span>
        {selected?.fast && <Zap size={13} fill="currentColor" aria-label={say("Fast mode", "加速模式")} />}
        {review && <b>{say("Review", "请核对")}</b>}
        {choices.status === "loading" ? (
          <RefreshCw size={14} className="sending" />
        ) : (
          <ChevronDown size={13} />
        )}
      </button>
      <dialog
        ref={dialog}
        className={editing ? "composer-panel model-panel" : "composer-panel model-list"}
        aria-label={editing ? optionsTitle : title}
        onClose={() => {
          setQuery("");
          setExpanded(undefined);
          setOptionsOpen(false);
        }}
        onClick={(e) => {
          if (e.target === dialog.current) dialog.current.close();
        }}
        onKeyDown={(e) => {
          if (editing || !["ArrowDown", "ArrowUp", "Home", "End", "Enter"].includes(e.key)) return;
          const input = e.target instanceof HTMLInputElement;
          if (input && (e.key === "Home" || e.key === "End")) return;
          const rows = Array.from(
            e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]:enabled'),
          );
          if (!rows.length) return;
          if (e.key === "Enter") {
            if (input) {
              e.preventDefault();
              rows[0].click();
            }
            return;
          }
          e.preventDefault();
          const i = rows.findIndex((r) => r === e.target);
          const next =
            e.key === "Home"
              ? 0
              : e.key === "End"
                ? rows.length - 1
                : e.key === "ArrowDown"
                  ? (i + 1) % rows.length
                  : i <= 0
                    ? rows.length - 1
                    : i - 1;
          rows[next].focus();
        }}
      >
        {editing && selected && entry ? (
          <ModelOptions
            key={scope + active?.session + selected.revision + selected.model}
            current={selected}
            scope={scope}
            entry={entry}
            title={optionsTitle}
            back={() => setOptionsOpen(false)}
            close={() => {
              dialog.current?.close();
              focus();
            }}
            disabled={!!busy || choices.status !== "idle" || choices.expired}
          />
        ) : (
          <div>
            <header>
              <strong>{title}</strong>
              {group && (
                <button
                  type="button"
                  className="icon"
                  disabled={loading || !!busy}
                  onClick={() => void choices.refresh(group.session)}
                  aria-label={say("Refresh models", "刷新模型列表")}
                  title={
                    say("Refresh models", "刷新模型列表") +
                    (updated ? " · " + new Date(updated).toLocaleTimeString() : "")
                  }
                >
                  <RefreshCw size={14} className={loading ? "sending" : undefined} />
                </button>
              )}
            </header>
            {optionsAvailable && (
              <button
                type="button"
                className="model-options"
                disabled={!!busy || choices.status !== "idle" || choices.expired}
                onClick={() => setOptionsOpen(true)}
              >
                <SlidersHorizontal size={15} />
                {optionsTitle}
                {!!entry.efforts.length && (
                  <small>{say("Thinking", "思考程度")} · {effort ?? say(...levels.auto)}</small>
                )}
                <ChevronRight size={14} />
              </button>
            )}
            {local.modes.state?.conversation && choices.overridden(scope) && (
              <button type="button" className="subtle" onClick={() => {
                choices.reset(scope);
                dialog.current?.close();
                focus();
              }}>
                {say("Use conversation default", "恢复会话默认模型")} · {local.modes.state.conversation.model}
              </button>
            )}
            {choices.missing && (
              <small role="status">
                {choices.missing}
                {say(
                  " is disconnected. Reconnect or select another model.",
                  " 已断开，请重新连接或选择其他模型。",
                )}
              </small>
            )}
            {connected.map((connection) => {
              const open = connection === group;
              const inUse = connection === active && !choices.missing;
              return (
                <div key={connection.session} className="provider-group">
                  <button
                    className="provider-toggle"
                    type="button"
                    aria-expanded={open}
                    onClick={() => (open ? setExpanded(undefined) : expand(connection))}
                  >
                    <ProviderIcon provider={connection.provider} />
                    <strong>{connection.provider}</strong>
                    {inUse && <span>{say("In use", "使用中")}</span>}
                    {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                  </button>
                  {open &&
                    (statusText ? (
                      <>
                        <small role="status">{statusText}</small>
                        {!isCloud(connection.provider) && status === "failed" && !catalog && (
                          <button
                            type="button"
                            className="provider-toggle"
                            disabled={!!busy}
                            onClick={() => {
                              choices.useTestedDefault(scope, connection);
                              dialog.current?.close();
                              focus();
                            }}
                          >
                            {say("Use tested model", "使用已测试的模型")} · {connection.model}
                          </button>
                        )}
                      </>
                    ) : (
                      <>
                        {catalog && catalog.models.length > 6 && (
                          <label className="filter-model">
                            <Search size={14} />
                            <input
                              type="search"
                              value={query}
                              placeholder={say("Search models", "搜索模型")}
                              aria-label={say("Search models", "搜索模型")}
                              onChange={(e) => setQuery(e.target.value)}
                            />
                          </label>
                        )}
                        <div role="menu" aria-label={connection.provider}>
                          {visible.map((m) => {
                            const checked = inUse && selected?.model === m.model;
                            return (
                              <button
                                type="button"
                                role="menuitemradio"
                                key={m.model}
                                aria-checked={checked}
                                disabled={!!busy}
                                onClick={() => select(m.model, connection)}
                              >
                                <ProviderIcon provider={connection.provider} size={14} />
                                <span>{m.model}</span>
                                {checked && <Check size={15} />}
                              </button>
                            );
                          })}
                          {!visible.length && <small>{say("No matches", "没有匹配的模型")}</small>}
                        </div>
                      </>
                    ))}
                </div>
              );
            })}
            {offline.map((profile) => (
              <button
                type="button"
                className="provider-toggle"
                key={profile.provider}
                onClick={() => manage(profile.provider)}
              >
                <ProviderIcon provider={profile.provider} />
                <strong>{profile.provider}</strong>
                <span>{say("Reconnect", "重新连接")}</span>
                <ChevronRight size={14} />
              </button>
            ))}
            {(current?.fast || current?.effort) && (
              <small>
                {say("Switching resets thinking and fast mode", "切换后恢复自动思考并关闭加速")}
              </small>
            )}
            <footer>
              <button type="button" onClick={() => manage()}>
                <Settings2 size={15} />
                {active ? say("Manage providers…", "管理服务商…") : say("Connect a model…", "连接模型…")}
              </button>
            </footer>
          </div>
        )}
      </dialog>
    </>
  );
}

function ModelOptions({
  scope,
  current,
  entry,
  title,
  back,
  close,
  disabled,
}: {
  scope: string;
  current: Selection;
  entry: ModelEntry;
  title: string;
  back: () => void;
  close: () => void;
  disabled: boolean;
}) {
  const { local, say, maxTokens: limit, setMaxTokens } = useDesk();
  const [maxTokens, setLimit] = useState(() => local.choices.inherited(scope)?.max_tokens ?? limit);
  const [draft, setDraft] = useState(current);
  const presets = new Set<number>(TOKEN_PRESETS);
  if (maxTokens !== "unlimited") presets.add(maxTokens);
  const tokenOptions = Array.from(presets)
    .sort((a, b) => a - b)
    .map((n) => ({ value: String(n), label: `${n.toLocaleString()} tokens` }));
  const canApply = !disabled && (!draft.fast || draft.confirmed_model === draft.model);
  return (
    <div>
      <header>
        <strong>{title}</strong>
        <button type="button" className="icon" aria-label={say("Close", "关闭")} onClick={close}>
          <X size={16} />
        </button>
      </header>
      <small>{current.model}</small>
      {!!entry.efforts.length ? (
        <label>
          {say("Thinking", "思考程度")}
          <Select
            size="compact"
            ariaLabel={say("Thinking", "思考程度")}
            value={draft.effort ?? "auto"}
            options={[
              { value: "auto", label: say(...levels.auto) },
              ...entry.efforts.map((value) => ({ value, label: say(...levels[value]) })),
            ]}
            onChange={(val) =>
              setDraft({
                ...draft,
                effort: entry.efforts.find((value) => value === val),
              })
            }
          />
        </label>
      ) : (
        <small>{say("Uses the model’s default thinking.", "此模型沿用默认思考设置。")}</small>
      )}
      <label>
        {say("Max output", "输出上限")}
        <Select
          size="compact"
          ariaLabel={say("Max output", "输出上限")}
          value={String(maxTokens)}
          options={[...tokenOptions, { value: "unlimited", label: say("Unlimited", "无限制") }]}
          onChange={(val) => setLimit(val === "unlimited" ? val : Number(val))}
        />
      </label>
      {entry.fast && (
        <label>
          <span>
            <Zap size={15} />
            {say("Fast mode", "加速模式")}
          </span>
          <input
            type="checkbox"
            checked={draft.fast}
            onChange={(e) =>
              setDraft({ ...draft, fast: e.target.checked, confirmed_model: undefined })
            }
          />
        </label>
      )}
      {draft.fast && (
        <label className="cost-consent">
          <input
            type="checkbox"
            checked={draft.confirmed_model === draft.model}
            onChange={(e) =>
              setDraft({ ...draft, confirmed_model: e.target.checked ? draft.model : undefined })
            }
          />
          {say(
            "I accept extra charges for this model in this chat. Standard service may apply if busy.",
            "我同意此会话使用该模型加速可能产生的额外费用。繁忙时可能回落到标准档。",
          )}
        </label>
      )}
      <footer>
        <button type="button" className="subtle" onClick={back}>
          {say("Cancel", "取消")}
        </button>
        <button
          type="button"
          className="primary"
          disabled={!canApply}
          onClick={() => {
            if (!canApply) return;
            setMaxTokens(maxTokens);
            local.choices.choose(scope, draft);
            close();
          }}
        >
          {say("Apply to chat", "应用到当前会话")}
        </button>
      </footer>
    </div>
  );
}

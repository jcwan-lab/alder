import { useEffect, useId, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { MessageCircle, Moon } from "lucide-react";
import { useDesk } from "../../app/Workspace";
import { Select } from "../../components/Select";
import { levels } from "../../core/effort";
import type { Effort } from "../../core/ipc/chat";
import { FeishuPolling } from "./FeishuPolling";
import { DEFAULT_OUTPUT_TOKENS, type Limit } from "../../core/tokenLimit";
import type { ModeState } from "../../core/ipc/coordinator";
import { binding, type Binding } from "../../core/ipc/desk";
import { backgroundProjects, maxBackgroundProjects } from "../../core/preview/backgroundProjects";

export const statuses = {
  failed: ["Model error · check and re-enable", "模型异常 · 核对后重新启用"],
  off: ["Off", "已关闭"],
  ready: ["Ready", "已启用"],
  refresh: ["Refresh model list", "需刷新模型列表"],
  reconnect: ["Reconnect and enable again", "重新连接后再启用"],
  unauthorized: ["Review project access", "需重新核对项目授权"],
  exhausted: ["Daily limit reached", "当日额度不足"],
} as const;
export function ModeSettings() {
  const {
    local: { modes, connections, choices },
    say,
  } = useDesk();
  const state = modes.state;
  const sessionKey = connections
    .map((c) => {
      const d = choices.directory(c.session);
      return [c.session, d.catalog?.revision, d.status, d.expired].join("/");
    })
    .join(",");
  useEffect(modes.refresh, [sessionKey, modes.refresh]);
  if (modes.failed)
    return (
      <p role="alert">
        {say("Could not read defaults.", "读取默认配置失败。")}
        <button className="subtle" onClick={modes.refresh}>
          {say("Retry", "重试")}
        </button>
      </p>
    );
  if (!state) return null;
  return (
    <section className="mode-settings">
      <ModeForm state={state} key={"chat" + state.chat_revision} />
      <ModeForm background state={state} key={"bg" + state.background_revision} />
    </section>
  );
}

function ModeForm({ state, background = false }: { state: ModeState; background?: boolean }) {
  const {
    local: { modes, choices, connections },
    say,
    projects,
    maxTokens,
  } = useDesk();
  const saved = background ? state.background : state.conversation;
  const [provider, setProvider] = useState(saved?.provider ?? "");
  const connection =
    connections.find((c) => c.provider === provider) ?? (!provider ? connections[0] : undefined);
  const directory = choices.directory(connection?.session);
  const [model, setModel] = useState(saved?.model ?? "");
  const [effort, setEffort] = useState<Effort | "auto">(saved?.effort ?? "auto");
  const [limit, setLimit] = useState(() => limitDraft(
    saved?.max_tokens ?? (background ? 512 : maxTokens),
    background ? 512 : (maxTokens === "unlimited" ? DEFAULT_OUTPUT_TOKENS : maxTokens),
  ));
  function usage(used: number, maximum: Limit, unit: string) {
    return maximum === "unlimited"
      ? `${used} ${unit}` + say(" (unlimited)", "（无限制）")
      : `${used} / ${maximum} ${unit}`;
  }
  const [calls, setCalls] = useState(() => limitDraft(state.budget.calls, 20));
  const [tokens, setTokens] = useState(() => limitDraft(state.budget.tokens, 50000));
  const [draft, setApproved] = useState<string[]>();
  const approved = draft ?? backgroundProjects(state, projects);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const selected = directory.catalog?.models.find((m) => m.model === (model || connection?.model));
  const allowed = projects.map(binding).filter((p): p is Binding => !!p && approved.includes(p.project_id));
  const ready = directory.status === "idle" && !directory.expired;
  const revision = background ? state.background_revision : state.chat_revision;
  const title = background ? say("Background workflow", "常驻模式") : say("Conversation default", "默认会话");
  const section = useRef<HTMLElement>(null);
  const { hash } = useLocation();
  useEffect(() => {
    if (background && hash === "#background") section.current?.scrollIntoView({ block: "start" });
  }, [background, hash]);
  async function save(disable = false) {
    setBusy(true);
    setError(false);
    try {
      if (disable) await modes.request({ op: "disable", revision });
      else if (connection && selected && directory.catalog) {
        const target = {
          session: connection.session,
          catalog: directory.catalog.revision,
          model: selected.model,
          effort: selected.efforts.find((e) => e === effort),
          max_tokens: limitValue(limit),
          revision,
        };
        await modes.request(
          background
            ? {
                ...target,
                op: "background",
                profile: connection.usesProfile ? connection.model : undefined,
                projects: allowed,
                budget: { calls: limitValue(calls), tokens: limitValue(tokens) },
              }
            : { ...target, op: "conversation" },
        );
      }
    } catch {
      setError(true);
      modes.refresh();
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="mode-section" aria-label={title} ref={section}>
      <h3>
        {background ? <Moon size={16} /> : <MessageCircle size={16} />}
        {title}
        {background && (
          <small className="tag" data-connected={state.status === "ready"}>
            {say(statuses[state.status][0], statuses[state.status][1])}
          </small>
        )}
      </h3>
      <p>
        {saved
          ? [
              saved.provider,
              saved.model,
              say(...levels[saved.effort ?? "auto"]),
              saved.max_tokens === "unlimited" ? say("Unlimited output", "输出无限制") : saved.max_tokens + " tokens",
            ].join(" · ")
          : background
            ? say("No background model selected.", "尚未选择常驻模型。")
            : say("Uses a connected model until you save a default.", "保存默认值前沿用当前连接的模型。")}
      </p>
      {background && saved && (
        <p>
          {say("Today’s reservations", "今日已预留")} ·{" "}
          {usage(state.used_calls, state.budget.calls, say("calls", "次"))} ·{" "}
          {usage(state.used_tokens, state.budget.tokens, "tokens")}
          {(state.status !== "off" || state.resume) && (
            <button className="subtle" disabled={busy} onClick={() => void save(true)}>
              {say("Turn off", "关闭常驻")}
            </button>
          )}
        </p>
      )}
      {background && <p>{say(
        "Saved drafts remain available when Feishu reception stops. Removing a project from the authorized scope blocks references to its Feishu workflows.",
        "停止飞书接收后仍可引用本机已完成的草稿。移除项目授权后，该项目的飞书工作流将无法引用。",
      )}</p>}
      {background && <FeishuPolling />}
      {background && modes.restoring && <p role="status">{say("Restoring background settings…", "正在恢复常驻设置…")}</p>}
      {background && modes.restoreIssue === "model" && state.resume && state.status === "off" &&
        <p role="alert">{say("Verify the saved connection and authorized projects to enable again.", "自动恢复失败，请核对已保存的连接和授权项目后重新启用。")}</p>}
      {background && saved && state.status !== "off" && <p>{state.resume
        ? say("Restores on launch after verifying the saved connection, projects and Feishu account.",
          "启动时会核对已保存的连接、项目和飞书账号，恢复上次开启的功能。")
        : say("Temporary connection. Save the provider and enable again to restore on launch.",
          "当前连接为临时连接。保存服务商连接后重新启用，即可在启动时恢复。")}</p>}
      {!connections.length ? (
        <p>{say("Connect a provider above to configure this mode.", "请先在上方连接服务商。")}</p>
      ) : (
        <details open={!saved || (background && hash === "#background")}>
          <summary>
            {say("Configure", "配置")} · {title}
          </summary>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            <div className="mode-fields">
              <label>
                {say("Connection", "连接")}
                <Select
                  value={connection?.provider ?? ""}
                  options={connections.map((c) => ({ value: c.provider, label: c.provider }))}
                  placeholder={say("Select a connection", "选择连接")}
                  onChange={(v) => {
                    setProvider(v);
                    setModel("");
                    setEffort("auto");
                  }}
                />
              </label>
              <label>
                {say("Model", "模型")}
                <Select
                  value={selected?.model ?? ""}
                  options={(directory.catalog?.models ?? []).map((m) => ({ value: m.model, label: m.model }))}
                  placeholder={say("Select model", "选择型号")}
                  disabled={!ready || !directory.catalog}
                  onChange={(v) => {
                    setModel(v);
                    setEffort("auto");
                  }}
                />
              </label>
            </div>
            {connection && (
              <button
                type="button"
                className="subtle"
                disabled={directory.status === "loading"}
                onClick={() => void choices.refresh(connection.session)}
              >
                {ready && directory.catalog
                  ? say("Refresh models", "刷新模型列表")
                  : say("Load available models", "获取可用模型")}
              </button>
            )}
            <div className="mode-fields">
              <label>
                {say("Thinking", "思考档位")}
                <Select
                  value={effort}
                  options={["auto" as const, ...(selected?.efforts ?? [])].map((v) => ({
                    value: v,
                    label: say(...levels[v]),
                  }))}
                  disabled={!selected?.efforts.length && effort === "auto"}
                  onChange={(v) => setEffort(selected?.efforts.find((e) => e === v) ?? "auto")}
                />
              </label>
              <LimitField title={say("Output limit per call", "每次输出上限") + " · tokens"} value={limit}
                min={256} max={background ? 4096 : 16384} onChange={setLimit} />
            </div>
            {limit.unlimited && (
              <p role="note">
                {say("The provider sets the output limit. Charges may increase.",
                  "每次输出上限由模型服务商决定，费用可能增加。")}
                {background && say(
                  " ALDER reserves 4,096 tokens for output per call. Actual usage may exceed this estimate.",
                  "常驻模式每次按 4,096 个输出 Token 预留额度，实际用量可能更高。",
                )}
              </p>
            )}
            {background && (
              <>
                <div className="mode-fields">
                  <LimitField title={say("Daily calls", "每日调用上限")} value={calls}
                    min={1} max={1000} onChange={setCalls} />
                  <LimitField title={say("Daily token budget", "每日 Token 预算")} value={tokens}
                    min={512} max={5000000} onChange={setTokens} />
                </div>
                {(calls.unlimited || tokens.unlimited) && (
                  <p role="note">
                    {say(
                      "Unlimited removes the selected daily cap. Provider limits and charges still apply.",
                      "勾选后，ALDER 不再限制对应的每日用量。服务商的配额和计费规则仍然适用。",
                    )}
                  </p>
                )}
                <fieldset>
                  <legend>{say("Authorized projects · up to 12", "授权项目 · 最多 12 个")}</legend>
                  {projects.filter(p => p.revision).length > maxBackgroundProjects && (
                    <small>{say("Choose up to 12 projects.", "项目超过 12 个，请手动选择最多 12 个。")}</small>
                  )}
                  {!projects.some((p) => p.revision) && (
                    <small>{say("Create a project first.", "请先创建项目。")}</small>
                  )}
                  {projects
                    .filter((p) => p.revision)
                    .map((p) => (
                      <label key={p.id}>
                        <input
                          type="checkbox"
                          checked={approved.includes(p.id)}
                          disabled={!approved.includes(p.id) && allowed.length >= maxBackgroundProjects}
                          onChange={(e) =>
                            setApproved(
                              e.target.checked ? [...approved, p.id] : approved.filter((id) => id !== p.id),
                            )
                          }
                        />
                        {p.name} · {p.id.slice(0, 6)}
                      </label>
                    ))}
                </fieldset>
              </>
            )}
            {!background && (
              <p>{say("Explicit choices in a chat take priority.", "会话内手动选择的模型优先。")}</p>
            )}
            {connection && (
              <p className="mode-destination">
                {selected?.model} · {connection.endpoint}
              </p>
            )}
            <button
              type="submit"
              className="primary"
              disabled={
                busy ||
                !selected ||
                !ready ||
                (background && !allowed.length) ||
                (effort !== "auto" && !selected.efforts.includes(effort))
              }
            >
              {background
                ? say("Save and enable", "保存并启用")
                : say("Save conversation default", "保存会话默认值")}
            </button>
          </form>
        </details>
      )}
      {error && (
        <p role="alert">
          {say(
            "Settings changed or expired. Check the connection, model list and projects.",
            "配置已变更或失效，请核对连接、模型列表和项目。",
          )}
        </p>
      )}
    </section>
  );
}

type LimitDraft = { amount: string; unlimited: boolean };

function limitDraft(value: Limit, fallback: number): LimitDraft {
  return { amount: String(value === "unlimited" ? fallback : value), unlimited: value === "unlimited" };
}

function limitValue(draft: LimitDraft): Limit {
  return draft.unlimited ? "unlimited" : Number(draft.amount);
}

function LimitField({ title, value, min, max, onChange }: {
  title: string;
  value: LimitDraft;
  min: number;
  max: number;
  onChange: (draft: LimitDraft) => void;
}) {
  const id = useId();
  const { say } = useDesk();
  const unlimited = say("Unlimited", "无限制");
  return (
    <div className="field-group daily-limit">
      <div>
        <label htmlFor={id}>{title}</label>
        <label>
          <input
            type="checkbox"
            aria-label={title + " · " + unlimited}
            checked={value.unlimited}
            onChange={e => onChange({ ...value, unlimited: e.target.checked })}
          />
          {unlimited}
        </label>
      </div>
      <input
        id={id}
        required={!value.unlimited}
        disabled={value.unlimited}
        type="number"
        min={min}
        max={max}
        placeholder={value.unlimited ? unlimited : undefined}
        value={value.unlimited ? "" : value.amount}
        onChange={e => onChange({ ...value, amount: e.target.value })}
      />
    </div>
  );
}

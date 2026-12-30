import { ModeSettings } from "./ModeSettings";
import { levels } from "../../core/effort";
import type { Effort } from "../../core/ipc/chat";
import { useEffect, useRef, useState } from "react";
import { forgetProfile, importProfile, saveDefaultEffort, type SavedProfile } from "../../core/ipc/chat";
import { ArrowRight, CheckCircle2, Plug, KeyRound, Plus } from "lucide-react";
import { ProviderIcon } from "../../components/ProviderIcon";
import { ProviderSelect } from "../../components/ProviderSelect";
import { Select } from "../../components/Select";
import { Link, useLocation } from "react-router-dom";
import { useDesk } from "../../app/Workspace";
import { paths } from "../../app/navigation/paths";
import { desktop } from "../../core/ipc/sample";
import "./providers.css";
import {
  providers,
  isCloud,
  matchesProfile,
  providerDefaults,
  validateDestination,
} from "../../core/localModel";
import {
  MAX_OUTPUT_TOKENS,
  MIN_OUTPUT_TOKENS,
  TOKEN_PRESETS,
  clampOutputTokens,
} from "../../core/tokenLimit";

export function ModelSettings() {
  const { say, label, modelDraft, setModelDraft, maxTokens, setMaxTokens, local } = useDesk();
  const [tokenInput, setTokenInput] = useState(String(maxTokens));
  useEffect(() => {
    setTokenInput(String(maxTokens));
  }, [maxTokens]);
  const {
    busy,
    configure,
    problem,
    connections,
    profiles,
    setProfiles,
    loadingProfiles,
    storageError,
    setStorageError,
  } = local;
  const { state } = useLocation();
  const active = connections.find((c) => c.provider === modelDraft.provider);
  const directory = local.choices.directory(active?.session);
  const saved = profiles.find((c) => c.provider === modelDraft.provider);
  const [pending, setLoading] = useState(false);
  const loading = pending || loadingProfiles;
  const registered = [
    ...connections,
    ...profiles.filter((p) => !connections.some((c) => c.provider === p.provider)),
  ];
  const available = providers.find((name) => !registered.some((p) => p.provider === name));
  const [migration, setMigration] = useState<"idle" | "empty" | "failed" | "done">("idle");
  const [effortError, setEffortError] = useState(false);
  const [cloudConsent, setCloudConsent] = useState(false);
  const [remember, setRemember] = useState(false);
  const [replaceKey, setReplaceKey] = useState(false);
  const [confirmForget, setConfirmForget] = useState(false);
  const keyInput = useRef<HTMLInputElement>(null);

  function selectProvider(name: string) {
    const { provider, endpoint, model } =
      registered.find((p) => p.provider === name) ?? providerDefaults(name);
    if (keyInput.current) keyInput.current.value = "";
    setModelDraft({ provider, endpoint, model });
    setCloudConsent(false);
    setReplaceKey(false);
    setRemember(false);
    setConfirmForget(false);
    setEffortError(false);
    setMigration("idle");
  }
  const initialized = useRef(false);
  useEffect(() => {
    if (loadingProfiles || initialized.current) return;
    initialized.current = true;
    const requested =
      registered.find((p) => p.provider === (state?.provider ?? local.choices.missing)) ??
      local.active ??
      profiles[0];
    if (requested) selectProvider(requested.provider);
  }, [loadingProfiles]);
  function saveProfile(profile: SavedProfile) {
    setProfiles((old) => [profile, ...old.filter((item) => item.provider !== profile.provider)]);
  }

  async function importLegacy() {
    setLoading(true);
    setMigration("idle");
    try {
      const profile = await importProfile();
      if (!profile) {
        setMigration("empty");
        return;
      }
      if (keyInput.current) keyInput.current.value = "";
      const { provider, endpoint, model } = profile;
      saveProfile(profile);
      setModelDraft({ provider, endpoint, model });
      setReplaceKey(false);
      setCloudConsent(false);
      setRemember(false);
      setMigration("done");
    } catch {
      setMigration("failed");
    } finally {
      setLoading(false);
    }
  }

  async function updateEffort(effort?: Effort) {
    setEffortError(false);
    if (active?.usesProfile) {
      setLoading(true);
      const { provider, endpoint, model } = active;
      try {
        await saveDefaultEffort({ provider, endpoint, model }, effort);
        if (saved) saveProfile({ ...saved, effort });
      } catch {
        setEffortError(true);
        return;
      } finally {
        setLoading(false);
      }
    }
    local.choices.setDefaultEffort(effort, active?.session);
  }

  async function forget() {
    setLoading(true);
    try {
      await forgetProfile(provider);
      setMigration("idle");
      setProfiles((old) => old.filter((p) => p.provider !== provider));
      setCloudConsent(false);
      setRemember(false);
      setReplaceKey(false);
      setStorageError(false);
      setModelDraft(providerDefaults(provider));
    } catch {
      setStorageError(true);
    } finally {
      setLoading(false);
      setConfirmForget(false);
    }
  }

  const endpoint = modelDraft.endpoint.trim();
  const model = modelDraft.model.trim();
  const provider = modelDraft.provider;
  const cloud = isCloud(provider);
  const destination = { endpoint, model, provider: modelDraft.provider };
  const { validName, validEndpoint } = validateDestination(destination);
  const reusable = saved?.has_key && matchesProfile(destination, saved);
  const useSaved = !!reusable && !replaceKey;
  const locked = !!busy || loading;
  const defaultEntry = directory.catalog?.models.find((item) => item.model === active?.model);

  async function submit() {
    if (!desktop || locked || !validName || !validEndpoint) return;
    const key = keyInput.current?.value.trim();
    if (cloud && (!cloudConsent || (!useSaved && !key))) return;
    if (keyInput.current) keyInput.current.value = "";
    setMigration("idle");
    const connected = await configure(
      {
        ...destination,
        cloud_consent: cloud && cloudConsent,
        api_key: useSaved ? undefined : key || undefined,
        use_saved: useSaved,
        remember: remember && !useSaved,
      },
      useSaved ? saved?.effort : undefined,
    );
    if (connected) {
      setCloudConsent(false);
      if (remember && !useSaved) {
        saveProfile({ ...destination, has_key: !!key });
        setStorageError(false);
      }
      setRemember(false);
      setReplaceKey(false);
      setConfirmForget(false);
    }
  }

  return (
    <section className="card settings">
      <h2>
        {say("Model connection", "模型连接")}
        <small className="tag" data-connected={connections.length > 0}>
          {connections.length
            ? connections.length + say(" connected", " 个已连接")
            : say("Demo mode", "演示模式")}
        </small>
      </h2>
      <p>
        {desktop
          ? say(
              "The connection test sends a fixed greeting. Chat sends your message, eligible recent turns and selected references. If you enable folder search, the model may also receive project notes, filenames and excerpts. With local saving on, the default model can make an extra request after the first reply to title the chat from your first question. Memory suggestions require separate permission to use the model.",
              "连接测试会发送一条固定问候。聊天会发送新消息、可复用的近期问答与勾选的参考资料。开启项目目录只读检索后，还可能发送项目背景、相对文件名和相关片段。开启本机保存后，首轮回复完成时会额外调用一次默认模型，根据首问生成会话标题。记忆建议需单独授权才会调用模型。",
            )
          : say(
              "Open the desktop app to connect a model. Browser preview stays in demo mode.",
              "请在桌面应用中连接模型。浏览器预览仅提供演示模式。",
            )}
      </p>
      {desktop && registered.length > 0 && (
        <div className="provider-strip" aria-label={say("Providers", "服务商")}>
          {registered.map((item) => (
            <button
              key={item.provider}
              type="button"
              disabled={locked}
              aria-pressed={item.provider === provider}
              onClick={() => selectProvider(item.provider)}
            >
              <ProviderIcon provider={item.provider} size={22} />
              <span>
                <strong>{item.provider}</strong>
                <small>
                  {"session" in item
                    ? say("Connected", "已连接")
                    : say("Saved · reconnect", "已保存 · 连接")}{" "}
                  · {item.model}
                </small>
              </span>
            </button>
          ))}
          {available && (
            <button type="button" disabled={locked} onClick={() => selectProvider(available)}>
              <Plus size={15} /> {say("Add provider", "添加服务商")}
            </button>
          )}
        </div>
      )}
      {active ? (
        <>
          <div className="row connected-model">
            <strong>
              <CheckCircle2 size={15} /> {active.model}
            </strong>
            <span>{active.endpoint}</span>
          </div>
          {!local.modes.state?.conversation && defaultEntry && defaultEntry.efforts.length > 0 && (
            <label className="profile-choice default-effort">
              {active.usesProfile
                ? say("Default thinking for new chats", "新会话默认思考程度")
                : say("Thinking for new chats until disconnect", "新会话默认思考程度（断开后重置）")}
              <Select
                size="compact"
                ariaLabel={say("Default thinking for new chats", "新会话默认思考程度")}
                value={
                  directory.defaultEffort && defaultEntry.efforts.includes(directory.defaultEffort)
                    ? directory.defaultEffort
                    : ""
                }
                disabled={locked || directory.expired}
                options={[
                  { value: "", label: say(...levels.auto) },
                  ...defaultEntry.efforts.map((e) => ({ value: e, label: say(...levels[e]) })),
                ]}
                onChange={(val) =>
                  void updateEffort(defaultEntry.efforts.find((item) => item === val))
                }
              />
            </label>
          )}
          {effortError && (
            <small role="alert">
              {say("Could not save the thinking level.", "未能保存默认思考程度。")}
            </small>
          )}
          <p>
            {say(
              "Disconnecting clears only this provider’s in-memory chat context. Saved history stays on this Mac after a restart.",
              "断开仅清除此服务商的临时会话上下文，其他连接不受影响。已保存在本机的问答可在重启后恢复。",
            )}
          </p>
          <div className="model-actions">
            <button
              className="secondary"
              disabled={locked}
              onClick={() => void configure(undefined, undefined, active)}
            >
              {say("Disconnect", "断开连接")}
            </button>
            <Link className="subtle" to={paths.workspaces}>
              {say("Projects", "项目")} <ArrowRight size={15} />
            </Link>
          </div>
        </>
      ) : (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          {desktop && !profiles.length && !storageError && !loading && (
            <div className="legacy-profile">
              <button
                type="button"
                className="subtle"
                disabled={locked}
                onClick={() => void importLegacy()}
              >
                <KeyRound size={14} />
                {say("Import previous settings", "导入旧版配置")}
              </button>
              <small role="status">
                {migration === "empty"
                  ? say("No previous settings found.", "未找到旧版配置。")
                  : migration === "failed"
                    ? say(
                        "Import failed. Check Keychain access or enter a new key.",
                        "导入失败，请核对钥匙串权限或重新填写密钥。",
                      )
                    : say(
                        "Reads Keychain once without connecting.",
                        "仅在导入时读取旧钥匙串记录，不连接模型。",
                      )}
              </small>
            </div>
          )}
          {migration === "done" && (
            <small role="status">
              {say(
                "Imported. Review your settings before connecting.",
                "导入成功。核对配置后可测试连接。",
              )}
            </small>
          )}
          <div className="field-group">
            <span className="field-label" id="provider-select-label">
              {say("Provider", "服务商")}
            </span>
            <ProviderSelect
              value={provider}
              options={providers}
              disabled={locked}
              onChange={selectProvider}
              say={say}
              labelId="provider-select-label"
            />
          </div>
          <label>
            {say("Endpoint", "服务地址")}
            <input
              type="url"
              disabled={locked}
              readOnly={cloud}
              maxLength={cloud ? undefined : 48}
              value={modelDraft.endpoint}
              onChange={(e) => setModelDraft({ ...modelDraft, endpoint: e.target.value })}
            />
          </label>
          <small>
            {cloud
              ? say(
                  provider + " cloud API · Fixed HTTPS endpoint. Requests may incur charges.",
                  provider + " 云端 API · 官方 HTTPS 地址不可修改，调用可能产生费用。",
                )
              : validEndpoint
                ? say(
                    "Loopback only. Use a trusted local model server that does not forward messages.",
                    "仅支持回环地址。请使用可信且不会转发消息的本机模型服务。",
                  )
                : say(
                    "Use http://127.0.0.1:port or localhost, port 1024–65535, optionally ending in /v1.",
                    "使用 http://127.0.0.1:端口 或 localhost，端口 1024–65535，可加 /v1。",
                  )}
          </small>
          <label>
            {say("Model ID", "模型标识")}
            <input
              disabled={locked}
              maxLength={128}
              placeholder={
                cloud
                  ? providerDefaults(provider).model
                  : say("Installed model name", "本机已安装的模型名")
              }
              value={modelDraft.model}
              onChange={(e) => setModelDraft({ ...modelDraft, model: e.target.value })}
            />
          </label>
          {model && !validName && (
            <small role="alert">
              {cloud
                ? say("Check the model ID for " + provider + ".", "请核对 " + provider + " 模型标识。")
                : say(
                    "Enter a local model ID without spaces or cloud tags.",
                    "请输入本机模型标识，不含空格或云端标签。",
                  )}
            </small>
          )}
          {desktop && (
            <>
              {reusable && (
                <label className="profile-choice">
                  <input
                    type="checkbox"
                    disabled={locked}
                    checked={useSaved}
                    onChange={(e) => setReplaceKey(!e.target.checked)}
                  />
                  {say("Use saved key ••••••••", "使用已保存的密钥 ••••••••")}
                </label>
              )}
              {!useSaved && (
                <>
                  <label>
                    {cloud
                      ? provider + say(" API key", " API 密钥")
                      : say("API key (optional)", "API 密钥（可选）")}
                    <input
                      key={JSON.stringify(destination)}
                      ref={keyInput}
                      type="password"
                      required={cloud}
                      autoComplete="off"
                      spellCheck={false}
                      disabled={locked}
                      maxLength={2048}
                      placeholder={
                        cloud
                          ? say("Enter your API key", "填写 API 密钥")
                          : say("Leave blank for a keyless server", "免密钥服务可留空")
                      }
                    />
                  </label>
                  <label className="profile-choice">
                    <input
                      type="checkbox"
                      checked={remember}
                      disabled={locked || storageError}
                      onChange={(event) => setRemember(event.target.checked)}
                    />
                    {saved
                      ? say(
                          "Replace saved settings and key after testing",
                          "测试通过后替换已保存的配置与密钥",
                        )
                      : say(
                          "Save settings on this Mac and keep the key in Keychain",
                          "配置保存在本机，密钥存入钥匙串",
                        )}
                  </label>
                </>
              )}
            </>
          )}
          {desktop && (
            <>
              {cloud && (
                <label className="profile-choice">
                  <input
                    type="checkbox"
                    required
                    checked={cloudConsent}
                    disabled={locked}
                    onChange={(e) => setCloudConsent(e.target.checked)}
                  />
                  {say(
                    "I agree to send the test greeting, chat and selected content to " +
                      provider +
                      " and fetch its model list.",
                    "我同意将测试问候、聊天和主动选择的内容发送到 " + provider + "，并查询模型列表。",
                  )}
                </label>
              )}
              <div className="model-actions">
                <button
                  className="primary"
                  disabled={locked || !validName || !validEndpoint || (cloud && !cloudConsent)}
                >
                  <Plug size={16} />
                  {busy === "connect"
                    ? say("Testing…", "正在测试…")
                    : say("Test and use model", "测试并启用模型")}
                </button>
              </div>
            </>
          )}
        </form>
      )}
      {storageError && (
        <p role="alert">
          {say(
            "Could not access saved settings. You can still use a temporary connection.",
            "无法访问已保存的配置，仍可使用临时连接。",
          )}
        </p>
      )}
      {saved && !active && (
        <div className="row">
          <span>
            {say("Saved on this Mac", "已存于此 Mac")} · {saved.model}
          </span>
          {confirmForget ? (
            <>
              <button className="secondary" disabled={locked} onClick={() => void forget()}>
                {say("Delete settings and key", "确认删除配置与密钥")}
              </button>
              <button className="subtle" onClick={() => setConfirmForget(false)}>
                {say("Cancel", "取消")}
              </button>
            </>
          ) : (
            <button className="subtle" disabled={locked} onClick={() => setConfirmForget(true)}>
              {say("Forget", "移除保存的配置")}
            </button>
          )}
        </div>
      )}
      {problem && <p role="alert">{label(problem)}</p>}
      {desktop && <ModeSettings />}
      {(!desktop || (!connections.length && !local.modes.state?.conversation)) && <div className="token-limit-box">
        <div className="token-limit-head">
          <div>
            <strong>{say("Max output tokens per reply", "单轮最大输出 Token 上限")}</strong>
            <small>
              {say(
                `Allowed range: ${MIN_OUTPUT_TOKENS}–${MAX_OUTPUT_TOKENS.toLocaleString()} tokens. Thinking models (such as Gemini 2.5/3) also count internal reasoning toward this limit.`,
                `可设范围：${MIN_OUTPUT_TOKENS}–${MAX_OUTPUT_TOKENS.toLocaleString()} tokens。思考模型（如 Gemini 2.5/3）的内部推理也会占用该上限。`,
              )}
            </small>
          </div>
          <input
            type="number"
            className="token-limit-input"
            aria-label={say("Max output tokens per reply", "单轮最大输出 Token 上限")}
            min={MIN_OUTPUT_TOKENS}
            max={MAX_OUTPUT_TOKENS}
            step={256}
            disabled={maxTokens === "unlimited"}
            placeholder={say("Unlimited", "无限制")}
            value={maxTokens === "unlimited" ? "" : tokenInput}
            onChange={(e) => {
              setTokenInput(e.target.value);
              const parsed = Number(e.target.value);
              if (Number.isFinite(parsed) && parsed >= MIN_OUTPUT_TOKENS && parsed <= MAX_OUTPUT_TOKENS) {
                setMaxTokens(parsed);
              }
            }}
            onBlur={() => {
              const clamped = clampOutputTokens(Number(tokenInput));
              setMaxTokens(clamped);
              setTokenInput(String(clamped));
            }}
          />
        </div>
        <div className="token-presets" role="group" aria-label={say("Preset limits", "常用上限")}>
          <button
            type="button"
            className="subtle"
            aria-pressed={maxTokens === "unlimited"}
            onClick={() => setMaxTokens("unlimited")}
          >
            {say("Unlimited", "无限制")}
          </button>
          {TOKEN_PRESETS.map((preset) => (
            <button
              key={preset}
              type="button"
              className="subtle"
              aria-pressed={maxTokens === preset}
              onClick={() => {
                setMaxTokens(preset);
                setTokenInput(String(preset));
              }}
            >
              {preset.toLocaleString()}
            </button>
          ))}
        </div>
      </div>}
    </section>
  );
}

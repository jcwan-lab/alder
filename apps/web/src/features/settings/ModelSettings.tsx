import { useEffect, useRef, useState } from "react";
import { forgetProfile, readProfile, type SavedProfile } from "../../core/ipc/chat";
import { ArrowRight, CheckCircle2, Plug } from "lucide-react";
import { Link } from "react-router-dom";
import { useDesk } from "../../app/Workspace";
import { paths } from "../../app/navigation/paths";
import { desktop } from "../../core/ipc/sample";
import { matchesProfile, validLocalEndpoint, validLocalModel } from "../../core/localModel";

export function ModelSettings() {
  const { say, label, modelDraft, setModelDraft, local } = useDesk();
  const { active, busy, configure, problem } = local;
  const [saved, setSaved] = useState<SavedProfile | null>(null);
  const [loading, setLoading] = useState(desktop);
  const [storageError, setStorageError] = useState(false);
  const [remember, setRemember] = useState(false);
  const [replaceKey, setReplaceKey] = useState(false);
  const [confirmForget, setConfirmForget] = useState(false);
  const keyInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!desktop) return;
    let mounted = true;
    readProfile().then((profile) => {
      if (!mounted || !profile) return;
      setSaved(profile);
      const { endpoint, model, provider } = profile;
      setModelDraft({ endpoint, model, provider });
    }, () => { if (mounted) setStorageError(true); })
      .finally(() => { if (mounted) setLoading(false); });
    return () => { mounted = false; };
  }, [setModelDraft]);

  async function forget() {
    setLoading(true);
    try {
      await forgetProfile();
      setSaved(null);
      setRemember(false);
      setReplaceKey(false);
      setStorageError(false);
      setModelDraft({ provider: "Ollama", endpoint: "http://localhost:11434", model: "" });
    } catch {
      setStorageError(true);
    } finally {
      setLoading(false);
      setConfirmForget(false);
    }
  }

  const endpoint = modelDraft.endpoint.trim();
  const model = modelDraft.model.trim();
  const validEndpoint = validLocalEndpoint(endpoint);
  const validName = validLocalModel(model);
  const destination = { endpoint, model, provider: modelDraft.provider };
  const reusable = saved?.has_key && matchesProfile(destination, saved);
  const useSaved = !!reusable && !replaceKey;
  const locked = !!busy || loading;

  async function submit() {
    if (!desktop || locked || !validName || !validEndpoint) return;
    const key = keyInput.current?.value;
    if (keyInput.current) keyInput.current.value = "";
    const connected = await configure({
      ...destination,
      api_key: useSaved ? undefined : key || undefined,
      use_saved: useSaved,
      remember: remember && !useSaved,
    });
    if (connected) {
      if (remember && !useSaved) {
        setSaved({ ...destination, has_key: !!key });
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
        <small className="tag">
          {active ? say("Connected", "已连接") : say("Demo mode", "演示模式")}
        </small>
      </h2>
      <p>
        {desktop
          ? say(
              "Test with a fixed prompt, then use this server for chat. Only new messages and recent replies in the same chat are shared. Files and tools stay off.",
              "测试会发送一条固定问候，成功后启用该服务。只发送新消息和同一会话的近期对话，不传文件，不启用工具。",
            )
          : say(
              "Open the desktop app to connect a model. Browser preview stays in demo mode.",
              "请在桌面应用中连接模型。浏览器预览仅提供演示模式。",
            )}
      </p>
      {active ? (
        <>
          <div className="row">
            <strong>
              <CheckCircle2 size={15} /> {active.model}
            </strong>
            <span>{active.endpoint}</span>
          </div>
          <p>
            {say(
              "Disconnecting clears the model’s chat context. Only turns explicitly saved on this Mac survive a restart.",
              "断开时清空本次模型上下文。仅主动保存的问答可在重启后恢复。",
            )}
          </p>
          <div className="model-actions">
            <button className="secondary" disabled={locked} onClick={() => void configure()}>
              {say("Disconnect", "断开连接")}
            </button>
            <Link className="subtle" to={paths.home}>
              {say("New chat", "新建会话")} <ArrowRight size={15} />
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
          <label>
            {say("Provider", "服务商")}
            <select
              disabled={locked}
              value={modelDraft.provider}
              onChange={(e) =>
                setModelDraft({
                  provider: e.target.value,
                  model: "",
                  endpoint:
                    e.target.value === "Ollama" ? "http://localhost:11434" : "http://127.0.0.1:8000/v1",
                })
              }
            >
              <option>Ollama</option>
              <option>OpenAI compatible</option>
              <option>vLLM</option>
            </select>
          </label>
          <label>
            {say("Endpoint", "服务地址")}
            <input
              type="url"
              disabled={locked}
              maxLength={48}
              value={modelDraft.endpoint}
              onChange={(e) => setModelDraft({ ...modelDraft, endpoint: e.target.value })}
            />
          </label>
          <small>
            {validEndpoint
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
              placeholder={say("Installed model name", "本机已安装的模型名")}
              value={modelDraft.model}
              onChange={(e) => setModelDraft({ ...modelDraft, model: e.target.value })}
            />
          </label>
          {model && !validName && (
            <small role="alert">
              {say(
                "Enter a local model ID without spaces or cloud tags.",
                "请输入本机模型标识，不含空格或云端标签。",
              )}
            </small>
          )}
          {desktop && (
            <>
              {reusable && (
                <label className="profile-choice">
                  <input type="checkbox" disabled={locked} checked={useSaved}
                    onChange={(e) => setReplaceKey(!e.target.checked)} />
                  {say("Use saved key ••••••••", "使用已保存的密钥 ••••••••")}
                </label>
              )}
              {!useSaved && (
                <>
                  <label>
                    {say("API key (optional)", "API 密钥（可选）")}
                    <input key={JSON.stringify(destination)} ref={keyInput} type="password"
                      autoComplete="off" spellCheck={false} disabled={locked} maxLength={2048}
                      placeholder={say("Leave blank for a keyless server", "免密钥服务可留空")} />
                  </label>
                  <label className="profile-choice">
                    <input type="checkbox" checked={remember} disabled={locked || storageError}
                      onChange={(event) => setRemember(event.target.checked)} />
                    {saved
                      ? say("Replace saved settings and key after testing", "测试通过后替换已保存的配置与密钥")
                      : say("Save settings and optional key in macOS Keychain", "将配置和可选密钥保存到 macOS 钥匙串")}
                  </label>
                </>
              )}
            </>
          )}
          {desktop && (
            <div className="model-actions">
              <button className="primary" disabled={locked || !validName || !validEndpoint}>
                <Plug size={16} />
                {busy === "connect"
                  ? say("Testing…", "正在测试…")
                  : say("Test and use model", "测试并启用模型")}
              </button>
            </div>
          )}
        </form>
      )}
      {storageError && <p role="alert">{say(
        "Keychain unavailable. Temporary connections still work.",
        "钥匙串不可用，仍可使用临时连接。",
      )}</p>}
      {saved && !active && (
        <div className="row">
          <span>{say("Saved on this Mac", "已存于此 Mac")} · {saved.model}</span>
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
    </section>
  );
}

import { useEffect, useRef, useState } from "react";
import { UserRound } from "lucide-react";
import { useDesk } from "../../app/Workspace";
import { desktop } from "../../core/ipc/sample";
import { personalFeishu, type PersonalRequest, type PersonalState } from "../../core/ipc/feishuPersonal";
import { FeishuSources, OwnMessages } from "./FeishuSources";

const errors = {
  missing: ["The Feishu helper is missing. Install the macOS build with Feishu support.", "缺少飞书组件，请使用包含飞书组件的 macOS 构建。"],
  setup: ["App setup failed. Check your organization's app policy and try again.", "应用配置未完成，请核对企业的应用创建权限后重试。"],
  login: ["Sign-in failed or expired. Check authorization and try again.", "登录失败或已过期，请检查授权并重试。"],
  permission: ["Grant access to contact search and direct messages first.", "请先授权搜索同事与读取单聊消息。"],
  browser: ["Could not open the system browser.", "无法打开系统浏览器。"],
  timeout: ["The request timed out. Try again.", "请求超时，请重试。"],
  busy: ["Another request is in progress. Refresh shortly.", "另一个请求正在处理，请稍后刷新。"],
  expired: ["The account changed or the test expired. Search again.", "账号发生变化或测试已过期，请重新搜索。"],
  search: ["Search failed. Check contact search permission and connectivity.", "搜索失败，请检查通讯录搜索授权和网络。"],
  read: ["Could not read this chat. Check direct message access, app approval and connectivity.", "读取失败，请检查单聊读取授权、应用审批和网络。"],
  format: ["Unexpected response. The test could not confirm access.", "飞书返回格式异常，无法确认读取权限。"],
  logout: ["Sign-out failed. Refresh to check the account.", "退出失败，请刷新并核对登录状态。"],
  invalid: ["Check the name and try again.", "请检查姓名后重试。"],
  unknown: ["Cannot reach the Feishu helper. Refresh and try again.", "暂时无法连接飞书组件，请刷新重试。"],
} as const;

export function PersonalFeishu() {
  const { say } = useDesk();
  const [view, show] = useState<PersonalState>();
  const [account, setAccount] = useState("");
  const [name, setName] = useState("");
  const [peer, setPeer] = useState("");
  const [busy, setBusy] = useState<PersonalRequest["op"]>();
  const [error, setError] = useState<keyof typeof errors>();
  const seq = useRef(0);
  const authorizing = useRef(false);

  async function run(payload: PersonalRequest) {
    const id = ++seq.current;
    authorizing.current = payload.op === "setup" || payload.op === "login" || payload.op === "groups";
    setBusy(payload.op);
    setError(undefined);
    try {
      let next = await personalFeishu(payload);
      if (id !== seq.current || next.phase === "cancelled") return;
      if (payload.op === "setup" && next.phase === "login") {
        show(next);
        setBusy("login");
        next = await personalFeishu({ op: "login" });
        if (id !== seq.current || next.phase === "cancelled") return;
      }
      if (next.phase === "account") setAccount(next.name);
      if (next.phase !== "choices" && next.phase !== "testing") {
        setPeer("");
        setName("");
      }
      show(next);
    } catch (err) {
      if (id !== seq.current || err === "cancelled") return;
      setError(typeof err === "string" && Object.hasOwn(errors, err) ? err as keyof typeof errors : "unknown");
    } finally {
      if (id === seq.current) {
        authorizing.current = false;
        setBusy(undefined);
      }
    }
  }

  useEffect(() => {
    // StrictMode can mount twice before the first CLI status check completes.
    const timer = desktop ? window.setTimeout(() => void run({ op: "status" }), 0) : undefined;
    return () => {
      window.clearTimeout(timer);
      seq.current++;
      if (authorizing.current) void personalFeishu({ op: "cancel" }).catch(() => {});
    };
  }, []);

  const connected = view?.phase === "account" || view?.phase === "choices" || view?.phase === "testing";
  const needsAccess = view?.phase === "account" && !view.permitted;
  const waiting = busy === "setup" || busy === "login" || busy === "groups";
  const status = waiting ? say("Awaiting approval", "等待授权")
    : needsAccess ? say("Permissions needed", "授权不完整")
    : connected ? [say("Signed in", "已登录"), account].filter(Boolean).join(" · ")
    : view?.phase === "unavailable" || !desktop ? say("Unavailable", "不可用")
    : view ? say("Disconnected", "未连接")
    : error ? say("Status unknown", "状态未知") : say("Checking…", "检查中…");
  const received = view?.phase === "testing" && view.receipt?.received_at;
  const refresh = () => void run({ op: "status" });

  return <section className="card settings feishu" aria-labelledby="feishu-personal-title">
    <div className="row">
      <h2 id="feishu-personal-title"><UserRound size={18} />{say("Feishu account", "飞书个人账号")}</h2>
      <span className="badge" data-active={connected && !needsAccess && !waiting} role="status">{status}</span>
    </div>
    {(!connected || needsAccess || waiting) && <OwnMessages disabled checked={false}/>}
    {!desktop && <p>{say("Use the macOS desktop app to sign in.", "请在 macOS 桌面端登录。")}</p>}
    {view?.phase === "unavailable" && <p>{say(...errors.missing)}</p>}
    {waiting ? <div className="row" role="status">
      {busy === "setup" ? say("Confirm app creation in your browser. Sign-in will open next.", "请在浏览器中确认创建应用，随后会自动打开登录授权页。")
        : say("Confirm your account and permissions in the browser.", "请在浏览器中核对个人账号并确认授权。")}
      <button className="secondary" onClick={() => void run({ op: "cancel" })}>{say("Cancel", "取消")}</button>
    </div> : <>
      {(view?.phase === "setup" || view?.phase === "login" || needsAccess) && <>
        <p>{say("Sign in to choose direct chats and groups. Receiving and analysis stay off until you enable them.",
          "登录后选择要关注的私聊和群聊。接收和分析默认关闭。")}</p>
        {view?.phase === "setup" && <p>{say("First sign-in also requires creating a dedicated app in Feishu. Your organization may require approval.",
          "首次登录需在飞书确认创建专用应用，可能需要企业审批。")}</p>}
        {needsAccess && <p role="alert">{say("Some permissions are missing. Check app approval and authorize again.", "授权不完整，请核对企业审批并重新授权。")}</p>}
        <button className="primary accent-action" disabled={!!busy} onClick={() => void run({ op: view?.phase === "setup" ? "setup" : "login" })}>
          {needsAccess ? say("Authorize again","重新授权") : say("Sign in with Feishu", "使用飞书账号登录")}</button>
      </>}
      {connected && !needsAccess && <>
        <FeishuSources key={account} account={account} authorizeGroups={() => void run({op:"groups"})} />
        <details className="feishu-probe">
        <summary>{say("Test direct message access", "验证私聊读取")}</summary>
        <p>{say("This check looks for the other person's text in up to 20 new messages. It makes no model calls. To test your own messages, enable reception and analysis above.",
          "手动检查只在最新 20 条新消息中查找对方发来的文字，不调用模型。用本人消息验证工作流，请在上方开启接收与分析。")}</p>
        {view.phase !== "testing" ? <>
          <form onSubmit={e => { e.preventDefault(); if (!busy && name.trim()) void run({ op: "search", name: name.trim() }); }}>
            <label>{say("Colleague you have messaged", "有过私聊的同事")}
              <input maxLength={50} autoComplete="off" placeholder={say("Search by name", "输入同事姓名")} value={name}
                disabled={!!busy} onChange={e => { setName(e.target.value); if (view.phase === "choices") show({phase:"account",name:account,permitted:true}); }}/>
            </label>
            <div className="feishu-actions"><button className="secondary" disabled={!!busy || !name.trim()}>{say("Search", "搜索")}</button></div>
          </form>
          {view.phase === "choices" && (!view.people.length
            ? <p role="status">{say("No matching internal colleague with an existing chat.", "没有找到已有私聊的企业内同事。")}</p>
            : view.people.map((person,index) => <div className="row" key={index}>
              <span>{[person.localized_name, person.department].filter(Boolean).join(" · ")}</span>
              <button className="secondary" disabled={!!busy} onClick={() => {
                setPeer(person.localized_name);
                void run({ op:"start", generation:view.generation, index });
              }}>{say("Start test", "开始测试")}</button>
            </div>))}
        </> : <>
          <div className="row"><b>{peer}</b>
            <button className="subtle" disabled={!!busy} onClick={refresh}>{say("Change colleague", "重新选择")}</button>
          </div>
          {received ? <p role="status">{say("Verified an incoming text at ", "已成功读取对方发来的文字消息，时间为 ")}{new Date(received).toLocaleTimeString()}</p> : <>
            <p>{say("Ask this colleague to send a short test text in your normal Feishu chat, then check within 10 minutes.",
              "请让这位同事直接给你的飞书账号发一条测试文字，10 分钟内点击检查。")}</p>
            {view.receipt && <p role="status">{say("No new incoming text found yet. Try again after the message arrives.", "尚未发现对方发来的新文字，请在消息到达后再试。")}</p>}
            <button className="primary accent-action" disabled={!!busy} onClick={() => void run({op:"check",generation:view.generation})}>
              {busy === "check" ? say("Checking…", "检查中…") : say("Check messages", "检查新消息")}</button>
          </>}
        </>}
        </details>
      </>}
      {connected && <div className="feishu-actions"><button className="subtle" disabled={!!busy} onClick={() => void run({ op:"logout" })}>
        {say("Sign out of Feishu", "退出飞书账号")}</button></div>}
    </>}
    {error && <div role="alert">{say(errors[error][0], errors[error][1])} <button className="subtle" onClick={refresh}>{say("Refresh", "刷新")}</button></div>}
  </section>;
}

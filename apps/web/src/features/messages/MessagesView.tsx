import { useContext, useEffect, useRef, useState } from "react";
import { PublishSources } from "./FollowedChats";
import { Settings2 } from "lucide-react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import type { SourceLocator } from "../../core/ipc/work";
import { useDesk } from "../../app/Workspace";
import { paths } from "../../app/navigation/paths";
import { Select } from "../../components/Select";
import { personalSources, type SourceAction, type SourceState } from "../../core/ipc/feishuPersonal";
import { destinations } from "./decision";
import { Avatar, MessageItem } from "./MessageItem";
import "./messages.css";

function useInbox(restoring: boolean) {
  const [data, setData] = useState<SourceState>();
  const [error, setError] = useState<"action" | "read">();
  const [busy, setBusy] = useState(false);
  const pending = useRef<"read" | "write" | null>(null);
  const generation = useRef(0);

  async function load(action?: SourceAction) {
    if (pending.current === "write" || (pending.current && !action)) return;
    const request = ++generation.current;
    pending.current = action ? "write" : "read";
    try {
      if (action) {
        setBusy(true);
        await personalSources(action);
      }
      const view = await personalSources({ op: "messages" });
      if (request === generation.current) {
        setData(view);
        setError(undefined);
      }
    } catch {
      if (request === generation.current) {
        setData(undefined);
        setError(action ? "action" : "read");
      }
    } finally {
      if (request === generation.current) {
        pending.current = null;
        setBusy(false);
      }
    }
  }

  useEffect(() => {
    if (restoring) { setData(undefined); return; }
    void load();
    return () => {
      generation.current++;
      pending.current = null;
    };
  }, [restoring]);
  useEffect(() => {
    if (!data?.running) return;
    const timer = window.setInterval(() => void load(), 5000);
    return () => clearInterval(timer);
  }, [data?.running]);
  return { data, error, busy, load };
}

export function MessagesView() {
  const { say, projects, local: { modes } } = useDesk();
  const { data, error, busy, load } = useInbox(modes.restoring);
  const publish = useContext(PublishSources);
  useEffect(() => { publish(data?.sources ?? []); }, [publish, data?.sources]);
  const location = useLocation();
  const locator: SourceLocator | undefined = location.state?.locator;
  const [params, setParams] = useSearchParams();
  const messages = data?.messages ?? [];
  const sources = data?.sources ?? [];
  const choice = params.get("chat");
  const sourceKey = location.state?.sourceKey;
  const index = locator ? sources.findIndex(row => row.key === locator.chat) : sourceKey ? sources.findIndex(s => s.key === sourceKey)
    : choice && sources[Number(choice)] ? Number(choice) : -1;
  const source = sources[index];
  const all = say("All messages", "全部消息");
  const manage = say("Manage followed chats", "管理关注的聊天");
  const name = (i: number) => i === data?.self_index ? say("Me (self chat)", "我（自聊）") : sources[i].label;
  const active = data?.running && (index !== data.self_index || data.include_self);
  const selection = index < 0 ? "all" : String(index);
  const options = [{ value: "all", label: all }, ...sources.map((_, i) => ({ value: String(i), label: name(i) }))];
  const select = (chat: string) => setParams({ chat }, { replace: true });
  const projectOptions = sources.map(s => destinations(s, data?.projects ?? []).flatMap(id => {
    const project = projects.find(p => p.id === id);
    return project ? [{ label: project.name, value: id }] : [];
  }));
  const rows = messages.filter(m => !source || m.route === index).sort((a, b) => a.created - b.created || a.seq - b.seq);
  const feed = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  useEffect(() => { atEnd.current = true; }, [selection]);
  useEffect(() => {
    const el = feed.current;
    if (el && atEnd.current) el.scrollTop = el.scrollHeight;
  }, [selection, rows.at(-1)?.event, rows.at(-1)?.reason]);

  const matched = locator && rows.some(m => m.event === locator.event && m.created === locator.created);
  useEffect(() => {
    if (!matched) return;
    atEnd.current = false;
    feed.current?.querySelector(".msg-origin")?.scrollIntoView({ block: "center" });
  }, [matched, locator]);
  const settings = <Link to={paths.connections} className="msg-manage" aria-label={manage} title={manage}><Settings2 size={17}/></Link>;
  if (!data || !sources.length) return <div className="msg-empty" role="status">
    <strong>{say("Followed chats", "关注的聊天")}</strong>
    {error === "action" ? say("Could not confirm this change. Refresh to check the message and project access.",
      "未能确认操作结果。请刷新后核对消息状态和项目授权。")
      : error ? say("Cannot load messages. Check your Feishu connection and permissions.", "无法读取消息，请检查飞书连接和授权。")
      : !data ? say("Loading…", "加载中…") : say("Follow a contact or group to see new messages here.", "关注飞书同事或群聊后，可在这里查看新消息。")}
    <Link to={paths.connections}>{manage}</Link>
    {error && <button className="secondary" onClick={() => void load()}>{say("Retry", "重试")}</button>}
  </div>;

  return <section className="msg-inbox">
    <div className="msg-thread">
      <header>
        <div className="msg-title">
          {source && <Avatar name={name(index)}/>}
          <Select className="msg-picker" size="compact" options={options} value={selection} onChange={select}
            ariaLabel={say("Select chat", "选择聊天")}/>
          <span className={active ? "live" : ""}>{active ? say("Receiving", "接收中") : say("Paused", "未接收")}</span>
          {source?.group ? <Link to={paths.connections}>{source.trigger === "mention" ? say("@me only", "仅 @ 我")
            : source.trigger === "smart" ? say("Smart", "智能判断") : say("@me or name", "@ 我或点名")}</Link> : settings}
        </div>
        {source && <div className="msg-policy">
          <span>{say("Authorized projects", "已授权项目")}{projectOptions[index].length > 0 &&
            " · " + projectOptions[index].map(p => p.label).join("、")}</span>
          <button type="button" role="switch" aria-checked={source.drive} disabled={busy || (data.running && !active)}
            title={say("For new messages, the model can use excerpts and summaries from this chat. Short redacted quotes stay with the workflow.",
              "只影响新消息。模型可参考本聊天的讨论片段和摘要，脱敏短引文会随工作流保留。")}
            onClick={() => void load({ op: "drive", index, version: data.version, enabled: !source.drive })}>
            {say("Auto-create workflows", "自动创建工作流")}<i/>
          </button>
        </div>}
      </header>
      <div className="msg-feed" key={selection} ref={feed}
        onScroll={e => { const el = e.currentTarget; atEnd.current = el.scrollHeight - el.clientHeight - el.scrollTop < 32; }}>
        {(locator || sourceKey) && index < 0 ? <div className="msg-empty">{say("This chat is no longer available.", "该来源不在当前账号的关注范围内。")}</div>
        : !active ? <div className="msg-empty">
          {data.running ? say("Include your own messages to receive self chats.", "请在飞书设置中开启「允许本人消息触发」。")
            : data.interrupted ? say("Reception was interrupted.", "接收已中断，请检查授权。")
            : say("Reception is off. Auto-create only applies while receiving.", "尚未开启接收。自动驱动仅在接收期间生效。")}
          <Link to={paths.connections}>{say("Feishu settings", "前往飞书设置")}</Link>
        </div> : locator && !matched ? <OriginalMessage key={locator.event} locator={locator} minutes={data.windows.context_minutes} />
        : !rows.length ? <div className="msg-empty">{say("Waiting for new text messages…", "等待新的文字消息…")}</div>
        : rows.map(message => <MessageItem highlighted={locator?.event === message.event} key={message.event} message={message} source={sources[message.route]}
          options={projectOptions[message.route]} showChat={!source} busy={busy}
          create={project_id => void load({ op: "create_workflow", version: data.version,
            index: message.route, event: message.event, project_id })}/>)}
      </div>
      <footer>{say("Kept for " + data.windows.context_minutes + " min · up to 100 messages · cleared when stopped", "原文保留 " + data.windows.context_minutes + " 分钟 · 最多 100 条 · 停止接收后清空")}
        {data.gaps > 0 && " · " + say("Missed ", "遗漏 ") + data.gaps}</footer>
    </div>
  </section>;
}

function OriginalMessage({ locator, minutes }: { locator: SourceLocator; minutes: number }) {
  const { say, locale } = useDesk();
  const [message, show] = useState<SourceState["original"] | null>();
  useEffect(() => {
    let active = true;
    const timeout = window.setTimeout(() => { if (active) show(null); }, minutes * 60_000);
    void personalSources({ op: "original", chat: locator.chat, event: locator.event, created: locator.created })
      .then(view => { if (active) show(view.original ?? null); })
      .catch(() => { if (active) show(null); });
    return () => { active = false; clearTimeout(timeout); };
  }, [locator, minutes]);
  if (!message) return <p className="msg-empty" role="status">{message === null
    ? say("Original unavailable. Check access or whether the message was recalled.", "无法查看原消息，请核对权限或确认消息是否已撤回。")
    : say("Opening source message…", "正在定位原消息…")}</p>;
  const name = message.from_self ? say("Me", "我") : message.sender_name || say("Source message", "原消息");
  return <article className="msg-item msg-origin">
    <Avatar name={name}/>
    <div>
      <div className="msg-by"><strong>{name}</strong><time>{new Date(message.created).toLocaleString(locale)}</time></div>
      <div className="msg-text" dir="auto">{message.text}</div>
    </div>
  </article>;
}

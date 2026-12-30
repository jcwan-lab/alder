import { useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Ban, CheckCircle2, Clock, TriangleAlert, Zap } from "lucide-react";
import { useDesk } from "../../app/Workspace";
import { workflowPath } from "../../app/navigation/paths";
import { Select } from "../../components/Select";
import type { ChatMessage, Source } from "../../core/ipc/feishuPersonal";
import { decision, messageText } from "./decision";

export function timeOf(ms: number) {
  const date = new Date(ms);
  return [date.getHours(), date.getMinutes()].map(v => String(v).padStart(2, "0")).join(":");
}

export function Avatar({ name }: { name: string }) {
  return <span className={"msg-avatar shade-" + (name.codePointAt(0) ?? 0) % 3} aria-hidden="true">
    {Array.from(name)[0]?.toUpperCase()}
  </span>;
}

type Props = {
  highlighted?: boolean;
  message: ChatMessage;
  source: Source;
  showChat: boolean;
  options: { label: string; value: string }[];
  busy: boolean;
  create: (project: string) => void;
};

export function MessageItem({ highlighted, message, source, showChat, options, busy, create }: Props) {
  const { say } = useDesk();
  const [choosing, choose] = useState(false);
  const [selection, select] = useState("");
  const { session, project, from_self, sender_name, created } = message;
  const person = from_self ? say("Me", "我") : sender_name || (source.group ? say("Group member", "群成员") : source.label);
  const { status, tone, detail, heading, basis } = decision(message, source, say);
  const Icon = { done: CheckCircle2, quiet: Ban, busy: Clock, skip: TriangleAlert }[tone];
  const text = messageText(message, say);
  const target = selection || project || (options.length === 1 ? options[0].value : "");
  const destination = options.find(o => o.value === target);
  const label = options.find(o => o.value === project)?.label;
  return <article className={highlighted ? "msg-item msg-origin" : "msg-item"}>
    <Avatar name={person}/>
    <div>
      <div className="msg-by"><strong>{person}</strong> {showChat && source.label !== person && <span>· {source.label}</span>}
        <time dateTime={new Date(created).toISOString()}>{timeOf(created)}</time></div>
      <div className="msg-text" dir="auto" title={text === message.text ? undefined : message.text}>{text}</div>
      <div className={"msg-result " + tone}><Icon size={14}/><span><b>{status}</b> · {detail}
        {label && !session && " · " + label}</span></div>
      {basis && <div className="msg-basis"><b>{heading}</b>{basis}</div>}
      {session && project && <Link className="msg-action" to={workflowPath(project, session, "feishu")}>
        <Zap size={14}/>{say("View workflow", "查看工作流")}{label && " · " + label}<ArrowRight size={14}/>
      </Link>}
      {message.manual && !session && options.length > 0 && (choosing
        ? <div className="msg-confirm">
          <p>{say("Send just this redacted message to the background model for a local draft. Auto-create stays unchanged.",
            "仅将这条消息脱敏后发给常驻模型，生成本机草稿。不会改变自动驱动设置。")}</p>
          <Select value={target} options={options} size="compact" disabled={busy}
            ariaLabel={say("Destination project", "归属项目")} placeholder={say("Choose project", "选择项目")} onChange={select}/>
          <button className="secondary" disabled={busy} onClick={() => choose(false)}>{say("Cancel", "取消")}</button>
          <button className="primary" disabled={busy || !destination} onClick={() => create(target)}>{say("Create", "确认创建")}</button>
        </div>
        : <button className="msg-action" disabled={busy} onClick={() => choose(true)}>
          <Zap size={14}/>{say("Create workflow", "创建工作流")}</button>)}
    </div>
  </article>;
}

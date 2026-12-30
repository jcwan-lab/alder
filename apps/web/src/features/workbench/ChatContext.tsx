import { createContext, useContext, useEffect, type ReactNode } from "react";
import { ArrowUpRight, FileText, Paperclip, Workflow, X } from "lucide-react";
import { Link } from "react-router-dom";
import { useDesk } from "../../app/Workspace";
import { detail } from "../../app/navigation/paths";
import { choiceKey } from "../../app/useModelChoices";
import { pinOf, type WorkPin } from "../../core/ipc/work";
import type { Chat } from "../../core/preview/workspace";
import type { Project } from "../../core/preview/research";
import { pinFrom } from "../../core/preview/workflowChat";
import { workflowTitle } from "../workflows/workflowModel";
import { useWorkPage } from "./WorkPanel";

export const ContextVisibility = createContext<{ open: boolean; wide: boolean; setOpen: (show: boolean) => void }>({
  open: false, wide: false, setOpen: () => {},
});

type Props = {
  project?: Project;
  chat?: Chat;
  pick?: (pin: WorkPin) => void;
  actions?: ReactNode;
};

function ProjectWork({project, chat, pick}: Props & {project: Project}) {
  const { say } = useDesk();
  const { page, error, reload } = useWorkPage(project, 0);
  const { wide, setOpen } = useContext(ContextVisibility);
  const used = new Map([chat?.workflow, ...(chat?.turns ?? []).map(t => t.workSource)]
    .flatMap(source => source ? [[source.run, source] as const] : []));
  function attach(pin: WorkPin) {
    pick?.(pin);
    if (!wide) setOpen(false);
  }
  return <>
    {!!used.size && <section>
      <h3>{say("Referenced workflows", "已引用的工作流")}</h3>
      {Array.from(used.values()).map((source, i) => {
        const row = page?.sessions.find(s => s.run_id === source.run);
        const name = row ? workflowTitle(row, say) : say("Reference ", "引用 ") + (i + 1);
        return <button key={source.run} className="context-link" onClick={() => attach(pinFrom(source))}
          title={say("Reuse", "再次引用") + " · " + name}><Paperclip size={14}/><span>{name}</span></button>;
      })}
    </section>}
    <section>
      <h3>{say("Project workflows", "项目工作流")}</h3>
      {error ? <button className="subtle" onClick={reload}>{say("Retry", "重试")}</button>
        : !page ? <small>{say("Loading…", "加载中…")}</small>
        : !page.sessions.length ? <small>{say("No workflows yet", "暂无工作流")}</small>
        : page.sessions.map(item => {
            const title = workflowTitle(item, say);
            return item.phase === "completed" && pick
              ? <button key={item.run_id} className="context-link" title={say("Attach", "引用") + " · " + title}
                  onClick={() => attach(pinOf(item))}><Workflow size={14}/><span>{title}</span><Paperclip size={13}/></button>
              : <div className="context-link" key={item.run_id} title={title}><Workflow size={14}/><span>{title}</span></div>;
          })}
      <Link className="context-all" to={detail("workflows", project.id)}>
        {say("View project workflows", "查看项目工作流")}<ArrowUpRight size={14} />
      </Link>
    </section>
  </>;
}

export function ChatContext({ project, chat, pick, actions }: Props) {
  const { say, local, saveChat, t } = useDesk();
  const { wide, open, setOpen } = useContext(ContextVisibility);
  useEffect(() => {
    if (!open || wide) return;
    const close = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !document.querySelector("dialog[open]")) setOpen(false);
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [wide, open, setOpen]);
  if (!open) return null;
  const close = say("Close context", "收起上下文");
  const model = local.active && local.choices.current(choiceKey(chat?.id,project?.id), local.active.model);
  const sources = chat?.turns.at(-1)?.timing?.auto_sources;
  return <>
    {!wide && <button className="context-shade" aria-label={close} onClick={() => setOpen(false)}/>}
    <aside className="chat-context" aria-label={say("Chat context", "会话上下文")}>
      <header><strong>{say("Chat context", "会话上下文")}</strong>
        <button className="icon" onClick={() => setOpen(false)} aria-label={close}><X size={16}/></button>
      </header>
      <section>
        <h3>{say("Current chat", "当前会话")}</h3>
        <dl>
          <dt>{say("Project", "项目")}</dt><dd>{project
            ? <Link to={detail("projectOverview", project.id)}>{project.name}</Link> : say("None", "无")}</dd>
          <dt>{say("Model", "模型")}</dt><dd>{model?.model ?? local.active?.model ?? t.local}</dd>
          <dt>{say("Storage", "存储")}</dt><dd>{saveChat ? say("Local", "本机保存") : say("Temporary", "临时会话")}</dd>
        </dl>
      </section>
      {!!sources?.length && <section><h3>{say("Last reply sources", "上次回答的参考资料")}</h3>
        {sources.map((s,i) => <div key={i} className="context-link" title={s.path}><FileText size={14}/><span>{s.path}</span><small>{s.first}–{s.last}</small></div>)}
      </section>}
      {!!project?.revision && <ProjectWork key={project.id+":"+project.revision} project={project} chat={chat} pick={pick}/>}
      {actions && <section className="chat-actions">{actions}</section>}
    </aside>
  </>;
}

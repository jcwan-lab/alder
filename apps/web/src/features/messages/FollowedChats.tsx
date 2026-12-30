import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { ChevronRight, Settings2, Users, Zap } from "lucide-react";
import { Link, useLocation } from "react-router-dom";
import { paths } from "../../app/navigation/paths";
import { useDesk } from "../../app/Workspace";
import { personalSources, type Source } from "../../core/ipc/feishuPersonal";
import { Avatar } from "./MessageItem";

// Share only follow metadata. The inbox owns message text and polling.
const SourceList = createContext<Source[]>([]);
export const PublishSources = createContext<(sources: Source[]) => void>(() => {});

export function FollowedChatProvider({children}: {children: ReactNode}) {
  const [sources, setSources] = useState<Source[]>([]);
  return <PublishSources.Provider value={setSources}>
    <SourceList.Provider value={sources}>{children}</SourceList.Provider>
  </PublishSources.Provider>;
}

export function FollowedChats() {
  const { say, local: { modes } } = useDesk();
  const { pathname, state, search } = useLocation();
  const [open, setOpen] = useState(true);
  const sources = useContext(SourceList);
  const setSources = useContext(PublishSources);
  useEffect(() => {
    if (modes.restoring || pathname === paths.connections) { setSources([]); return; }
    if (pathname === paths.messages) return;
    let live = true;
    void personalSources({op: "progress"}).then(view => {
      if (live) setSources(view.sources ?? []);
    }).catch(() => { if (live) setSources([]); });
    return () => { live = false; };
  }, [pathname, modes.restoring, setSources]);
  const selected = state?.locator?.chat ?? state?.sourceKey;
  const manage = say("Manage followed chats", "管理关注的聊天");
  return <div className="followed">
    <h2>
      <button className="recent-toggle" type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        {say("Followed chats", "关注的聊天")}<ChevronRight size={13}/>
      </button>
      <Link to={paths.connections} className="icon" aria-label={manage} title={manage}><Settings2 size={15}/></Link>
    </h2>
    {open && sources.map((s,i) => {
      const active = pathname === paths.messages && (selected ? s.key === selected : new URLSearchParams(search).get("chat") === String(i));
      return <Link key={s.key ?? i} className="navitem" title={s.label} aria-current={active ? "page" : undefined}
        to={s.key ? paths.messages : paths.messages+"?chat="+i} state={s.key ? {sourceKey:s.key} : null}>
        {s.group ? <Users size={15}/> : <Avatar name={s.label}/>}<span>{s.label}</span>
        {s.drive && <Zap size={13}/>}
      </Link>;
    })}
    {open && !sources.length && <Link className="navitem" to={paths.connections}>{manage}</Link>}
  </div>;
}

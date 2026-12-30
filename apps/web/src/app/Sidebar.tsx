import { age } from "../core/chatTime";
import { useEffect, useState } from "react";
import {
  ChevronRight,
  Layers3,
  Search,
  ListChecks,
  MessageCircle,
  MessageSquare,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  SquarePen,
  Workflow,
} from "lucide-react";
import { Link, useLocation } from "react-router-dom";
import { FollowedChats } from "../features/messages/FollowedChats";
import { ProjectGroup } from "./ProjectGroup";
import { ChatLink } from "./ChatLink";
import { useDesk } from "./Workspace";
import { detail, paths, type ViewMode } from "./navigation/paths";
import type { Chat } from "../core/preview/workspace";
import { chatLists } from "../core/preview/recentChats";
import { RunStatus } from "../core/enums";

export function Sidebar({view, switchView}: {view: ViewMode; switchView: (next: ViewMode) => void}) {
  const [compact, setCompact] = useState(() => window.matchMedia("(max-width: 740px)").matches);
  const [collapsed, collapse] = useState(false);
  const [drawer, showDrawer] = useState(false);
  const closed = compact ? !drawer : collapsed;
  useEffect(() => {
    const media = window.matchMedia("(max-width: 740px)");
    const resize = () => {
      setCompact(media.matches);
      showDrawer(false);
    };
    media.addEventListener("change", resize);
    return () => media.removeEventListener("change", resize);
  }, []);
  useEffect(() => {
    const shortcut = (e: KeyboardEvent) => {
      if ((!e.metaKey && !e.ctrlKey) || e.key.toLowerCase() !== "b" || e.isComposing || document.querySelector("dialog[open]")) return;
      e.preventDefault();
      if (compact) showDrawer(open => !open);
      else collapse(value => !value);
    };
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [compact]);
  const [waiting, setWaiting] = useState<Record<string, number>>({});
  useEffect(() => {
    const count = (event: Event) => {
      const { id, waiting } = (event as CustomEvent<{ id: string; waiting: number }>).detail;
      setWaiting((counts) => counts[id] === waiting ? counts : { ...counts, [id]: waiting });
    };
    window.addEventListener("alder-work-count", count);
    return () => window.removeEventListener("alder-work-count", count);
  }, []);
  const [now, update] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => update(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);
  const [projectsOpen, setProjectsOpen] = useState(true);
  const [independentOpen, setIndependentOpen] = useState(true);
  const { chats, projects, runs, olderPending, t, say, label, changeLanguage, locale } = useDesk();
  const { pathname, search, key: visit } = useLocation();
  useEffect(() => showDrawer(false), [visit, view]);
  const pending = olderPending + runs.filter((r) => r.status === RunStatus.WAITING_APPROVAL).length;
  const toggle = closed ? t.expand : t.collapse;
  const Toggle = closed ? PanelLeftOpen : PanelLeftClose;
  const { byProject, independent } = chatLists(projects, chats);
  const current = chats.find(c => pathname === detail("conversation", c.id));
  useEffect(() => {
    if (current?.projectId || projects.some(p => pathname === detail("projectChat", p.id)))
      setProjectsOpen(true);
    else if (current) setIndependentOpen(true);
  }, [pathname, current?.id, current?.projectId]);
  function chatLink(c: Chat) {
    const name = label(c.title);
    const timestamp = c.turns.at(-1)?.timing?.completed_at_ms;
    const title = name;
    const url = detail("conversation", c.id);
    return (
      <ChatLink
        chat={c}
        key={c.id}
        to={url}
        className="navitem"
        aria-current={pathname === url ? "page" : undefined}
        title={title}
        aria-label={title}
      >
        <MessageSquare size={14} />
        <span>{name}</span>
        {!c.projectId && !!timestamp && (
          <time className="chat-age" title={new Date(timestamp).toLocaleString(locale)}>
            {age(now - timestamp, locale === "zh-CN")}
          </time>
        )}
      </ChatLink>
    );
  }
  const nav = [
    [paths.history, Search, say("Search", "搜索"), pathname === paths.history && !search],
    [paths.allWorkflows, Workflow, say("Workflows", "工作流"), pathname === paths.allWorkflows],
    [paths.messages, MessageCircle, say("Messages", "消息"), pathname === paths.messages],
    [
      paths.workspaces,
      Layers3,
      say("All projects", "全部项目"),
      pathname === paths.workspaces,
    ],
    [paths.pending, ListChecks, say("Pending review", "待审批"), pathname + search === paths.pending],
  ] as const;
  return (
    <>
    {drawer && <button className="rail-shade" aria-label={t.collapse} tabIndex={-1} onClick={() => showDrawer(false)} />}
    <aside className={"rail" + (closed ? " collapsed" : drawer ? " drawer" : "")}
      onKeyDown={e => { if (e.key === "Escape" && drawer) showDrawer(false); }}>
      <div className="brand" data-tauri-drag-region="deep">
        <img src="/alder.svg" width="33" height="33" alt="" />
        <strong>ALDER</strong>
        <button className="icon toggle" title={toggle} aria-label={toggle} aria-expanded={!closed} onClick={() => compact ? showDrawer(!drawer) : collapse(!collapsed)}>
          <Toggle size={17} />
        </button>
      </div>
      <div className="view-switch" role="group" aria-label={say("Global view", "全局视图")}>
        {(["default", "resident"] as const).map(mode => {
          const Icon = mode === "default" ? MessageSquare : Workflow;
          const text = mode === "default" ? say("Default", "默认") : say("Resident", "常驻");
          return <button key={mode} aria-label={text} aria-pressed={view === mode}
            title={text + " · " + say("Changing views does not start or stop workflows", "切换界面不会启停工作流")}
            onClick={() => switchView(mode)}>
            <Icon size={15} /><span>{text}</span>
          </button>;
        })}
      </div>
      <nav>
        {view === "default" && (
          <Link className="navitem" to={paths.newChat} title={say("New chat", "新建会话")}
            aria-label={say("New chat", "新建会话")} aria-current={pathname === paths.newChat ? "page" : undefined}>
            <SquarePen size={17} />
            <span>{say("New chat", "新建会话")}</span><kbd>⌘ N</kbd>
          </Link>
        )}
        {nav
          .filter(([to]) => to === paths.pending || (view === "resident"
            ? to === paths.messages || to === paths.allWorkflows
            : to === paths.workspaces || to === paths.history))
          .filter(([to]) => to !== paths.pending || pending > 0)
          .map(([to, Icon, name, active]) => (
            <Link
              key={to}
              to={to}
              className="navitem"
              aria-label={name}
              title={name}
              aria-current={active ? "page" : undefined}
            >
              <Icon size={18} />
              <span>{name}</span>
              {to === paths.history && <kbd>⌘ K</kbd>}
              {to === paths.pending && pending > 0 && <b>{pending}</b>}
            </Link>
          ))}
      </nav>
      <section className="recent">
        {view === "resident" && <FollowedChats />}
        <div className="project-rail">
          <h2>
            <button
              type="button"
              className="recent-toggle"
              aria-expanded={projectsOpen}
              aria-controls="project-list"
              onClick={() => setProjectsOpen((open) => !open)}
            >
              {say("Projects", "项目")}
              <ChevronRight size={14} aria-hidden="true" />
            </button>
          </h2>
          <div id="project-list" hidden={!projectsOpen}>
            {projects.map(project => {
              const threads = byProject.get(project.id) ?? [];
              const workflows = detail("workflows", project.id);
              const inWorkflows = pathname === workflows || pathname.startsWith(workflows + "/");
              const duplicate = projects.some(p => p.id !== project.id && p.name === project.name);
              return (
                <ProjectGroup key={project.id} project={project}
                  name={duplicate ? project.name + " · " + project.id.slice(0, 8) : project.name}
                  view={view} waiting={waiting[project.id]}
                  active={inWorkflows || threads.some(c => pathname === detail("conversation", c.id))
                    || pathname.startsWith(detail("project", project.id) + "/")}>
                  {view === "default" && threads.map(chatLink)}
                </ProjectGroup>
              );
            })}
          </div>
        </div>
        <div hidden={view === "resident" || !independent.length}>
          <h2>
            <button
              type="button"
              className="recent-toggle"
              aria-expanded={independentOpen}
              aria-controls="independent-chats"
              onClick={() => setIndependentOpen((open) => !open)}
            >
              {say("Independent chats", "会话")}
              <ChevronRight size={14} aria-hidden="true" />
            </button>
          </h2>
          <div id="independent-chats" hidden={!independentOpen}>
            {independent.map(chatLink)}
          </div>
        </div>
      </section>
      <div className="railfoot">
        <Link
          to={paths.models}
          className="navitem"
          aria-current={pathname.startsWith(paths.settings) ? "page" : undefined}
          aria-label={say("Settings", "设置")}
          title={say("Settings", "设置")}
        >
          <Settings size={18} />
          <span>{say("Settings", "设置")}</span>
        </Link>
        <div className="languages" role="group" aria-label={t.language}>
          {(["en", "zh-CN"] as const).map((l) => (
            <button key={l} lang={l} onClick={() => changeLanguage(l)} aria-pressed={locale === l}>
              {l === "en" ? "EN" : "中文"}
            </button>
          ))}
        </div>
      </div>
    </aside>
    </>
  );
}

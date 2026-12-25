import { age } from "../core/chatTime";
import { useEffect, useState } from "react";
import {
  ChevronRight,
  Layers3,
  Telescope,
  FolderOpen,
  ListChecks,
  MessageSquare,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Settings,
} from "lucide-react";
import { Link, useLocation } from "react-router-dom";
import { ProjectGroup } from "./ProjectGroup";
import { ChatLink } from "./ChatLink";
import { useDesk } from "./Workspace";
import { detail, paths } from "./navigation/paths";
import type { Chat } from "../core/preview/workspace";
import { chatLists } from "../core/preview/recentChats";
import { RunStatus } from "../core/enums";

export function Sidebar() {
  const [closed, close] = useState(false);
  const [now, update] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => update(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);
  const [projectsOpen, setProjectsOpen] = useState(true);
  const [recentOpen, setRecentOpen] = useState(true);
  const { chats, projects, runs, olderPending, t, say, label, changeLanguage, locale } = useDesk();
  const { pathname, search } = useLocation();
  const pending = olderPending + runs.filter((r) => r.status === RunStatus.WAITING_APPROVAL).length;
  const toggle = closed ? t.expand : t.collapse;
  const Toggle = closed ? PanelLeftOpen : PanelLeftClose;
  const { byProject, recent } = chatLists(projects, chats);
  function chatLink(c: Chat) {
    const Icon = c.projectId
      ? MessageSquare
      : c.turns.some((t) => t.research)
        ? Telescope
        : c.turns.some((t) => t.focus || t.runId)
          ? FolderOpen
          : MessageSquare;
    const timestamp = c.turns.at(-1)?.timing?.completed_at_ms;
    const origin = projects.find((p) => p.id === c.projectId)?.name;
    const url = detail("conversation", c.id);
    return (
      <ChatLink
        chat={c}
        key={c.id}
        to={url}
        className="navitem"
        aria-current={pathname === url ? "page" : undefined}
        title={origin ? origin + " · " + label(c.title) : label(c.title)}
      >
        <Icon size={15} />
        <span>{label(c.title)}</span>
        {timestamp && (
          <time className="chat-age" title={new Date(timestamp).toLocaleString(locale)}>
            {age(now - timestamp, locale === "zh-CN")}
          </time>
        )}
      </ChatLink>
    );
  }
  const nav = [
    [paths.home, Plus, say("New chat", "新建会话"), pathname === paths.home],
    [
      paths.workspaces,
      Layers3,
      say("Workspaces", "个人工作站"),
      pathname === paths.workspaces || pathname.startsWith(paths.workspaces + "/"),
    ],
    [paths.pending, ListChecks, say("Pending review", "待审批"), pathname + search === paths.pending],
  ] as const;
  return (
    <aside className={"rail" + (closed ? " collapsed" : "")}>
      <div className="brand">
        <img src="/alder.svg" width="33" height="33" alt="" />
        <strong>ALDER</strong>
        <button className="icon toggle" title={toggle} aria-label={toggle} onClick={() => close(!closed)}>
          <Toggle size={17} />
        </button>
      </div>
      <nav>
        {nav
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
              {to === paths.pending && pending > 0 && <b>{pending}</b>}
            </Link>
          ))}
      </nav>
      <section className="recent">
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
            {projects.map((project) => {
              const threads = byProject.get(project.id) ?? [];
              const name =
                project.name +
                (projects.some((p) => p.id !== project.id && p.name === project.name)
                  ? " · " + project.id
                  : "");
              return (
                <ProjectGroup
                  key={project.id}
                  project={project}
                  name={name}
                  count={threads.length}
                  activeChat={threads.some((c) => pathname === detail("conversation", c.id))}
                >
                  {threads.map(chatLink)}
                </ProjectGroup>
              );
            })}
          </div>
        </div>
        <div>
          <h2>
            <button
              type="button"
              className="recent-toggle"
              aria-expanded={recentOpen}
              aria-controls="recent-chats"
              onClick={() => setRecentOpen((open) => !open)}
            >
              {say("Recent", "最近")}
              <ChevronRight size={14} aria-hidden="true" />
            </button>
          </h2>
          <div id="recent-chats" hidden={!recentOpen}>
            {recent.length ? (
              recent.map(chatLink)
            ) : (
              <p className="recent-empty">{say("No recent chats", "暂无最近会话")}</p>
            )}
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
  );
}

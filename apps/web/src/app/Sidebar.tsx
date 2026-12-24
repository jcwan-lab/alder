import { useState } from "react";
import {
  ChevronRight,
  Folder,
  Shapes,
  Layers3,
  Telescope,
  FolderOpen,
  ListChecks,
  MessageSquare,
  PanelLeftClose,
  PanelLeftOpen,
  SquarePen,
  Settings2,
} from "lucide-react";
import { Link, useLocation } from "react-router-dom";
import { ChatLink } from "./ChatLink";
import { useDesk } from "./Workspace";
import { detail, paths } from "./navigation/paths";
import type { Chat } from "../core/preview/workspace";
import { chatLists } from "../core/preview/recentChats";
import { RunStatus } from "../core/enums";

export function Sidebar() {
  const [closed, close] = useState(false);
  const [recentOpen, setRecentOpen] = useState(true);
  const { chats, projects, runs, olderPending, t, say, label, changeLanguage, locale } = useDesk();
  const { pathname, search } = useLocation();
  const pending = olderPending + runs.filter((r) => r.status === RunStatus.WAITING_APPROVAL).length;
  const toggle = closed ? t.expand : t.collapse;
  const Toggle = closed ? PanelLeftOpen : PanelLeftClose;
  const { byProject, recent } = chatLists(projects, chats);
  function chatLink(c: Chat) {
    const Icon = c.turns.some((t) => t.research)
      ? Telescope
      : c.turns.some((t) => t.focus || t.runId)
        ? FolderOpen
        : MessageSquare;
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
      </ChatLink>
    );
  }
  const nav = [
    [paths.home, SquarePen, say("New chat", "新建会话"), pathname === paths.home],
    [
      paths.workspaces,
      Layers3,
      say("Workspaces", "个人工作站"),
      pathname === paths.workspaces || pathname.startsWith(paths.workspaces + "/"),
    ],
    [paths.capabilities, Shapes, say("Capabilities", "能力"), pathname === paths.capabilities],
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
        {projects.length > 0 && (
          <div className="project-rail">
            <h2>{say("Projects", "项目")}</h2>
            {projects.map((project) => {
              const threads = byProject.get(project.id) ?? [];
              const name =
                project.name +
                (projects.some((p) => p.id !== project.id && p.name === project.name)
                  ? " · " + project.id
                  : "");
              const url = detail("project", project.id);
              return (
                <div key={project.id} className="chat-group">
                  <Link
                    className="navitem"
                    to={url}
                    title={name}
                    aria-current={pathname === url ? "page" : undefined}
                  >
                    <Folder size={15} />
                    <span>{name}</span>
                  </Link>
                  {!!threads.length && (
                    <details>
                      <summary aria-label={say("Chats in ", "展开项目会话 · ") + name}>
                        <small>{threads.length}</small>
                        <ChevronRight size={14} />
                      </summary>
                      {threads.map(chatLink)}
                    </details>
                  )}
                </div>
              );
            })}
          </div>
        )}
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
          <Settings2 size={18} />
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

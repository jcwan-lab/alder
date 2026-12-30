import { isCloud } from "../core/localModel";
import { desktopState, observeStorage, storageFailed } from "../core/ipc/desktop";
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { Outlet, Link, useLocation, useMatch, useNavigate } from "react-router-dom";
import { ArrowLeft, ChevronRight, Folder, MessageSquare, MessagesSquare, PanelRight, Search, SquarePen, Workflow } from "lucide-react";
import { AppearanceToggle } from "./AppearanceToggle";
import { ContextVisibility } from "../features/workbench/ChatContext";
import { Sidebar } from "./Sidebar";
import { FollowedChatProvider } from "../features/messages/FollowedChats";
import { useDesk } from "./Workspace";
import { detail, paths, newChatPath, projectDestination, resolveChatRoute, viewMode, type ViewMode } from "./navigation/paths";

export function AppLayout() {
  const location = useLocation();
  const { pathname } = location;
  const {
    restored,
    retry,
    projects,
    say,
    t,
    saved,
    connection,
    chats,
    reports,
    label,
    memoryHints,
    local,
  } = useDesk();
  const go = useNavigate();
  const storageError = useSyncExternalStore(observeStorage, storageFailed);
  const resume = useRef(desktopState.read().route);
  const chat = chats.find(c => pathname === detail("conversation", c.id));
  const composing = !!useMatch(paths.projectChat) || pathname === paths.newChat;
  const current = projects.find(p => p.id === chat?.projectId ||
    pathname === detail("project", p.id) || pathname.startsWith(detail("project", p.id) + "/"));
  useLayoutEffect(() => {
    if (!restored) {
      if (pathname !== paths.home) resume.current = "";
      return;
    }
    const path = resume.current;
    resume.current = "";
    if (path && pathname === paths.home) {
      const savedChat = resolveChatRoute(path, projects, chats);
      const last = projects.find(p => path === detail("project", p.id) ||
        path.startsWith(detail("project", p.id) + "/"));
      const destination = savedChat?.path ?? (last
        ? projectDestination("default", last.id, chats) : paths.workspaces);
      void go(destination, { replace: true });
      return;
    }
    if (chat || composing) desktopState.route(pathname);
    else if (current && resolveChatRoute(desktopState.read().route, projects, chats)?.projectId !== current.id)
      desktopState.route(projectDestination("default", current.id, chats));
  }, [restored, pathname, go, chats, projects, chat, composing, current]);
  const { enter } = memoryHints;
  useLayoutEffect(() => enter(chat?.id), [enter, chat?.id]);
  const cloud = isCloud(local.active?.provider);
  const searchTitle = say("Search records", "搜索记录");
  const inWorkspaces = pathname.startsWith(paths.workspaces);
  const workflow = useMatch(paths.workflows + "/*");
  const workflowProject = projects.find(p => p.id === workflow?.params.projectId);
  const workflowTitle = say("Workflows", "工作流");
  const [lastView, setLastView] = useState<ViewMode>("default");
  const view = viewMode(pathname, lastView);
  useLayoutEffect(() => setLastView(view), [view]);
  const [wide, setWide] = useState(() => matchMedia("(min-width: 1050px)").matches);
  const [contextOpen, setContextOpen] = useState(false);
  useEffect(() => {
    const media = matchMedia("(min-width: 1050px)");
    const update = () => setWide(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  useLayoutEffect(() => { setContextOpen(false); }, [pathname]);
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.isComposing || document.querySelector("dialog[open]")) return;
      const key = e.key.toLowerCase();
      if (key === "k" || (key === "n" && view === "default")) {
        e.preventDefault();
        void go(key === "k" ? paths.history : paths.newChat);
      }
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [go, view]);
  function switchView(next: ViewMode) {
    if (next === view) return;
    setLastView(next);
    if (next === "resident") {
      void go(paths.allWorkflows);
    } else {
      const last = resolveChatRoute(desktopState.read().route, projects, chats);
      void go(current && current.id !== last?.projectId
        ? projectDestination("default", current.id, chats) : last?.path ?? paths.workspaces);
    }
  }
  const isThread = !!chat || composing;
  const residentPage = !!workflow || pathname === paths.allWorkflows || pathname === paths.messages;
  const contextLabel = say("Chat context", "会话上下文");
  const createLabel = say("New chat", "新建会话");
  const title = pathname === paths.allWorkflows ? workflowTitle : pathname === paths.messages ? say("Messages", "消息") : composing ? say("New chat", "新建会话") : chat
    ? label(chat.title)
    : pathname.startsWith("/runs/")
      ? reports.some((r) => pathname === "/runs/" + r.id)
        ? say("Research report", "研究报告")
        : say("Task details", "任务详情")
      : workflowProject
        ? workflowTitle
      : inWorkspaces || pathname === paths.home
        ? current?.name ?? say("Projects", "项目")
        : pathname.startsWith(paths.settings)
          ? say("Settings", "设置")
          : pathname === paths.history
            ? searchTitle
            : say("Workbench", "工作台");
  return (
    <FollowedChatProvider>
    <div className={pathname === paths.home ? "shell at-home" : chat || composing ? "shell in-chat" : "shell"}>
      <Sidebar view={view} switchView={switchView} />
      <main className="main">
        <header className="top" data-tauri-drag-region="deep">
          {!(residentPage || isThread || pathname === paths.home || pathname === paths.workspaces) &&
            <button aria-label={say("Back", "返回")} className="icon" onClick={() => void go(-1)}><ArrowLeft size={16} /></button>}
          {residentPage ? (
            <Link className="crumb" to={paths.allWorkflows}><Workflow size={15} />
              <span>{workflowProject?.name ?? say("Resident", "常驻模式")}</span><ChevronRight size={13} /></Link>
          ) : isThread && (
            <Link className="crumb" to={current ? detail("projectOverview", current.id) : paths.workspaces}>
              {current ? <Folder size={15} /> : <MessageSquare size={15} />}
              <span>{current?.name ?? say("Chats", "会话")}</span><ChevronRight size={13} /></Link>
          )}
          <strong>{title}</strong>
          <Link
            to={cloud ? paths.models : paths.runtime}
            className="health"
            aria-label={t.connection + " · " + t[connection.phase]}
            title={cloud ? local.active?.endpoint : t.connection + " · " + t[connection.phase]}
          >
            <i className={"dot " + connection.phase} />
            {connection.phase === "ready"
              ? cloud
                ? local.active?.provider
                : t.local
              : t[connection.phase]}
            <ChevronRight size={13} />
          </Link>
          <Link to={paths.history} className="icon" aria-label={searchTitle} title={searchTitle}>
            <Search size={16} />
          </Link>
          {residentPage && <Link className="icon" to={pathname === paths.messages ? paths.allWorkflows : paths.messages}
            aria-label={pathname === paths.messages ? workflowTitle : say("Messages", "消息")}>
            {pathname === paths.messages ? <Workflow size={16} /> : <MessagesSquare size={16} />}
          </Link>}
          {isThread && <>
            <Link className="icon" to={newChatPath(current?.id)} title={createLabel} aria-label={createLabel}><SquarePen size={16} /></Link>
            <button className="icon" title={contextLabel} aria-label={contextLabel} aria-pressed={contextOpen}
              onClick={() => setContextOpen(!contextOpen)}><PanelRight size={16} /></button>
          </>}
          <AppearanceToggle />
        </header>
        {storageError && (
          <div role="alert">
            {say(
              "Local storage unavailable. Existing records are protected. New changes may not survive a restart.",
              "本机存储不可用，已保留原记录。新改动可能无法在重启后恢复。",
            )}
          </div>
        )}
        {!saved && <div role="alert">{t.unavailable}</div>}
        <ContextVisibility.Provider value={{ open: contextOpen, setOpen: setContextOpen, wide }}>
        <div className="workspace-pane">
          {restored || pathname.startsWith(paths.settings) ? <Outlet context={view} /> : connection.phase === "failed" ? (
            <div role="alert" className="content">
              <p>{say("Could not reach the local service.", "无法连接本机服务。")}</p>
              <button className="secondary" onClick={retry}>{t.retry}</button>
            </div>
          ) : <p role="status">{say("Loading projects…", "正在加载项目…")}</p>}
        </div>
        </ContextVisibility.Provider>
      </main>
    </div>
    </FollowedChatProvider>
  );
}

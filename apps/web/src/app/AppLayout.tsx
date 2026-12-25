import { isCloud } from "../core/localModel";
import { desktopState, observeStorage, storageFailed } from "../core/ipc/desktop";
import { useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { Outlet, Link, useLocation, useNavigate } from "react-router-dom";
import { ArrowLeft, ChevronRight, Layers3, PanelsTopLeft, Search } from "lucide-react";
import { AppearanceToggle } from "./AppearanceToggle";
import { Sidebar } from "./Sidebar";
import { useDesk } from "./Workspace";
import { paths } from "./navigation/paths";

export function AppLayout() {
  const location = useLocation();
  const { pathname } = location;
  const {
    restored,
    projects,
    stations,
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
  useLayoutEffect(() => {
    if (!restored) {
      if (pathname !== paths.home) resume.current = "";
      return;
    }
    const path = resume.current;
    resume.current = "";
    if (
      path &&
      pathname === paths.home &&
      (chats.some((c) => path === "/conversations/" + c.id) ||
        projects.some(
          (p) => path === "/workspaces/" + p.id || path === "/workspaces/" + p.id + "/conversations",
        ) ||
        stations.some((s) => path === "/workspaces/stations/" + s.id) ||
        reports.some((r) => path === "/runs/" + r.id) ||
        path === paths.workspaces)
    ) {
      void go(path);
      return;
    }
    if (
      pathname === paths.home ||
      pathname.startsWith("/workspaces") ||
      pathname.startsWith("/conversations/") ||
      pathname.startsWith("/runs/")
    )
      desktopState.route(pathname);
  }, [restored, pathname, go]);
  const chat = chats.find((c) => pathname === "/conversations/" + c.id);
  const { enter } = memoryHints;
  useLayoutEffect(() => enter(chat?.id), [enter, chat?.id]);
  const cloud = isCloud(local.active?.provider);
  const searchTitle = say("Search records", "搜索记录");
  const inWorkspaces = pathname.startsWith(paths.workspaces);
  const title = chat
    ? label(chat.title)
    : pathname.startsWith("/runs/")
      ? reports.some((r) => pathname === "/runs/" + r.id)
        ? say("Research report", "研究报告")
        : say("Task details", "任务详情")
      : inWorkspaces
        ? say("Personal workspaces", "个人工作站")
        : pathname.startsWith(paths.settings)
          ? say("Settings", "设置")
          : pathname === paths.history
            ? searchTitle
            : say("Workbench", "工作台");
  return (
    <div className={pathname === paths.home ? "shell at-home" : chat ? "shell in-chat" : "shell"}>
      <Sidebar />
      <main className="main">
        <header className="top">
          {pathname === paths.home ? (
            <PanelsTopLeft className="top-symbol" size={16} aria-hidden="true" />
          ) : (
            <button aria-label={say("Back", "返回")} className="icon" onClick={() => void go(-1)}>
              <ArrowLeft size={16} />
            </button>
          )}
          {pathname !== paths.workspaces && (
            <>
              {inWorkspaces && <Layers3 className="top-symbol" size={15} aria-hidden="true" />}
              <strong>{title}</strong>
            </>
          )}
          <Link
            to={cloud ? paths.models : paths.runtime}
            className="health"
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
        <div className="workspace-pane">
          <Outlet />
        </div>
      </main>
    </div>
  );
}

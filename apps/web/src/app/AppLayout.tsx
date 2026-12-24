import { Outlet, Link, useLocation, useNavigate } from "react-router-dom";
import { ArrowLeft, ChevronRight, PanelsTopLeft, Search } from "lucide-react";
import { AppearanceToggle } from "./AppearanceToggle";
import { Sidebar } from "./Sidebar";
import { useDesk } from "./Workspace";
import { paths } from "./navigation/paths";

export function AppLayout() {
  const location = useLocation();
  const { pathname } = location;
  const { say, t, saved, connection, chats, reports, label } = useDesk();
  const go = useNavigate();
  const chat = chats.find((c) => pathname === "/conversations/" + c.id);
  const searchTitle = say("Search records", "搜索记录");
  const title = chat
    ? label(chat.title)
    : pathname.startsWith("/runs/")
      ? reports.some((r) => pathname === "/runs/" + r.id)
        ? say("Research report", "研究报告")
        : say("Task details", "任务详情")
      : pathname.startsWith(paths.workspaces)
        ? say("Personal workspaces", "个人工作站")
        : pathname.startsWith(paths.settings)
          ? say("Settings", "设置")
          : pathname === paths.history
            ? searchTitle
            : pathname === paths.capabilities
              ? say("Capabilities", "能力")
              : say("Workbench", "工作台");
  return (
    <div className={pathname === paths.home ? "shell at-home" : "shell"}>
      <Sidebar />
      <main className="main">
        <header className="top">
          {pathname === paths.home ? (
            <PanelsTopLeft className="top-symbol" size={17} aria-hidden="true" />
          ) : (
            <button aria-label={say("Back", "返回")} className="icon" onClick={() => void go(-1)}>
              <ArrowLeft size={17} />
            </button>
          )}
          <strong>{title}</strong>
          <Link to={paths.runtime} className="health" title={t.connection + " · " + t[connection.phase]}>
            <i className={"dot " + connection.phase} />
            {connection.phase === "ready" ? t.local : t[connection.phase]}
            <ChevronRight size={13} />
          </Link>
          <Link to={paths.history} className="icon" aria-label={searchTitle} title={searchTitle}>
            <Search size={17} />
          </Link>
          <AppearanceToggle />
        </header>
        {!saved && <div role="alert">{t.unavailable}</div>}
        <Outlet />
      </main>
    </div>
  );
}

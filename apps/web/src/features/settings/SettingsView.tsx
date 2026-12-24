import { ModelSettings } from "./ModelSettings";
import { PreferencesSettings } from "./preferences/PreferencesSettings";
import { Link, useLocation } from "react-router-dom";
import { Activity, BookmarkCheck, Boxes, LockKeyhole, RefreshCw, ShieldCheck } from "lucide-react";
import { paths, scopePath } from "../../app/navigation/paths";
import { useDesk } from "../../app/Workspace";

export function SettingsView() {
  const { pathname, state } = useLocation();
  const { say, t, connection, retry, locale, reports, local } = useDesk();
  const ready = connection.phase === "ready";
  const pages = [
    [paths.models, Boxes, say("Models", "模型")],
    [paths.preferences, BookmarkCheck, say("Preferences", "偏好记忆")],
    [paths.privacy, LockKeyhole, say("Privacy", "隐私与授权")],
    [paths.runtime, Activity, t.runtime],
  ] as const;
  return (
    <div className="scroll">
      <section className="content">
        <h1>{say("Settings", "设置")}</h1>
        <div className="tabs">
          {pages.map(([to, Icon, name]) => (
            <Link key={to} replace to={to} aria-current={pathname === to ? "page" : undefined}>
              <Icon size={16} />
              {name}
            </Link>
          ))}
        </div>
        {pathname === paths.models && <ModelSettings />}
        {pathname === paths.preferences && <PreferencesSettings />}
        {pathname === paths.privacy && (
          <section className="card settings">
            <h2>
              <ShieldCheck size={18} />
              {say("Research privacy", "研究隐私")}
            </h2>
            <p>
              {say(
                "Research runs locally on samples or pasted tables. Chat uses a separate connection.",
                "研究只在本机分析示例或粘贴的表格。聊天模型的连接独立管理。",
              )}
            </p>
            {reports.some((report) => report.id === state?.studyId) && (
              <Link to={scopePath(state.studyId)} replace>
                {say("Return to study access", "返回本次研究的访问范围")}
              </Link>
            )}
            <div className="row">
              {say("Web and folders", "网站与目录")}
              <b>{say("No access", "不访问")}</b>
            </div>
            <div className="row">
              {say("Model review", "模型复核")}
              <b>{say("Off", "未启用")}</b>
            </div>
            <div className="row">
              {say("Pasted data", "粘贴数据")}
              <b>{say("Temporary", "仅本次")}</b>
            </div>
            <div className="row">
              {say("Chat endpoint", "聊天端点")}
              <b>{local.active ? local.active.endpoint : say("Off", "已关闭")}</b>
            </div>
          </section>
        )}
        {pathname === paths.runtime && (
          <section className="card settings">
            <h2>
              {t.connection}
              <span className="badge">
                <i className={"dot " + connection.phase} />
                {t[connection.phase]}
              </span>
            </h2>
            <p>{t.privacy}</p>
            {[
              [t.desktop, "Tauri 2"],
              [t.version, ready ? "Python Sidecar · v" + connection.health.version : "—"],
              [t.storage, ready ? "SQLite" : "—"],
              [t.channel, ready ? t.pipes : "—"],
            ].map(([k, v]) => (
              <div className="row" key={k}>
                {k}
                <b>{v}</b>
              </div>
            ))}
            <div className="row">
              <small role="status">
                {ready
                  ? t.checked + " · " + connection.time.toLocaleTimeString(locale)
                  : connection.phase === "preview"
                    ? t.browser
                    : connection.phase === "failed"
                      ? t.error
                      : t.checking}
              </small>
              {connection.phase !== "preview" && (
                <button className="secondary" disabled={connection.phase === "checking"} onClick={retry}>
                  <RefreshCw size={15} />
                  {t.retry}
                </button>
              )}
            </div>
          </section>
        )}
      </section>
    </div>
  );
}

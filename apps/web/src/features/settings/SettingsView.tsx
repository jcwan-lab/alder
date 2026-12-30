import { PersonalFeishu } from "./PersonalFeishu";
import { ModelSettings } from "./ModelSettings";
import { PreferencesSettings } from "./preferences/PreferencesSettings";
import { Link, useLocation } from "react-router-dom";
import { Activity, BookmarkCheck, Boxes, LockKeyhole, Plug, RefreshCw, ShieldCheck } from "lucide-react";
import { paths, scopePath } from "../../app/navigation/paths";
import { useDesk } from "../../app/Workspace";

export function SettingsView() {
  const { pathname, state } = useLocation();
  const { say, t, connection, retry, locale, reports, local,saveChat } = useDesk();
  const ready = connection.phase === "ready";
  const pages = [
    [paths.models, Boxes, say("Models", "模型")],
    [paths.connections, Plug, say("Connections", "连接")],
    [paths.preferences, BookmarkCheck, say("Preferences", "偏好记忆")],
    [paths.privacy, LockKeyhole, say("Privacy", "隐私与授权")],
    [paths.runtime, Activity, t.runtime],
  ] as const;
  return (
    <div className="scroll">
      <section className="content settings-page">
        <h1>{say("Settings", "设置")}</h1>
        <div className="tabs settings-tabs">
          {pages.map(([to, Icon, name]) => (
            <Link key={to} replace to={to} aria-current={pathname === to ? "page" : undefined}>
              <Icon size={16} />
              {name}
            </Link>
          ))}
        </div>
        {pathname === paths.models && <ModelSettings />}
        {pathname === paths.connections && <PersonalFeishu />}
        {pathname === paths.preferences && <PreferencesSettings />}
        {pathname === paths.privacy && (
          <section className="card settings">
            <h2>
              <ShieldCheck size={18} />
              {say("Project privacy", "项目隐私")}
            </h2>
            <p>
              {say(
                "Linking a project folder does not enable automatic search. Each cloud provider needs approval before automatic sharing. Revoke access in chat permissions.",
                "关联项目目录后，自动检索默认关闭。自动发送片段前会逐家确认云端服务商，可在会话权限中撤销。",
              )}
            </p>
            {reports.some((report) => report.id === state?.studyId) && (
              <Link to={scopePath(state.studyId)} replace>
                {say("Return to study access", "返回本次研究的访问范围")}
              </Link>
            )}
            <div className="row">
              {say("New messages and drafts","新问答和输入草稿")}
              <b>{saveChat?say("Save locally","本机保存"):say("Temporary","临时")}</b>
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

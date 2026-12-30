import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FolderSearch, ShieldCheck } from "lucide-react";
import { useDesk } from "../../app/Workspace";
import type { Station } from "../../core/preview/research";
import { desktop } from "../../core/ipc/sample";
import "./workspaceAccess.css";

type Props = {
  station?: Station;
  paused?: boolean;
  // On the task overview the composer already refreshes this same grant.
  sharedStatus?: boolean;
  onDecision?: (choice: "cancel" | "skip" | "allow") => void;
};

export function WorkspaceAccess({ station, paused, sharedStatus, onDecision }: Props) {
  const { workspaceAccess, local, say, refreshContext, contextEpoch } = useDesk();
  const dialog = useRef<HTMLDialogElement>(null);
  const [confirm, setConfirm] = useState<"allow" | "stop">();
  const id = desktop && station?.folder ? station.id : undefined;
  const { load } = workspaceAccess;
  const asking = !!onDecision;
  useEffect(() => {
    if (id && !asking && !sharedStatus) void load(id);
  }, [id, load, contextEpoch, asking, sharedStatus]);
  useEffect(() => {
    if (asking || confirm) dialog.current?.showModal();
  }, [asking, confirm]);
  if (!id || !station) return null;
  const state = workspaceAccess.get(id);
  const active = local.active;
  const stop = confirm === "stop";
  const busy = !state || state.pending;
  const enabled = !!state?.grant;
  function close() {
    dialog.current?.close();
    setConfirm(undefined);
    onDecision?.("cancel");
  }
  return (
    <>
      {!asking && (
        <div className="workspace-access">
          <ShieldCheck size={15} />
          {busy ? (
            say("Checking access…", "正在核对权限…")
          ) : state.error ? (
            <>
              <small role="alert">
                {say("Cannot verify folder access.", "无法核验原目录，请检查位置和权限。")}
              </small>
              <button type="button" className="subtle" onClick={() => void load(id)}>
                {say("Retry", "重试")}
              </button>
            </>
          ) : (
            <small>
              {station.folder} ·{" "}
              {enabled
                ? paused
                  ? say("Paused this turn", "本轮暂停自动检索")
                  : say("Read-only", "只读检索")
                : state.readable
                  ? say("Local read-only access", "本机只读")
                  : say("Search off", "未授权检索")}
            </small>
          )}
          {!busy && !state.error && !state.readable && !active && (
            <button type="button" className="secondary" onClick={() => void load(id, "allow")}>
              {say("Allow read-only search for all projects on this Mac", "允许所有项目在本机只读检索")}
            </button>
          )}
          {!busy && !enabled && active && !state.error && (
            <button type="button" className="secondary" onClick={() => setConfirm("allow")}>
              <FolderSearch size={14} />
              {say("Allow ", "允许 ") + active.provider + say(" to use excerpts", " 参考相关片段")}
            </button>
          )}
          {!busy && (state.readable || state.error) && (
            <button type="button" className="subtle" onClick={() => setConfirm("stop")}>
              {say("Revoke access", "撤销授权")}
            </button>
          )}
        </div>
      )}
      {(asking || confirm) &&
        createPortal(
          <dialog
            ref={dialog}
            className="card study-dialog workspace-consent"
            aria-label={say("Folder access", "目录访问权限")}
            onCancel={close}
          >
            <h2>
              {stop
                ? say("Revoke folder access?", "撤销目录授权？")
                : say("Let ", "允许 ") +
                  active?.provider +
                  say(" use this folder?", " 参考目录资料？")}
            </h2>
            <strong>
              {station.name} · {station.folder}
              {!stop && " → " + active?.endpoint}
            </strong>
            <p>
              {stop
                ? say(
                    "All projects and providers linked to this folder will lose automatic search. Saved chats and original files stay unchanged.",
                    "关联此目录的所有项目和服务商都将停止自动检索。已保存的会话和原文件保留。",
                  )
                : say(
                    "Projects linked to this folder can search documents and code read-only. Relevant background, relative filenames and excerpts may be sent to this provider. Up to three extra model calls per turn may incur charges.",
                    "关联此目录的所有项目均可只读检索文档和代码。相关背景、相对文件名及片段可发送给该服务商。每轮最多额外调用模型三次，可能产生费用。",
                  )}
            </p>
            {!stop && (
              <p>
                {say(
                  "Approval persists across restarts. Revoke in chat permissions anytime.",
                  "仅需确认一次，重启后仍有效。可随时在会话权限中撤销。",
                )}
              </p>
            )}
            <div className="row">
              <button type="button" className="subtle" onClick={close}>
                {say("Cancel", "取消")}
              </button>
              {onDecision && (
                <button
                  type="button"
                  className="secondary"
                  onClick={() => {
                    onDecision("skip");
                  }}
                >
                  {say("Send without search", "仅本次不检索")}
                </button>
              )}
              <button
                type="button"
                className="primary"
                disabled={busy}
                onClick={() => {
                  setConfirm(undefined);
                  void load(id, stop ? "stop" : "allow").then(() => {
                    if (stop) void refreshContext();
                  });
                  onDecision?.("allow");
                }}
              >
                {stop
                  ? say("Revoke", "确认撤销")
                  : asking
                    ? say("Allow and send", "允许并发送")
                    : say("Allow", "允许")}
              </button>
            </div>
          </dialog>,
          document.body,
        )}
    </>
  );
}

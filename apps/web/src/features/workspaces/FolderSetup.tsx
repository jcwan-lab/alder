import { useRef, useState } from "react";
import { ChevronRight, FolderOpen, Sparkles } from "lucide-react";
import { useDesk } from "../../app/Workspace";
import { desktop } from "../../core/ipc/sample";
import { discardWorkspace, inspectWorkspace } from "../../core/ipc/workspaces";
import { fieldLimits } from "../../core/preview/projectTemplates";

type StartProps = {
  busy: boolean;
  setBusy: (value: boolean) => void;
  startBlank: () => void;
  registered: (id: string) => void;
};

export function WorkspaceStart({ busy, setBusy, startBlank, registered }: StartProps) {
  const { say, registerStation } = useDesk();
  const [failed, setFailed] = useState(false);
  const pending = useRef(false);
  async function register() {
    if (pending.current || !desktop) return;
    pending.current = true;
    setBusy(true);
    setFailed(false);
    let id: string | undefined;
    try {
      const folder = await inspectWorkspace();
      if (!folder) return;
      id = folder.workspace_id;
      const name = folder.label
        .trim()
        .slice(0, fieldLimits.name)
        .replace(/[\uD800-\uDBFF]$/, "")
        .trimEnd();
      await registerStation(id, { name, template: "custom" }, false);
    } catch {
      if (id) await discardWorkspace(id).catch(() => {});
      setFailed(true);
      return;
    } finally {
      pending.current = false;
      setBusy(false);
    }
    registered(id);
  }
  return (
    <div className="workspace-start">
      <div className="template-grid">
        <button disabled={busy} onClick={startBlank}>
          <span className="template-icon">
            <Sparkles size={19} />
          </span>
          <span>
            <strong>{say("Start from scratch", "从零开始")}</strong>
            <small>
              {say(
                "Describe your work and goals. Refine the background with ALDER, then review it together.",
                "说说你在做什么、想达成什么目标。和 ALDER 一起完善背景，预览后再创建。",
              )}
            </small>
          </span>
          <ChevronRight size={17} />
        </button>
        <button className="register-folder" disabled={busy || !desktop} onClick={register}>
          <span className="template-icon">
            <FolderOpen size={19} />
          </span>
          <span>
            <strong>
              {busy
                ? say("Registering…", "正在注册…")
                : say("Open an existing folder", "打开已有文件夹")}
            </strong>
            <small>
              {desktop
                ? say(
                    "Start a project right away. Choosing a folder gives all projects here ongoing read-only search of its code and documents.",
                    "选好目录就能开始项目。此工作站下的所有项目都可持续只读检索其中的代码和文档。",
                  )
                : say(
                    "Open the desktop app to register a local folder.",
                    "请在桌面应用中注册本地文件夹。",
                  )}
            </small>
          </span>
          <ChevronRight size={17} />
        </button>
      </div>
      {desktop && (
        <p>
          {say(
            "Access survives restarts. Local models can use relevant excerpts automatically. Each cloud provider needs your approval first. Revoke anytime in chat permissions. Files stay unchanged.",
            "授权重启后仍有效，可在会话权限中撤销。本机模型可自动参考相关片段，发送给云端服务商前会逐家征得同意。不会修改文件。",
          )}
        </p>
      )}
      {failed && (
        <p role="alert">
          {say(
            "Could not register this folder. Check folder access and whether it is already registered.",
            "注册失败，请检查文件夹权限，或确认它是否已注册。",
          )}
        </p>
      )}
    </div>
  );
}

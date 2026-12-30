import { useEffect, useState } from "react";
import { FolderOpen } from "lucide-react";
import { useDesk } from "../../app/Workspace";
import { discardWorkspace, inspectWorkspace, type FolderPreview } from "../../core/ipc/workspaces";

type Props = {
  folder?: FolderPreview;
  picking: boolean;
  disabled: boolean;
  busy: (value: boolean) => void;
  change: (value?: FolderPreview) => void;
};

export function FolderSetup({ folder, picking, disabled, busy, change }: Props) {
  const { say } = useDesk();
  const [failed, setFailed] = useState(false);
  useEffect(() => () => {
    if (folder) void discardWorkspace(folder.workspace_id).catch(() => {});
  }, [folder]);
  async function choose() {
    if (folder) return change();
    busy(true);
    setFailed(false);
    try {
      const selection = await inspectWorkspace();
      if (selection) change(selection);
    } catch {
      setFailed(true);
    } finally {
      busy(false);
    }
  }
  return (
    <div>
      <button className="subtle" type="button" disabled={disabled || picking} onClick={() => void choose()}>
        <FolderOpen size={15} /> {folder ? folder.label + say(" · Remove", " · 移除") : say("Link folder (optional)", "关联目录（可选）")}
      </button>
      <small>{say(
        "Multiple projects can use this folder. Selection checks README.md, AGENTS.md and BACKGROUND.md locally. Search is off by default for each project.",
        "同一目录可关联多个项目。选择时仅在本机检查 README.md、AGENTS.md 和 BACKGROUND.md。各项目的自动检索默认关闭。",
      )}</small>
      {failed && <small role="alert">{say("Check folder access and try again.", "请核对目录权限后重试。")}</small>}
    </div>
  );
}

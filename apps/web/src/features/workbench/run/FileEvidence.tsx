import { useEffect, useRef } from "react";
import { X } from "lucide-react";
import { useDesk } from "../../../app/Workspace";
import type { SampleFile } from "../../../core/ipc/sample";

export function FileEvidence({ item, close }: { item: SampleFile; close: () => void }) {
  const { say } = useDesk();
  const panel = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = panel.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={panel}
      className="evidence"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      aria-label={say("File evidence", "文件依据")}
    >
      <div className="row">
        <h2>{say("File evidence", "文件依据")}</h2>
        <button className="icon" onClick={close} aria-label={say("Close", "关闭")}>
          <X size={18} />
        </button>
      </div>
      <h3>{item.name}</h3>
      <p>{say("PDF · First page", "PDF · 首页")}</p>
      <blockquote>{item.evidence}</blockquote>
      <p>
        {item.duplicate
          ? say(
              "Its SHA-256 matches scan_02.pdf. Keep this copy in place.",
              "哈希值与 scan_02.pdf 相同，保留副本。",
            )
          : item.name === "scan_03.pdf"
            ? say("No reliable date. Keep in place for manual review.", "日期不明，保留原件供人工核对。")
            : say("The invoice date supports a December folder.", "票据上的日期支持按十二月归档。")}
      </p>
      <small>{say("Nothing was sent to a model.", "未向模型发送任何内容。")}</small>
    </dialog>
  );
}

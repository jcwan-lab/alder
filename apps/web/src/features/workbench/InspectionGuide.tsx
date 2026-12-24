import { ArrowRight, ScanSearch } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useDesk } from "../../app/Workspace";
import { detail } from "../../app/navigation/paths";
import { desktop } from "../../core/ipc/sample";
import { scenarios, type Focus } from "../../core/preview/fileOrganization";

export function InspectionGuide({ chatId, initial }: { chatId: string; initial: Focus }) {
  const { say, label, start } = useDesk();
  const go = useNavigate();
  const [focus, setFocus] = useState(initial);
  return (
    <div className="card sample">
      <h3>
        <ScanSearch size={18} />
        {say("Sample receipts", "示例票据")}
      </h3>
      <p>
        {desktop
          ? say(
              "Inspect four synthetic PDFs locally. No model or personal folder is used.",
              "在本机巡检四份合成 PDF，不调用模型，不访问个人文件夹。",
            )
          : say(
              "Web preview uses four example records. No files will be opened.",
              "网页预览使用四条模拟记录，不会打开文件。",
            )}
      </p>
      <fieldset>
        <legend>{say("Show first", "优先查看")}</legend>
        <div className="tabs compact">
          <button aria-pressed={focus === "all"} onClick={() => setFocus("all")}>
            {say("All", "全部")}
          </button>
          {scenarios.map(({ id, name }) => (
            <button key={id} aria-pressed={focus === id} onClick={() => setFocus(id)}>
              {label(name)}
            </button>
          ))}
        </div>
      </fieldset>
      <button className="primary" onClick={() => void go(detail("run", start(chatId, focus)))}>
        {say("Start read-only inspection", "开始只读巡检")}
        <ArrowRight size={15} />
      </button>
    </div>
  );
}

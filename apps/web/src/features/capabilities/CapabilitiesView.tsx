import { ShieldCheck } from "lucide-react";
import { useDesk } from "../../app/Workspace";
import { ResearchChoices } from "../research/ResearchChoices";

export function CapabilitiesView() {
  const { say } = useDesk();
  return (
    <div className="scroll">
      <section className="content research-catalog">
        <h1>{say("Deep research", "深度研究")}</h1>
        <p>
          {say(
            "Choose a research area or explore an example. Review what your data can support before you start.",
            "选一个研究方向，也可以先看示例。开始前，你会看到这次能分析什么。",
          )}
        </p>
        <ResearchChoices />
        <aside className="scope">
          <ShieldCheck size={17} />
          <div>
            <h2>{say("Local analysis", "本机分析")}</h2>
            <p>
              {say(
                "Try fictional data or paste a table. No web searches, file access or model calls.",
                "可以先体验合成示例，也可以粘贴表格。当前不联网搜索、不读取文件、不调用模型。",
              )}
            </p>
          </div>
        </aside>
      </section>
    </div>
  );
}

import { Link } from "react-router-dom";
import { ArrowLeft, ShieldCheck } from "lucide-react";
import { useDesk } from "../../app/Workspace";
import { detail, paths } from "../../app/navigation/paths";
import type { Report } from "../../core/preview/research";
import { comparison } from "../../core/preview/comparisons";

export function ResearchScope({ report }: { report: Report }) {
  const { say, label } = useDesk();
  const data = report.source === "paste";
  const rows = report.facts?.length ?? report.posts.length;
  const facts = comparison(report.goal);
  return (
    <div className="scroll">
      <section className="content research-scope">
        <div className="row">
          <h1>{say("Access scope", "访问范围")}</h1>
          <Link className="secondary" replace to={detail("run", report.id)}>
            <ArrowLeft size={14} />
            {say("View study", "查看研究")}
          </Link>
        </div>
        <p>
          {label(report.title)} · {report.id.slice(0, 8)}
        </p>
        <div className="card settings">
          <h2>
            <ShieldCheck size={18} />
            {say("Read-only research", "只读研究")}
          </h2>
          <dl>
            <dt>{say("Source", "资料来源")}</dt>
            <dd>
              {data
                ? say("Table you pasted", "你粘贴的表格")
                : say("Built-in fictional sample", "内置合成示例")}{" "}
              · {rows} {say("rows", "行")}
            </dd>
            <dt>{say("Purpose", "用途")}</dt>
            <dd>
              {facts
                ? say(
                    "Match metrics, units and conditions to calculate differences.",
                    "按指标、单位和口径分组，计算差值。",
                  )
                : say("Calculate median likes by account and topic.", "按账号与选题计算点赞中位数。")}
            </dd>
            <dt>{say("Processing", "计算范围")}</dt>
            <dd>
              {report.backend
                ? data
                  ? say(
                      "Only numeric IDs and values go to local Python. Labels stay on this device.",
                      "仅将数字编号和数值传给本机 Python，原始标签留在本机。",
                    )
                  : say("Local Python uses the built-in sample.", "本机 Python 使用内置样例计算。")
                : report.retained ? say("Saved report on this Mac.","已保存在本机的报告。") : say("Calculated in this window.", "在当前窗口中计算。")}
            </dd>
            <dt>{say("Limits", "访问限制")}</dt>
            <dd>
              {say(
                "No website or personal folder access. No data sent to a model, even when chat is connected.",
                "不访问网站或个人目录。即使聊天已连接模型，也不会向模型发送研究资料。",
              )}
            </dd>
            <dt>{say("Retention", "保留方式")}</dt>
            <dd>
              {report.backend?.keep
                ? say(
                    "Sample and progress saved on this Mac. Resume manually after restart.",
                    "示例与进度已保存在本机，重启后手动继续。",
                  )
                : report.retained ? say("Save completed report and data locally.","完成后在本机保存报告和表格数据。") : say("Temporary. Closing the session clears this study.", "临时研究，关闭窗口后清除。")}
            </dd>
          </dl>
          <Link to={paths.privacy} state={{ studyId: report.id }}>
            {say("Privacy settings", "隐私设置")}
          </Link>
        </div>
      </section>
    </div>
  );
}

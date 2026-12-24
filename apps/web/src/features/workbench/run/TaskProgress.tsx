import { Check, ChevronRight, ShieldCheck } from "lucide-react";
import { Link } from "react-router-dom";
import { useDesk } from "../../../app/Workspace";
import { scopePath } from "../../../app/navigation/paths";
import type { Report } from "../../../core/preview/research";
import { studySteps } from "../../../core/preview/taskView";
import { TaskStatus } from "../../../core/enums";

export function Steps({
  labels,
  index,
  done = false,
  stopped = false,
}: {
  labels: string[];
  index: number;
  done?: boolean;
  stopped?: boolean;
}) {
  const { say } = useDesk();
  if (index < 0) return null;
  return (
    <ol className="flow-steps" aria-label={say("Progress", "进度")}>
      {labels.map((text, i) => {
        const complete = i < index || done;
        return (
          <li
            key={i}
            className={complete ? "past" : i !== index ? "" : stopped ? "stopped" : "current"}
            aria-current={i === index && !done ? "step" : undefined}
          >
            <span>{complete ? <Check size={13} /> : i + 1}</span>
            {text}
          </li>
        );
      })}
    </ol>
  );
}

export function StudyProgress({ report }: { report: Report }) {
  const { label, say } = useDesk();
  const { labels, index } = studySteps(report);
  const status = report.backend?.status;
  return (
    <>
      <Steps
        labels={labels.map(label)}
        index={index}
        done={!status || status === TaskStatus.COMPLETED}
        stopped={status === TaskStatus.CANCELLED || status === TaskStatus.FAILED}
      />
      <div className="scope-line">
        <small>{say("Local calculations · No model review", "本机计算 · 未经模型复核")}</small>
        <AccessLink id={report.id} />
      </div>
    </>
  );
}

export function AccessLink({ id }: { id: string }) {
  const { say } = useDesk();
  return (
    <Link to={scopePath(id)} className="scope-link">
      <ShieldCheck size={15} />
      {say("Access scope", "访问范围")}
      <ChevronRight size={13} />
    </Link>
  );
}

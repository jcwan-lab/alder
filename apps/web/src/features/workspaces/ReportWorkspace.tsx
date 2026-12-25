import { ArrowUpRight, CheckCircle2, Layers3, Plus } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { useDesk } from "../../app/Workspace";
import { detail } from "../../app/navigation/paths";
import { reportProject } from "../../core/preview/projects";
import type { Report } from "../../core/preview/research";
import { ProjectDialog } from "./ProjectDialog";

export function ReportWorkspace({ report }: { report: Report }) {
  const { projects, applyProject, say } = useDesk();
  const [mode, setMode] = useState<"create" | "link">();
  const project = projects.find((p) => p.id === reportProject(report));
  if (project) {
    return (
      <Link className="project-linked" to={detail("project", project.id)}>
        <CheckCircle2 size={17} />
        <span>
          {say("In project", "已加入项目")} · {project.name} · {project.id.slice(0, 8)}
        </span>
        <ArrowUpRight size={16} />
      </Link>
    );
  }
  const dismissed = report.dismissedProjectPrompt;
  return (
    <aside className={dismissed ? "project-reopen" : "card project-prompt"}>
      {!dismissed && (
        <>
          <div className="row">
            <strong>
              <Layers3 size={17} />
              {say("Keep following this topic?", "还想继续跟进这个方向吗？")}
            </strong>
            <span className="badge">{say("Link report","关联报告")}</span>
          </div>
          <p>
            {say(
              "Add this report to an existing project or link it when you send the first message in a new one.",
              "加入已有项目，或新建项目并在发送第一条消息时关联这份报告。",
            )}
          </p>
        </>
      )}
      <div className="project-actions">
        <button
          className={dismissed ? "subtle" : "primary"}
          aria-haspopup="dialog"
          onClick={() => setMode("create")}
        >
          <Plus size={15} />
          {say("New project", "新建项目")}
        </button>
        {projects.length > 0 && (
          <button
            className={dismissed ? "subtle" : "secondary"}
            aria-haspopup="dialog"
            onClick={() => setMode("link")}
          >
            {say("Add to existing project", "加入已有项目")}
          </button>
        )}
        {!dismissed && (
          <button className="subtle" onClick={() => applyProject({ kind: "dismiss", reportId: report.id })}>
            {say("Just this once", "仅本次")}
          </button>
        )}
      </div>
      {mode && <ProjectDialog action={{ kind: mode, report }} close={() => setMode(undefined)} />}
    </aside>
  );
}

import { ArrowRight, Folder } from "lucide-react";
import { Link, useLocation } from "react-router-dom";
import { useDesk } from "../../app/Workspace";
import { detail } from "../../app/navigation/paths";
import type { Project } from "../../core/preview/research";
import { MessageComposer } from "./MessageComposer";

export function WorkbenchView({ project }: { project?: Project }) {
  const { say } = useDesk();
  const location = useLocation();
  return (
    <div className={project ? "thread new-project-chat" : "thread"}>
      {project && (
        <Link className="project-return" to={detail("project", project.id)}>
          <span className="project-return-kind">
            <Folder size={12} aria-hidden="true" />
            {say("Project", "项目")}
          </span>
          <span className="project-return-name">{project.name}</span>
          <ArrowRight size={13} aria-hidden="true" />
        </Link>
      )}
      <div className="scroll welcome">
        <section>
          <img src="/alder.svg" width="100" height="100" alt="" />
          <h1>
            {project
              ? say("What would you like to discuss?", "这次想聊点什么？")
              : say("What would you like to work on today?", "今天，我们一起做点什么？")}
          </h1>
        </section>
      </div>
      <div className="compose-bottom">
        <MessageComposer key={location.key} project={project} />
      </div>
    </div>
  );
}

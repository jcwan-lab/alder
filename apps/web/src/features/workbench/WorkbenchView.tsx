import { ChatContext } from "./ChatContext";
import { Folder, MessageSquare } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { useDesk } from "../../app/Workspace";
import { newChatPath } from "../../app/navigation/paths";
import { Select } from "../../components/Select";
import type { Project } from "../../core/preview/research";
import { MessageComposer } from "./MessageComposer";

export function WorkbenchView({ project }: { project?: Project }) {
  const { say, projects } = useDesk();
  const go = useNavigate();
  return (
    <div className="chat-layout">
    <div className="thread">
      <div className="scroll welcome">
        <section>
          <img src="/alder.svg" width="48" height="48" alt="" />
          <h1>{say("What would you like to discuss?", "这次想聊点什么？")}</h1>
          {projects.length > 0 && (
            <Select
              className="chat-scope"
              size="compact"
              ariaLabel={say("Chat project", "会话归属")}
              value={project?.id ?? ""}
              options={[
                { value: "", label: say("No project", "不归入项目"), icon: <MessageSquare size={14} /> },
                ...projects.map(p => ({
                  value: p.id,
                  label: projects.some(other => other.id !== p.id && other.name === p.name)
                    ? p.name + " · " + p.id.slice(0, 8) : p.name,
                  icon: <Folder size={14} />,
                })),
              ]}
              onChange={id => {
                if (id !== (project?.id ?? "")) void go(newChatPath(id), { replace: true });
              }}
            />
          )}
        </section>
      </div>
      <div className="compose-bottom">
        <MessageComposer key={project?.id ?? ""} project={project} />
      </div>
    </div>
    <ChatContext project={project} />
    </div>
  );
}

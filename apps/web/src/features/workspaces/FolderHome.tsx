import { useState } from "react";
import { FilePenLine, Settings2, Trash2 } from "lucide-react";
import { Link } from "react-router-dom";
import { useDesk } from "../../app/Workspace";
import { detail } from "../../app/navigation/paths";
import type { Project } from "../../core/preview/research";
import { ProjectDialog } from "./ProjectDialog";
import { DeleteProjectDialog } from "./DeleteDialogs";

export function FolderSettings({ target }: { target: Project }) {
  const { say, editorDrafts } = useDesk();
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const draft = editorDrafts.current.has(target.id);
  const close = () => setEditing(false);
  return (
    <details className="folder-settings">
      <summary>
        <Settings2 size={15} />
        {say("Project settings", "项目设置")}
        {draft && <span className="badge">{say("Draft", "有草稿")}</span>}
      </summary>
      <div className="row">
        <small>
          {say("Your original files stay unchanged.", "不修改目录中的原文件。")}
        </small>
        {!draft && (
          <button className="subtle" aria-haspopup="dialog" onClick={() => setEditing(true)}>
            {say("Edit details", "编辑信息")}
          </button>
        )}
        <Link
          className="project-more"
          to={detail("projectEditor", target.id)}
        >
          <FilePenLine size={14} />
          {say("Project notes", "项目说明")}
        </Link>
        {!draft && (
          <button
            type="button"
            className="subtle danger-subtle"
            aria-haspopup="dialog"
            onClick={() => setDeleting(true)}
          >
            <Trash2 size={14} />
            {say("Delete project", "删除项目")}
          </button>
        )}
      </div>
      {editing && <ProjectDialog action={{ kind: "edit", project: target }} close={close} />}
      {deleting && <DeleteProjectDialog project={target} close={() => setDeleting(false)} />}
    </details>
  );
}

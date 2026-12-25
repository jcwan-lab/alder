import { lazy, Suspense, useEffect, useId, useRef, useState, type ComponentProps } from "react";
import { useNavigate } from "react-router-dom";
import { detail } from "../../app/navigation/paths";
import { createPortal } from "react-dom";
import { Check, Layers3, X } from "lucide-react";
import { useDesk } from "../../app/Workspace";
import type { Project, Report } from "../../core/preview/research";
import { reportProject } from "../../core/preview/projects";

const Wizard = lazy(() =>
  import("./ProjectWizard").then(({ ProjectWizard }) => ({ default: ProjectWizard })),
);

export function ProjectWizard(props: ComponentProps<typeof Wizard>) {
  const { say } = useDesk();
  return (
    <Suspense fallback={<p role="status">{say("Opening setup…", "正在打开向导…")}</p>}>
      <Wizard {...props} />
    </Suspense>
  );
}

type Action =
  | { kind: "create"; report?: Report }
  | { kind: "link"; report: Report }
  | { kind: "edit"; project: Project };

export function ProjectDialog({ action, close }: { action: Action; close: () => void }) {
  const { stations, say } = useDesk();
  const go = useNavigate();
  const dialog = useRef<HTMLDialogElement>(null);
  function choose(id: string) {
    if (action.kind !== "create") return;
    close();
    void go(detail("newProject", id), { state: { reportId: action.report?.id } });
  }
  const [creatingStation, setCreatingStation] = useState(false);
  const pickStation = action.kind === "create" && stations.length > 0 && !creatingStation;
  useEffect(() => {
    if (!pickStation) return;
    const panel = dialog.current!;
    panel.showModal();
    return () => panel.close();
  }, [pickStation]);
  if (action.kind === "link") return <LinkReport report={action.report} close={close} />;
  if (action.kind === "edit") {
    const station = stations.find((s) => s.id === action.project.stationId);
    return station ? (
      <ProjectWizard kind="project" parent={station} project={action.project} close={close} />
    ) : null;
  }
  if (!pickStation)
    return <ProjectWizard key="station" kind="station" onCreated={choose} close={close} />;
  return createPortal(
    <dialog
      ref={dialog}
      className="card study-dialog project-dialog"
      aria-label={say("Choose workspace", "选择工作站")}
      onCancel={close}
    >
      <h2>{say("Which workspace should this project use?", "这个项目使用哪个工作站？")}</h2>
      <div className="project-options">
        {stations.map((s) => (
          <button className="secondary" key={s.id} onClick={() => choose(s.id)}>
            {s.name} · {s.folder ?? s.id}
          </button>
        ))}
      </div>
      <div className="row">
        <button className="subtle" onClick={close}>
          {say("Cancel", "取消")}
        </button>
        <button className="primary" onClick={() => setCreatingStation(true)}>
          {say("New workspace", "新建工作站")}
        </button>
      </div>
    </dialog>,
    document.body,
  );
}

function LinkReport({ report, close }: { report: Report; close: () => void }) {
  const { say, label, projects, reports, applyProject, stations } = useDesk();
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [target, setTarget] = useState("");
  const chosen = projects.find((p) => p.id === target);

  useEffect(() => {
    const panel = dialog.current!;
    panel.showModal();
    return () => panel.close();
  }, []);
  function cancel() {
    dialog.current?.close();
    close();
  }
  return createPortal(
    <dialog
      ref={dialog}
      className="card study-dialog project-dialog"
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        cancel();
      }}
    >
      <div className="row">
        <span className="study-label">
          <Layers3 size={17} />
          {say("Link report", "关联报告")}
        </span>
        <button className="icon" onClick={cancel} aria-label={say("Close", "关闭")}>
          <X size={17} />
        </button>
      </div>
      <h2 id={titleId}>{say("Add to project", "加入已有项目")}</h2>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!chosen) return;
          applyProject({ kind: "link", reportId: report.id, projectId: target });
          cancel();
        }}
      >
        <div className="project-reference">
          <strong>{label(report.title)}</strong>
          <small>
            {report.source === "sample"
              ? say("Fictional sample", "合成示例")
              : say("Pasted data", "粘贴数据")}{" "}
            · {report.id.slice(0, 8)}
          </small>
        </div>

        <div className="project-options" role="radiogroup" aria-label={say("Projects", "项目")}>
          {projects.map((p) => {
            const latest = reports.find((r) => reportProject(r) === p.id);
            return (
              <label key={p.id}>
                <input
                  type="radio"
                  name="workspace"
                  checked={target === p.id}
                  onChange={() => setTarget(p.id)}
                />
                <span>
                  <strong>
                    {stations.find((s) => s.id === p.stationId)?.name} / {p.name} · {p.id.slice(0, 8)}
                  </strong>
                  {p.objective && <small>{p.objective}</small>}
                  <small>
                    {latest
                      ? say("Latest study", "最近研究") +
                        " · " +
                        label(latest.title) +
                        " · " +
                        latest.id.slice(0, 8)
                      : say("No studies yet", "还没有研究")}
                  </small>
                </span>
              </label>
            );
          })}
        </div>
        <p>
          {say(
            "Only this report will be linked. The goal stays the same. The link is kept with the saved report.",
            "仅关联这份报告，保留原有项目目标。关联随报告一起保存。",
          )}
        </p>
        <div className="row">
          <button className="subtle" type="button" onClick={cancel}>
            {say("Cancel", "取消")}
          </button>
          <button className="primary" disabled={!chosen} type="submit">
            <Check size={15} />
            {say("Add report", "确认加入")}
          </button>
        </div>
      </form>
    </dialog>,
    document.body,
  );
}

import { Check, ChevronDown, FolderOpen, Layers3, MessageSquare, FolderPlus } from "lucide-react";
import { workspaceOrigin } from "../../core/preview/projects";
import { useState } from "react";
import { useDesk } from "../../app/Workspace";
import { ProjectWizard } from "../workspaces/ProjectDialog";
import { useComposerMenu } from "./anchor";
import "./workspacePicker.css";

type Props = {
  selected?: string;
  choose: (id?: string) => void;
  focus: () => void;
};

export function WorkspacePicker({ selected, choose, focus }: Props) {
  const { stations, say, restored, stationError, restoreStations } = useDesk();
  const { trigger, dialog, show } = useComposerMenu("left");
  const [creating, setCreating] = useState(false);
  const station = stations.find((item) => item.id === selected);
  const title = say("Choose workspace", "选择工作站");
  const current = station?.name ?? say("Workspace", "选择工作站");

  function select(id?: string) {
    dialog.current?.close();
    setCreating(false);
    choose(id);
    focus();
  }
  function open() {
    show();
    dialog.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus();
  }

  return (
    <>
      <button
        type="button"
        ref={trigger}
        className="subtle workspace-trigger"
        aria-haspopup="dialog"
        aria-label={station ? title + " · " + current : title}
        title={current}
        data-selected={!!station}
        onClick={open}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            open();
          }
        }}
      >
        {station && workspaceOrigin(station) === "existing_folder" ? (
          <FolderOpen size={15} />
        ) : (
          <Layers3 size={15} />
        )}
        <span>{current}</span>
        <ChevronDown size={13} />
      </button>
      <dialog
        className="composer-panel model-list workspace-menu"
        ref={dialog}
        aria-label={title}
        onClick={(event) => {
          if (event.target === dialog.current) dialog.current.close();
        }}
      >
        <div>
          <header>
            <strong>{title}</strong>
          </header>
          <small>
            {say(
              "Choose a workspace, then name your project or task.",
              "选择工作站，再填写项目或任务名称。",
            )}
          </small>
          <div
            role="menu"
            aria-label={title}
            onKeyDown={(event) => {
              if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
              event.preventDefault();
              const options = Array.from(event.currentTarget.querySelectorAll("button"));
              const i = options.findIndex((button) => button === event.target);
              const next =
                event.key === "Home"
                  ? 0
                  : event.key === "End"
                    ? options.length - 1
                    : (i + (event.key === "ArrowDown" ? 1 : -1) + options.length) % options.length;
              options[next]?.focus();
            }}
          >
            <button
              type="button"
              role="menuitemradio"
              aria-checked={!selected}
              onClick={() => select()}
            >
              <MessageSquare size={15} />
              <span>{say("Standalone chat", "独立会话")}</span>
              {!selected && <Check size={15} />}
            </button>
            {stations.map((item) => {
              const folder = workspaceOrigin(item) === "existing_folder";
              const duplicate = stations.some(
                (other) => other.id !== item.id && other.name === item.name,
              );
              return (
                <button
                  type="button"
                  role="menuitemradio"
                  key={item.id}
                  aria-checked={selected === item.id}
                  onClick={() => select(item.id)}
                >
                  {folder ? <FolderOpen size={15} /> : <Layers3 size={15} />}
                  <span>
                    {item.name}
                    {duplicate && <small>{item.id.slice(0, 8)}</small>}
                  </span>
                  {selected === item.id && <Check size={15} />}
                </button>
              );
            })}
          </div>
          {!restored && (
            <small role="status">{say("Loading workspaces…", "正在加载工作站…")}</small>
          )}
          {stationError && (
            <button type="button" className="subtle" onClick={() => void restoreStations()}>
              {say("Couldn’t load workspaces. Retry", "工作站加载失败，点击重试")}
            </button>
          )}
          <footer>
            <button
              type="button"
              onClick={() => {
                dialog.current?.close();
                setCreating(true);
              }}
            >
              <FolderPlus size={15} />
              {say("New workspace", "创建工作站")}
            </button>
          </footer>
        </div>
      </dialog>
      {creating && (
        <ProjectWizard kind="station" close={() => setCreating(false)} onCreated={select} />
      )}
    </>
  );
}

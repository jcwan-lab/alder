import { useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Select } from "../../components/Select";
import { useDesk } from "../../app/Workspace";
import { detail } from "../../app/navigation/paths";
import { choiceKey } from "../../app/useModelChoices";
import type { Chat } from "../../core/preview/workspace";

export function ProjectCopy({ chat }: { chat: Chat }) {
  const { say, label, projects, stations, projectDrafts } = useDesk();
  const panel = useRef<HTMLDialogElement>(null);
  const [project, setProject] = useState("");
  const [count, setCount] = useState(1);
  const go = useNavigate();
  const eligible = chat.turns.filter(
    (t) =>
      !t.runId &&
      t.phase !== "failed" &&
      t.phase !== "sending" &&
      (t.retained || t.messageId) &&
      t.timing?.reusable,
  );
  if (!eligible.length) return null;
  const preview = eligible
    .slice(-count)
    .map(
      (t) =>
        say("Question · ", "问题 · ") +
        label(t.user) +
        "\n" +
        say("Answer · ", "回答 · ") +
        label(t.answer),
    )
    .join("\n\n");
  const dest = choiceKey(undefined, project);
  const combined = [projectDrafts.current.get(dest), preview].filter(Boolean).join("\n\n");
  return (
    <>
      <button className="subtle project-return" onClick={() => panel.current?.showModal()}>
        {say("Copy to project", "引用到项目")}
      </button>
      <dialog className="card study-dialog source-dialog" ref={panel}>
        <h2>{say("Copy as draft", "复制为项目草稿")}</h2>
        <p>
          {say(
            "Copies saved text only. No permissions or attachments. Nothing will be sent.",
            "只复制已保存的可复用问答。原会话不变，不带入授权或附件，不自动发送。",
          )}
        </p>
        <div className="source-search">
          <Select
            ariaLabel={say("Project", "项目")}
            value={project}
            placeholder={say("Choose project", "选择项目")}
            options={[
              { value: "", label: say("Choose project", "选择项目") },
              ...projects.map((p) => ({
                value: p.id,
                label: `${stations.find((s) => s.id === p.stationId)?.name ?? ""} · ${p.name}`,
                meta: p.id.slice(0, 6),
              })),
            ]}
            onChange={setProject}
          />
          <Select
            size="compact"
            ariaLabel={say("Range", "范围")}
            value={String(count)}
            options={eligible.slice(-6).map((_, i) => ({
              value: String(i + 1),
              label: say("Last ", "最近 ") + (i + 1) + say(" turns", " 轮"),
            }))}
            onChange={(val) => setCount(Number(val))}
          />
        </div>
        <small>{preview}</small>
        {combined.length > 12000 && (
          <p role="alert">
            {say("Shorten the range or the existing draft.", "请缩小范围或缩短原草稿。")}
          </p>
        )}
        <div className="row">
          <button className="subtle" onClick={() => panel.current?.close()}>
            {say("Cancel", "取消")}
          </button>
          <button
            className="primary"
            disabled={!projects.some((p) => p.id === project) || combined.length > 12000}
            onClick={() => {
              projectDrafts.current.set(dest, combined);
              void go(detail("project", project));
            }}
          >
            {say("Open draft", "打开草稿")}
          </button>
        </div>
      </dialog>
    </>
  );
}

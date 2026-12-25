import { useEffect, useRef, useState } from "react";
import { Check, Lightbulb } from "lucide-react";
import { useDesk } from "../../app/Workspace";
import { discardMemory, previewMemory, type Hint } from "../../core/ipc/projects";
import { limits, safeExcerpt } from "../../core/preview/memory";
import type { Project } from "../../core/preview/research";
import type { Copy } from "../../core/preview/workspace";

type Props = { chatId: string; project: Project; user: Copy };

export function MemoryHint({ chatId, project, user }: Props) {
  const { memoryHints, say } = useDesk();
  const items = memoryHints.forTurn(chatId, project, user);
  const [saved, setSaved] = useState(false);
  const first = items[0];
  return <>
    {saved && <small role="status" className="memory-saved"><Check size={14} />
      {say("Saved to this project", "已记在当前项目")}
    </small>}
    {first && <SuggestionRow key={JSON.stringify([project.id, project.revision, first])}
      project={project} item={first} remaining={items.length - 1} onSave={() => setSaved(true)} />}
  </>;
}

type RowProps = { project: Project; item: Hint; remaining: number; onSave: () => void };

function SuggestionRow({ project, item, remaining, onSave }: RowProps) {
  const { say, memoryHints, editorDrafts, applyMemory } = useDesk();
  const { field } = item;
  const previous = project[field] ?? "";
  const label = {
    objective: say("Goal", "项目目标"),
    background: say("Background", "项目背景"),
    guide: say("Response style", "回答偏好"),
  }[field];
  const [editing, edit] = useState(false);
  const [text, change] = useState(item.value);
  const [pending, wait] = useState(false);
  const [failed, fail] = useState(false);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const value = text.trim();
  const busyDraft = editorDrafts.current.has(project.id);
  const replacing = !!previous && item.relation !== "supplement";
  const tooLong = [...value].length > limits[field];
  const needsReview = replacing && /[。；;！!?？\n]|\.\s/.test(previous.trim().slice(0, -1)) &&
    !editing;
  const valid = !needsReview && !tooLong && safeExcerpt(value) && value !== previous;

  async function remember() {
    if (!project.revision || pending || !valid || busyDraft) return;
    wait(true);
    fail(false);
    try {
      // The visible row is the review. Commit only if the server sees the identical change.
      const preview = await previewMemory({
        project_id: project.id, station_id: project.stationId, revision: project.revision,
        source: value === item.value ? "user_message" : "manual", field, value,
      });
      if (!active.current || editorDrafts.current.has(project.id) ||
          preview.project_id !== project.id || preview.station_id !== project.stationId ||
          preview.revision !== project.revision || preview.field !== field ||
          (preview.previous ?? "") !== previous || preview.value !== value) {
        await discardMemory(preview.candidate_id);
        fail(true);
        return;
      }
      await applyMemory(preview);
      memoryHints.dismiss(project.id, item, true);
      onSave();
    } catch {
      fail(true);
    } finally {
      wait(false);
    }
  }

  return <aside className="memory-hint" aria-label={say("Memory suggestion", "记忆建议")}>
    <Lightbulb size={17} />
    <div>
      <header>
        <strong>{previous ? say("Update the " + label.toLowerCase() + " for " + project.name + "?", "更新「" + project.name + "」的" + label + "吗？")
          : say("Remember this " + label.toLowerCase() + " for " + project.name + "?", "把这条" + label + "记在「" + project.name + "」里吗？")}</strong>
        {remaining > 0 && <small>{say(remaining + " more", "还有 " + remaining + " 条")}</small>}
      </header>
      <small>
        {item.engine === "model" ? say("Model suggestion", "模型建议") : item.engine === "fallback"
          ? say("Model unavailable or invalid reply · Local rules", "模型未返回可用结果 · 本机规则") : say("Local rules", "本机规则")}
        {item.relation === "supplement" && say(" · Add to existing text", " · 补充原内容")}
        {item.relation === "conflict" && say(" · Conflicts with existing text", " · 与原内容冲突")}
        {item.relation === "unknown" && say(" · Check the difference", " · 请核对差异")}
      </small>
      {previous && <small className="memory-before">{say("Currently · ", "原内容 · ")}{previous}</small>}
      {(editing || item.quote !== item.value) && <small>{say("Your words · ", "本轮原话 · ")}{item.quote}</small>}
      {editing ? <input autoFocus value={text} aria-label={label} disabled={pending}
        onChange={event => { change(event.target.value); fail(false); }}
        onKeyDown={event => {
          if (event.key === "Escape") { change(item.value); edit(false); }
        }} /> : <p aria-live="polite">{value}</p>}
      {busyDraft && <small role="alert">{say("Finish your editor draft first.", "请先处理编辑器里的未保存草稿。")}</small>}
      {needsReview && <small role="alert">{say("Edit the draft to preserve other details.", "原内容有多条信息，请修改草稿，保留其他细节。")}</small>}
      {tooLong && <small role="alert">{say("Shorten to " + limits[field] + " characters.", "请缩写至 " + limits[field] + " 字以内。")}</small>}
      {!!value && !tooLong && !safeExcerpt(value) && <small role="alert">{say("Remove credentials first.", "请先移除凭据。")}</small>}
      {failed && <small role="alert">{say("Could not verify the change. Reopen the project to check it.", "未能核对变更，请重新打开项目查看。")}</small>}
      <footer>
        <button type="button" disabled={pending || !valid || busyDraft} onClick={remember}>
          {pending ? say("Saving…", "保存中…") : replacing ? say("Confirm replacement", "确认替换") : say("Remember", "记住")}
        </button>
        <button type="button" disabled={pending} onClick={() => { change(needsReview ? previous + "；" + item.quote : item.value); edit(!editing); fail(false); }}>
          {editing ? say("Cancel edit", "取消修改") : say("Edit", "修改")}
        </button>
        <button type="button" disabled={pending} onClick={() => memoryHints.dismiss(project.id, item)}>
          {replacing ? say("Keep current", "保留原值") : say("Ignore", "忽略")}
        </button>
      </footer>
    </div>
  </aside>;
}

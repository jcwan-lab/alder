import { feishuTask } from "../../core/preview/feishuTask";
import { modelEndpoint } from "../../core/localModel";
import { chatError } from "../../core/chatError";
import type { Copy } from "../../core/preview/workspace";
import { useEffect, useState } from "react";
import { useDesk } from "../../app/Workspace";
import { desktopState, storageFailed } from "../../core/ipc/desktop";
import { binding } from "../../core/ipc/desk";
import { work, type WorkPage, type WorkPin, type Target } from "../../core/ipc/work";
import type { Project } from "../../core/preview/research";
import "./work.css";

type Selection = { pin: WorkPin; pick: (pin?: WorkPin) => void };
type View = { owner: string; page?: WorkPage; issue?: Copy };

export function useWorkReview(
  chatId: string | undefined,
  project: Project | undefined,
  selection: Selection | undefined,
) {
  const { local, saveChat, contextEpoch, maxTokens } = useDesk();
  const [view, setView] = useState<View>();
  const [attempt, retry] = useState(0);
  const active = local.active;
  const pin = selection?.pin;
  const selected = active && chatId ? local.choices.current(chatId, active.model) : undefined;
  const defaults = chatId ? local.choices.inherited(chatId) : undefined;
  const target: Target | undefined =
    active &&
    chatId &&
    saveChat &&
    selected?.revision &&
    !selected.fast &&
    !local.choices.blocked(chatId, active.model)
      ? {
          session: active.session,
          selection: selected,
          max_tokens: defaults?.max_tokens ?? maxTokens,
          chat_revision: defaults ? local.modes.state?.chat_revision : undefined,
        }
      : undefined;
  const scope = binding(project);
  function unavailable(): Copy | undefined {
    if (!saveChat) return ["Enable local saving to reference a workflow.", "请先开启本机保存，再引用工作流。"];
    if (!active) return ["Connect a chat model first.", "请先连接会话模型。"];
    if (selected?.fast) return ["Turn off Fast mode for this reference.", "请关闭会话模型的快速模式后再引用。"];
    const directory = local.choices.directory(active.session);
    if (directory.expired) return chatError("session_expired");
    if (directory.status === "loading") return ["Loading the model list.", "正在加载会话模型列表。"];
    if (directory.status === "denied") return ["Model list access denied. Check the connection.", "无法访问模型列表，请检查模型连接权限。"];
    if (!selected?.revision) return chatError("selection_invalid");
    if (defaults && defaults.endpoint !== modelEndpoint(active.endpoint)) return chatError("work_target_changed");
    if (!target) return ["The chat model configuration is unavailable. Review the provider and model.", "会话模型配置不可用，请核对服务商和当前模型。"];
    if (contextEpoch === undefined) return ["Project context is still loading.", "项目上下文尚未加载完成。"];
  }
  const blocked = pin ? unavailable() : undefined;
  // Compare the entire destination. An old token must never survive a mode or connection change.
  const owner = JSON.stringify([
    scope,
    chatId,
    pin,
    target,
    blocked,
    contextEpoch,
    local.modes.state?.background_revision,
    attempt,
  ]);
  useEffect(() => {
    if (!pin) {
      setView(undefined);
      return;
    }
    if (!scope || !chatId) {
      setView({ owner, issue: chatError(scope ? "work_chat_unsaved" : "work_project_changed") });
      return;
    }
    let live = true;
    const inspect = () =>
      work({ op: "inspect", project: scope, work_session_id: pin.work_session_id, run_id: pin.run_id });
    const load = async () => {
      try {
        const saved = await desktopState.waitForChat(chatId, scope.project_id);
        if (!live) return;
        if (blocked || !saved || !target || contextEpoch === undefined) {
          const page = await inspect().catch(() => undefined);
          const issue: Copy = storageFailed()
            ? ["The local chat could not be saved. Check local storage.", "会话写入失败，请检查本机存储。"]
            : blocked ?? chatError("work_chat_unsaved");
          if (live) setView({ owner, page, issue });
          return;
        }
        const page = await work({
          op: "prepare",
          project: scope,
          conversation_id: chatId,
          epoch: contextEpoch,
          pin,
          target,
        });
        if (live) setView({ owner, page });
      } catch (error) {
        if (!live) return;
        const page = await inspect().catch(() => undefined);
        const issue = chatError(error instanceof Error ? error.message : error);
        if (live) setView({ owner, page, issue });
      }
    };
    void load();
    const expiry = window.setTimeout(() => {
      if (live) {
        setView((v) => (v?.owner === owner && v.page?.preview
          ? { owner, page: { ...v.page, preview: null }, issue: chatError("work_reference_expired") } : v));
      }
    }, 295000);
    const changed = (e: Event) => {
      if ((e as CustomEvent<string>).detail !== scope.project_id) return;
      void inspect()
        .then((page) => {
          if (live)
            setView((v) => (v?.owner === owner ? { ...v, page: { ...page, preview: v.page?.preview } } : v));
        })
        .catch((error) => {
          if (live) setView({ owner, issue: chatError(error) });
        });
    };
    window.addEventListener("alder-work", changed);
    return () => {
      live = false;
      window.clearTimeout(expiry);
      window.removeEventListener("alder-work", changed);
    };
  }, [owner]);
  const current = view?.owner === owner ? view : undefined;
  const preview = current?.page?.preview;
  const endpoint = active && modelEndpoint(active.endpoint);
  const valid = preview && preview.endpoint === endpoint;
  return {
    current,
    refresh: () => retry((n) => n + 1),
    reference: valid ? preview.reference : undefined,
  };
}

export function WorkCard({
  selection,
  review,
}: {
  selection: Selection;
  review: ReturnType<typeof useWorkReview>;
}) {
  const { say } = useDesk();
  const { pick } = selection;
  const { current, refresh } = review;
  const page = current?.page;
  const preview = page?.preview;
  const material = preview?.material;
  const row = page?.detail;
  return (
    <section className="work-card" aria-label={say("Workflow context", "工作流上下文")}>
      <div className="work-row">
        <strong>
          {row?.origin === "feishu" ? say(...feishuTask(row.goal).title) : (row?.goal ?? say("Workflow context", "工作流上下文"))}
        </strong>
        <button className="subtle" onClick={() => pick()}>
          {say("Remove", "移除")}
        </button>
      </div>
      {row && (
        <details>
          <summary>{say("Review draft and sources", "核对草稿和来源")}</summary>
          {row.source_event && (
            <small>
              {row.origin === "feishu" ? say("Feishu", "飞书") : say("Synthetic event", "合成事件")} · {row.source_event.slice(0, 8)}
            </small>
          )}
          {(material?.constraints ?? row.constraints) && (
            <p>
              {say("Constraints", "约束")} · {material?.constraints ?? row.constraints}
            </p>
          )}
          {(material?.decision ?? row.decision) && (
            <p>
              {say("Decision", "决定")} · {material?.decision ?? row.decision}
            </p>
          )}
          {material?.discussion && <>
            <strong>{say("Latest discussion", "最新讨论")}</strong>
            <p style={{whiteSpace: "pre-wrap"}}>{material.discussion}</p>
          </>}
          <p>{material?.draft ?? row.delivery?.draft ?? row.question}</p>
          {(material?.citations ?? row.delivery?.evidence.map((e) => e.quote))?.map((s, i) => (
            <p key={i}>
              {say("Source", "来源")} {i + 1} · “{s}”
            </p>
          ))}
        </details>
      )}
      {review.reference && preview ? (
        <small>
          {say("Included with your next message only", "仅随下一条消息发送")} · {preview.model} · {preview.endpoint}
        </small>
      ) : current ? (
        <p role="status">
          {say("Cannot reference this workflow. ", "无法引用。")}
          {current.issue ? say(...current.issue) : preview
            ? say("The model endpoint changed. Check the reference again.", "当前模型端点与预览不一致，请重新核对。")
            : say("The local service returned no reference.", "本机服务没有返回有效的引用凭证。")}
          <button className="subtle" onClick={() => page?.head && page.head.run_id !== selection.pin.run_id ? pick(page.head) : refresh()}>
            {say("Check again", "重新核对")}
          </button>
        </p>
      ) : (
        <small>{say("Checking reference…", "正在核对参考…")}</small>
      )}
    </section>
  );
}

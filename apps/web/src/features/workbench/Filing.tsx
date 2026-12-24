import { useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowRight, BookmarkPlus, Check, FolderOpen, ShieldCheck } from "lucide-react";
import { useDesk } from "../../app/Workspace";
import { detail, paths } from "../../app/navigation/paths";
import * as filing from "../../core/ipc/filing";
import { stageLabel, type FileSnapshot, type Choice } from "../../core/ipc/filingTypes";
import { matchPreference } from "../../core/preview/preferences";

export function FilingStart({ chatId, close }: { chatId?: string; close: () => void }) {
  const { say, beginFile } = useDesk();
  const [grant, setGrant] = useState<filing.Grant>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const go = useNavigate();
  async function submit(pick: boolean) {
    if (busy) return;
    setBusy(true);
    setError(false);
    try {
      if (pick) {
        setGrant((await filing.authorize()) ?? undefined);
        return;
      }
      const id = await beginFile(grant?.root_id ?? null, chatId);
      close();
      void go(detail("run", id));
    } catch {
      setError(true);
      setGrant(undefined);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="card settings filing">
      <h2>
        <FolderOpen size={18} />
        {say("Organize local documents", "整理本机文档")}
      </h2>
      <p>
        {say(
          "Choose a folder or practice with four generated PDFs. The task and folder reference stay on this Mac after restart. No model is used.",
          "选择目录，或用四份合成 PDF 练习。任务和目录授权会保存在这台 Mac，重启后仍有效。全程不使用模型。",
        )}
      </p>
      <p>
        {say(
          "Only top-level PDF, TXT and MD files, up to 12 files of 8 MiB each. Check duplicates locally by content. Nothing moves until you approve specific items.",
          "仅读取目录第一层的 PDF、TXT 和 MD，最多 12 份，每份不超过 8 MiB。本机按内容查重。逐项批准后才会移动。",
        )}
      </p>
      {grant && <strong>{grant.label}</strong>}
      {error && (
        <p role="alert">
          {say(
            "Could not open this task. Use the search icon to find the task before retrying.",
            "未能打开任务，请先到「搜索记录」查看再重试。",
          )}
        </p>
      )}
      <div className="model-actions">
        <button className="secondary" disabled={busy} onClick={() => void submit(true)}>
          {say("Select folder", "选择目录")}
        </button>
        <button className="primary" disabled={busy} onClick={() => void submit(false)}>
          {grant ? say("Authorize and continue", "授权并继续") : say("Create practice task", "创建练习任务")}
        </button>
        <button className="subtle" disabled={busy} onClick={close}>
          {say("Cancel", "取消")}
        </button>
      </div>
    </section>
  );
}

type Action = () => Promise<FileSnapshot>;

export function FilingTask({ file, chatId }: { file: FileSnapshot; chatId: string }) {
  const { say, label, fileUpdate, preferences, memoryEnabled, savePreference } = useDesk();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(false);
  const [locked, setLocked] = useState(false);
  const [selection, setSelection] = useState<Record<string, string>>({});
  const [folder, setFolder] = useState("");
  const [revision, setRevision] = useState(false);
  const [confirm, setConfirm] = useState<"approve" | "reject" | "undo" | "revoke">("approve");
  const [rememberPreview, setRememberPreview] = useState(false);
  const [rememberSaving, setRememberSaving] = useState(false);
  const [rememberSaved, setRememberSaved] = useState(false);
  const [rememberError, setRememberError] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const count = Object.keys(selection).length;
  const review = file.stage === "review";
  const question = file.stage === "question";
  const disable = busy || locked;
  const directoryMatch =
    !file.demo && file.directory_scope_id
      ? matchPreference({
          scopeType: "directory",
          scopeId: file.directory_scope_id,
          kind: "filing_layout",
          preferences,
          enabled: memoryEnabled,
        })
      : undefined;
  const matchedFilingPref =
    directoryMatch?.outcome === "matched" && directoryMatch.applied?.filing
      ? directoryMatch.applied
      : undefined;
  function describeChoice(choice: Choice) {
    if ("folder" in choice) return say("Subfolder: ", "子目录：") + choice.folder;
    return choice.option === "archive"
      ? say("Together in Archive", "统一放入 Archive")
      : say("By type · PDF, TXT, MD", "按类型 · PDF、TXT、MD");
  }
  async function confirmRememberDirectory() {
    if (!file.directory_scope_id || !file.applied_choice) return;
    setRememberSaving(true);
    setRememberError(false);
    try {
      await savePreference({
        scope_type: "directory",
        scope_id: file.directory_scope_id,
        scope_label: file.label ?? "Local folder",
        kind: "filing_layout",
        source_run_id: file.run_id,
        filing: file.applied_choice,
      });
      setRememberSaved(true);
      setRememberPreview(false);
    } catch {
      setRememberError(true);
    } finally {
      setRememberSaving(false);
    }
  }
  async function submit(action: Action) {
    if (busy) return;
    setBusy(true);
    setProblem(false);
    try {
      const result = await action();
      fileUpdate(result);
      setLocked(false);
    } catch {
      setProblem(true);
      setLocked(true);
      try {
        fileUpdate(await filing.read(file));
      } catch {
        /* Only manual refresh can unlock an unknown result. */
      }
    } finally {
      setBusy(false);
    }
  }
  function ask(action: typeof confirm) {
    setConfirm(action);
    dialog.current?.showModal();
  }
  function execute() {
    dialog.current?.close();
    void submit(() =>
      confirm === "undo"
        ? filing.undo(file)
        : confirm === "revoke"
          ? filing.revoke(file)
          : filing.approve(file, selection, confirm === "reject"),
    );
  }
  const apply = (
    choice: Choice,
    appliedPref?: { preference_id: string; preference_version: number },
  ) => void submit(() => filing.choose(file, choice, appliedPref));
  const actionTitle = {
    approve: say("Approve and move " + count + " files", "批准并移动 " + count + " 份文件"),
    reject: say("Reject all moves", "驳回全部移动"),
    undo: say("Undo these moves", "撤销本次移动"),
    revoke: say("Revoke this task’s access", "撤销本任务授权"),
  }[confirm];
  return (
    <div className="scroll">
      <section className="content task filing">
        <div className="row">
          <h1>
            {file.demo
              ? say("Practice folder", "练习目录")
              : (file.label ?? say("Local documents", "本机文档"))}
          </h1>
          <Link className="secondary" to={detail("conversation", chatId)}>
            {say("View chat", "返回会话")}
          </Link>
        </div>
        <div className="line">
          <span className="badge">{label(stageLabel(file))}</span>
          <small>
            {file.plan ? "v" + file.plan.plan_version + " · " : ""}
            {file.run_id.slice(0, 8)}
          </small>
          <button className="subtle" disabled={busy} onClick={() => void submit(() => filing.read(file))}>
            {say("Refresh", "刷新")}
          </button>
        </div>
        {problem && (
          <p role="alert">
            {say(
              "Could not confirm this action. Check the current plan, file names and permissions, then refresh. Nothing is retried automatically.",
              "无法确认本次操作，请核对当前计划、文件名和权限后刷新。不会自动重试。",
            )}
          </p>
        )}
        {(question || revision) && (
          <div className="card settings">
            <h2>{say("How should the documents be grouped?", "文档应该怎样分组？")}</h2>
            {question && matchedFilingPref?.filing && (
              <div className="card">
                <p>
                  <strong>
                    {say("Matched saved folder default · v", "命中已确认目录偏好 · v")}
                    {matchedFilingPref.version}
                  </strong>
                  {" · "}
                  {describeChoice(matchedFilingPref.filing)}
                </p>
                <div className="model-actions">
                  <button
                    className="primary"
                    disabled={disable}
                    onClick={() =>
                      apply(matchedFilingPref.filing!, {
                        preference_id: matchedFilingPref.preference_id,
                        preference_version: matchedFilingPref.version,
                      })
                    }
                  >
                    {say("Use saved default", "采用默认方式")}
                    <ArrowRight size={15} />
                  </button>
                  <Link className="subtle" to={paths.preferences}>
                    {say("Manage preferences", "管理偏好")}
                  </Link>
                </div>
                <small>
                  {say(
                    "Or pick another option below for this run only (your saved default stays unchanged).",
                    "或直接在下方选择其他方式（仅本次生效，不修改已保存的默认偏好）。",
                  )}
                </small>
              </div>
            )}
            {question && directoryMatch?.outcome === "conflict" && (
              <p role="status">
                {say("Conflicting saved defaults found for this folder. ", "该目录存在互斥的已保存偏好。")}{" "}
                <Link to={paths.preferences}>{say("Resolve in Settings", "前往设置处理")}</Link>
              </p>
            )}
            <p>
              {revision
                ? say(
                    "Replanning invalidates the current proposal and clears your selections.",
                    "重新规划会使当前方案失效，并清除勾选。",
                  )
                : say(
                    "Choose to start a read-only inspection, or return to this question later.",
                    "选择后开始只读巡检，也可以稍后回来继续。",
                  )}
            </p>
            <div className="model-actions">
              <button className="secondary" disabled={disable} onClick={() => apply({ option: "type" })}>
                {say("By type · PDF, TXT, MD", "按类型 · PDF、TXT、MD")}
              </button>
              <button className="secondary" disabled={disable} onClick={() => apply({ option: "archive" })}>
                {say("Together in Archive", "统一放入 Archive")}
              </button>
            </div>
            <label>
              {say("Or name a new subfolder", "也可以指定子目录名")}
              <input maxLength={40} value={folder} onChange={(e) => setFolder(e.target.value)} />
            </label>
            <button
              className="primary"
              disabled={disable || !folder.trim()}
              onClick={() => apply({ folder: folder.trim() })}
            >
              {say("Preview layout", "预览方案")}
              <ArrowRight size={15} />
            </button>
          </div>
        )}
        {file.stage === "empty" && (
          <p>
            {say("No eligible documents found. No files changed.", "未发现符合条件的文档，没有改动文件。")}
          </p>
        )}
        {file.stage === "failed" && (
          <p role="alert">
            {say(
              "Check access, the 12-file limit and the 8 MiB file size limit. No moves were approved.",
              "请检查授权、12 份文件上限和单文件 8 MiB 限制，尚未批准移动。",
            )}
          </p>
        )}
        {file.stage === "uncertain" && (
          <p role="alert">
            {say(
              "Check the folder and local journal before further changes. Execution is blocked.",
              "请先核对现场与本机日志，已停止执行。",
            )}
          </p>
        )}
        {review && file.preference_stale && (
          <p role="alert">
            {say(
              "The saved preference used for this plan was changed, paused, or forgotten. Replan before approving.",
              "本计划引用的个人偏好已被修改、暂停或忘记，旧版方案无法批准，请先重新规划。",
            )}
          </p>
        )}
        {file.plan && (
          <>
            <p className="hint">
              {review
                ? say(
                    "Select the moves to approve. Edit a destination before approving. Duplicates stay in place.",
                    "勾选需要批准的移动，可编辑目标。重复文件原地保留。",
                  )
                : say("Files moved in this operation", "本次操作涉及的移动数") + " · " + file.changed}
            </p>
            <div className="card records">
              {file.plan.ops.map((op) => {
                const id = op.op_id;
                const selected = Object.hasOwn(selection, id);
                const target = op.target_relpath;
                return (
                  <div key={id} className="filing-item">
                    <label>
                      {review && target && (
                        <input
                          type="checkbox"
                          disabled={disable}
                          checked={selected}
                          onChange={() =>
                            setSelection((old) => {
                              const next = { ...old };
                              if (selected) delete next[id];
                              else next[id] = target;
                              return next;
                            })
                          }
                        />
                      )}
                      <bdi>{op.source_relpath}</bdi>
                    </label>
                    {review && selected ? (
                      <input
                        aria-label={say("Destination for ", "目标路径 ") + op.source_relpath}
                        value={selection[id]}
                        disabled={disable}
                        onChange={(e) => setSelection({ ...selection, [id]: e.target.value })}
                      />
                    ) : (
                      <span>
                        {file.stage === "rejected"
                          ? say("Kept", "已保留")
                          : (target ??
                            (op.reason === "duplicate"
                              ? say("Duplicate · keep", "重复 · 保留")
                              : say("Kept", "已保留")))}
                      </span>
                    )}
                    <small title={op.source_sha256}>SHA-256 · {op.source_sha256.slice(0, 12)}</small>
                  </div>
                );
              })}
            </div>
          </>
        )}
        <div className="model-actions">
          {review && (
            <>
              <button
                className="primary"
                disabled={
                  disable ||
                  !!file.preference_stale ||
                  !count ||
                  Object.values(selection).some((s) => !s.trim())
                }
                onClick={() => ask("approve")}
              >
                {say("Review moves", "核对移动") + " · " + count}
              </button>
              <button className="secondary" disabled={disable} onClick={() => setRevision(!revision)}>
                {revision ? say("Keep plan", "保留原方案") : say("Replan", "重新规划")}
              </button>
              <button className="subtle" disabled={disable} onClick={() => ask("reject")}>
                {say("Reject", "驳回")}
              </button>
            </>
          )}
          {file.stage === "applied" && (
            <button className="primary" disabled={disable} onClick={() => ask("undo")}>
              {say("Undo", "撤销")}
            </button>
          )}
          {file.stage === "applied" &&
            !file.demo &&
            file.directory_scope_id &&
            file.applied_choice &&
            !rememberSaved &&
            !rememberPreview && (
              <button
                type="button"
                className="secondary"
                disabled={disable}
                onClick={() => setRememberPreview(true)}
              >
                <BookmarkPlus size={14} />
                {say("Remember this folder rule", "记住此目录归档方式")}
              </button>
            )}
          {!(["revoked", "applying", "undoing"] as string[]).includes(file.stage) && (
            <button className="subtle" disabled={disable} onClick={() => ask("revoke")}>
              {say("Revoke access", "撤销授权")}
            </button>
          )}
        </div>
        {file.stage === "applied" && rememberSaved && (
          <div className="row" role="status">
            <small>
              <Check size={14} />{" "}
              {say("Saved filing default for this folder.", "已记住此目录的默认归档方式。")}
            </small>
            <Link className="subtle" to={paths.preferences}>
              {say("Manage preferences", "管理偏好")}
            </Link>
          </div>
        )}
        {file.stage === "applied" && rememberPreview && file.applied_choice && (
          <div className="card settings" role="region" aria-label={say("Confirm folder preference", "确认目录偏好")}>
            <p>
              <strong>{say("Remember this grouping for future runs on this folder?", "记住此目录的默认归档方式？")}</strong>
            </p>
            <p>
              {say("Folder: ", "适用目录：")}
              {file.label ?? say("Local folder", "本机目录")} · {describeChoice(file.applied_choice)}
            </p>
            <small>
              {say(
                "Saves only the grouping preference tied to this authorized folder identity. Never approves future moves automatically.",
                "仅保存与当前已授权目录身份绑定的归档方式默认值，后续任务仍需逐项审批，绝不自动移动文件。",
              )}
            </small>
            {rememberError && (
              <p role="alert">{say("Could not save preference. Check folder access and retry.", "保存偏好失败，请检查目录授权后重试。")}</p>
            )}
            <div className="model-actions">
              <button
                type="button"
                className="secondary"
                disabled={rememberSaving}
                onClick={() => setRememberPreview(false)}
              >
                {say("Cancel", "取消")}
              </button>
              <button
                type="button"
                className="primary"
                disabled={rememberSaving}
                onClick={() => void confirmRememberDirectory()}
              >
                {rememberSaving ? say("Saving…", "保存中…") : say("Confirm", "确认记住")}
              </button>
            </div>
          </div>
        )}
        <dialog ref={dialog} className="card settings confirm">
          <h2>
            <ShieldCheck size={18} />
            {actionTitle}
          </h2>
          <p>
            {file.demo
              ? say(
                  "Only generated files in this practice folder are affected.",
                  "仅影响本次练习目录的合成文件。",
                )
              : file.label}
          </p>
          {confirm === "approve" &&
            file.plan?.ops
              .filter((op) => op.op_id in selection)
              .map((op) => (
                <p key={op.op_id}>
                  {op.source_relpath} → {selection[op.op_id]}
                </p>
              ))}
          {confirm === "revoke" && (
            <p>
              {say(
                "This hides the proposal and disables future moves and undo. Files stay where they are.",
                "将隐藏计划，停用后续移动和撤销操作，现有文件保持原位。",
              )}
            </p>
          )}
          <div className="model-actions">
            <button className="secondary" onClick={() => dialog.current?.close()}>
              {say("Cancel", "取消")}
            </button>
            <button className="primary" disabled={disable} onClick={execute}>
              {actionTitle}
            </button>
          </div>
        </dialog>
      </section>
    </div>
  );
}

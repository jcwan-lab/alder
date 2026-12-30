import { useLayoutEffect, useRef, useState } from "react";
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { ChevronRight, Files, MessageSquare, Search } from "lucide-react";
import { Select } from "../../components/Select";
import { ChatLink } from "../../app/ChatLink";
import { useDesk } from "../../app/Workspace";
import { paths, detail, historyPath, reportPath } from "../../app/navigation/paths";
import { studyStatus } from "../../core/preview/taskView";
import { stageLabel } from "../../core/ipc/filingTypes";
import { RunStatus } from "../../core/enums";

export function HistoryView() {
  const { say, label, chats, runs, reports, statuses, olderPending, historyError, before, restore } =
    useDesk();
  const [params] = useSearchParams();
  const location = useLocation();
  const go = useNavigate();
  const view = historyPath(params);
  const studies = view === paths.reports;
  const tasks = view !== paths.history && !studies;
  const status = params.get("status");
  const [query, setQuery] = useState<string>(location.state?.query ?? "");
  const list = useRef<HTMLDivElement>(null);
  const rows = studies ? reports : tasks ? runs.filter((r) => !status || r.status === status) : chats.filter(c => c.turns.length > 0);
  const filtered = rows.filter((c) => label(c.title).toLowerCase().includes(query.trim().toLowerCase()));
  useLayoutEffect(() => {
    const { focus, top } = location.state ?? {};
    if (!list.current || !focus) return;
    list.current.scrollTop = top;
    const options = Array.from(list.current.querySelectorAll<HTMLAnchorElement>("a.record"));
    (options.find((el) => el.dataset.key === focus) ?? options[0])?.focus({ preventScroll: true });
  }, [location.key, location.state]);
  if (view !== location.pathname + location.search) return <Navigate replace to={view} />;
  function select(to: string) {
    setQuery("");
    void go(to, { replace: true });
  }
  return (
    <div className="scroll" ref={list}>
      <section className="content search-page">
        <h1>{say("Search records", "搜索记录")}</h1>
        <div className="tabs">
          <button aria-pressed={view === paths.history} onClick={() => select(paths.history)}>
            {say("Chats", "会话")}
          </button>
          {(tasks || runs.length > 0 || olderPending > 0) && (
            <button aria-pressed={tasks} onClick={() => select(paths.runs)}>
              {say("File tasks", "文件任务")}
            </button>
          )}
          {(studies || reports.length > 0) && (
            <button aria-pressed={studies} onClick={() => select(paths.reports)}>
              {say("Past reports", "历史报告")}
            </button>
          )}
          {tasks && (
            <Select
              size="compact"
              ariaLabel={say("Status", "状态")}
              value={status ?? ""}
              options={[
                { value: "", label: say("All statuses", "全部状态") },
                ...Object.values(RunStatus).map((s) => ({
                  value: s,
                  label:
                    s === RunStatus.COMMITTED
                      ? say("Applied", "已应用")
                      : s === RunStatus.ROLLED_BACK
                        ? say("Undone", "已撤销")
                        : statuses[s],
                })),
              ]}
              onChange={(val) =>
                select(val ? paths.history + "?status=" + val : paths.runs)
              }
            />
          )}
        </div>
        <label className="search">
          <Search size={16} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={say("Search titles", "搜索标题")}
          />
        </label>
        {location.state?.missing && (
          <p role="alert">{say("That record is no longer available.", "该记录已不可用。")}</p>
        )}
        <div className="card records">
          {filtered.map((c) => {
            const to = studies ? reportPath(c.id) : detail(tasks ? "run" : "conversation", c.id);
            return (
              <ChatLink
                chat={"turns" in c ? c : undefined}
                key={c.id}
                data-key={c.id}
                to={to}
                className="record"
                onClick={(e) => {
                  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                  e.preventDefault();
                  void go(view, {
                    replace: true,
                    state: { query, top: list.current?.scrollTop, focus: c.id },
                  });
                  void go(to);
                }}
              >
                {tasks || studies ? <Files size={17} /> : <MessageSquare size={17} />}
                <strong>{label(c.title)}</strong>
                {"goal" in c && (
                  <span className="badge">
                    {c.source === "sample" ? say("Sample", "示例") : say("Pasted", "粘贴数据")} ·{" "}
                    {label(studyStatus(c))}
                  </span>
                )}
                {"status" in c && (
                  <>
                    <span className="badge">
                      {c.file ? label(stageLabel(c.file)) : statuses[c.status]}
                    </span>
                    {c.file?.preference_id && (
                      <span className="badge">
                        {c.file.preference_stale
                          ? say("Preference stale", "偏好已失效")
                          : say("Preference v", "命中偏好 v") + (c.file.preference_version ?? 1)}
                      </span>
                    )}
                  </>
                )}
                <ChevronRight size={16} />
              </ChatLink>
            );
          })}
          {!filtered.length && (
            <div className="empty">
              {say("No matches", "没有匹配记录")} · <Link to={paths.workspaces}>{say("Projects", "项目")}</Link>
            </div>
          )}
        </div>
        {(historyError || (before !== null && before > 0)) && (
          <button className="secondary" onClick={() => void restore(before ?? 0)}>
            {historyError
              ? say("Could not load records · Retry", "未能加载记录 · 重试")
              : view === paths.pending && olderPending
                ? say(
                    "Load earlier tasks · " + olderPending + " pending",
                    "加载更早的任务 · 另有 " + olderPending + " 个待审批",
                  )
                : say("Load older conversations", "加载更早的会话")}
          </button>
        )}
        <p className="hint">
          {say(
            "Saved messages return after restart. Temporary messages stay in this session.",
            "重启后可查看本机保存的消息。临时消息仅在当前会话期间保留。",
          )}
        </p>
      </section>
    </div>
  );
}

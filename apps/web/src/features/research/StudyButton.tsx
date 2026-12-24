import { type ReactNode, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowLeft,
  ArrowRight,
  ChartNoAxesCombined,
  ChevronRight,
  ClipboardList,
  Lightbulb,
  GraduationCap,
  Building2,
  ChartColumn,
  Cpu,
  Table2,
  Telescope,
  X,
} from "lucide-react";
import { useNavigate } from "react-router-dom";
import { desktop } from "../../core/ipc/sample";
import { Steps } from "../workbench/run/TaskProgress";
import { questions, studyExamples } from "../../core/preview/taskView";
import {
  localDifferences,
  comparison,
  templates,
  headers,
  exampleFacts,
  parseFacts,
} from "../../core/preview/comparisons";
import { useDesk } from "../../app/Workspace";
import { reportPath } from "../../app/navigation/paths";
import {
  goals,
  parseTable,
  problems,
  sample,
  summarize,
  type Goal,
  type Input,
} from "../../core/preview/research";

type Options = {
  projectId?: string;
  chatId?: string;
  pasteFor?: Goal;
  presetGoal?: Goal;
  table?: string;
  variant?: "choice";
  children?: ReactNode;
};

export function StudyButton(props: Options) {
  const { say } = useDesk();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        className={props.variant === "choice" ? "research-choice" : "study-button"}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        {props.children ?? (
          <>
            <Telescope size={17} />
            {props.pasteFor ? say("Use my data", "换成我的数据") : say("Deep research", "深度研究")}
          </>
        )}
      </button>
      {open && createPortal(<StudyGuide {...props} close={() => setOpen(false)} />, document.body)}
    </>
  );
}

type Step = "goal" | "source" | "paste" | "plan";

function StudyGuide({
  projectId,
  chatId,
  pasteFor,
  presetGoal,
  table,
  close,
}: Options & { close: () => void }) {
  const { say, label, study, projects, prepare } = useDesk();
  const go = useNavigate();
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [step, setStep] = useState<Step>(
    pasteFor || (table && presetGoal) ? "paste" : presetGoal ? "source" : "goal",
  );
  const [goal, setGoal] = useState<Goal>(pasteFor ?? presetGoal ?? "ideas");
  const [text, setText] = useState(table ?? "");
  const [problem, setProblem] = useState<{ error: keyof typeof problems; line?: number }>();
  const [data, setData] = useState<Input>(sample);
  const [project, setProject] = useState(projectId ?? "");
  const [confirmed, confirm] = useState(false);
  const started = useRef(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState(false);
  const [keep, setKeep] = useState(false);
  const [pause, setPause] = useState(false);
  const payload = useRef<ReturnType<typeof prepare> | null>(null);
  const preset = comparison(goal) ? templates[goal] : null;
  const icons = {
    models: GraduationCap,
    products: Building2,
    industry: ChartColumn,
    technology: Cpu,
    ideas: Lightbulb,
    peers: ChartNoAxesCombined,
  };
  const retainable = desktop && data.source === "sample" && !project && !chatId;
  useEffect(() => {
    payload.current = null;
    setFailure(false);
  }, [step, goal, keep, pause, project, data]);

  useEffect(() => {
    const panel = dialog.current!;
    panel.showModal();
    return () => panel.close();
  }, []);
  useEffect(() => {
    if (dialog.current) dialog.current.scrollTop = 0;
    heading.current?.focus({ preventScroll: true });
  }, [step]);
  const counts = summarize(data.posts, "account");
  const metrics = Array.from(new Set(data.facts?.map((f) => label(f.metric))));
  const unmatched = data.facts
    ? localDifferences(data.facts).filter((row) => row.baseline === null).length
    : 0;
  const titles = {
    goal: say("What would you like to learn?", "你想弄清什么？"),
    source: label(goals[goal]),
    paste: preset ? say("Paste measurements", "粘贴对照表") : say("Paste your post data", "粘贴作品表"),
    plan: say("Review your study", "确认研究范围"),
  };
  function preview(input: Input) {
    setData(input);
    setProblem(undefined);
    confirm(false);
    setStep("plan");
  }
  function check() {
    const parsed = preset ? parseFacts(text) : parseTable(text);
    if ("error" in parsed) {
      setProblem(parsed);
      return;
    }
    preview(parsed.input);
  }
  async function begin() {
    if (started.current || (data.source === "paste" && !confirmed)) return;
    started.current = true;
    const options = {
      goal,
      input: data,
      chatId,
      projectId: project || undefined,
      keep: retainable && keep,
      pause,
    };
    payload.current ??= prepare(options);
    setBusy(true);
    setFailure(false);
    try {
      const id = await study(options, payload.current);
      close();
      void go(reportPath(id));
    } catch {
      started.current = false;
      setBusy(false);
      setFailure(true);
    }
  }
  return (
    <dialog
      className="study-dialog card"
      aria-labelledby="study-heading"
      ref={dialog}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <div className="row">
        <span className="study-label">
          <Telescope size={17} />
          {say("Deep research · Offline preview", "深度研究 · 离线预览")}
        </span>
        <button className="icon" disabled={busy} onClick={close} aria-label={say("Close", "关闭")}>
          <X size={17} />
        </button>
      </div>
      <Steps
        labels={[say("Goal", "选目标"), say("Data", "选资料"), say("Plan", "确认方案")]}
        index={step === "goal" ? 0 : step === "plan" ? 2 : 1}
      />
      <h2 tabIndex={-1} ref={heading} id="study-heading">
        {titles[step]}
      </h2>
      {step === "goal" && (
        <>
          <p>
            {say(
              "Choose a goal. You can review the plan before starting.",
              "选一个目标，开始前可以核对分析方法和交付内容。",
            )}
          </p>
          {table && (
            <p className="table-note">
              {say(
                "Your table is ready. Choose a study to check its columns.",
                "已带入表格，选好研究目标后就能核对列名。",
              )}
            </p>
          )}
          <div className="goal-list">
            {(Object.keys(goals) as Goal[]).map((key) => {
              const Icon = icons[key];
              return (
                <button
                  className="study-option"
                  key={key}
                  onClick={() => {
                    setProblem(undefined);
                    setGoal(key);
                    setStep(table ? "paste" : "source");
                  }}
                >
                  <Icon />
                  <span>
                    <strong>{label(goals[key])}</strong>
                    <small>{label(questions[key])}</small>
                  </span>
                  <ChevronRight size={16} />
                </button>
              );
            })}
          </div>
        </>
      )}
      {step === "source" && (
        <>
          <aside className="report-outline">
            <strong>{say("Available offline", "当前离线版支持")}</strong>
            <p>
              {preset
                ? say(
                    "Compare numeric metrics in your table when units and conditions match. Check each difference against its source.",
                    "按表里的数值指标进行比较，单位和口径一致时计算差值，逐项回查出处。",
                  )
                : say(
                    "Compare day-seven likes by account or topic. Views and follower growth are unavailable.",
                    "按账号或选题比较作品发布七天后的点赞，暂不支持播放量和涨粉分析。",
                  )}
            </p>
          </aside>
          <button
            className="study-option"
            onClick={() => preview(comparison(goal) ? exampleFacts(goal) : sample)}
          >
            <Table2 />
            <span>
              <strong>{say("View example", "查看示例")}</strong>
              <small>{label(studyExamples[goal])}</small>
            </span>
            <ChevronRight size={16} />
          </button>
          <button className="study-option" onClick={() => setStep("paste")}>
            <ClipboardList />
            <span>
              <strong>{say("Paste a table", preset ? "粘贴对照表" : "粘贴作品表")}</strong>
              <small>
                {preset
                  ? say("Six columns, up to 500 rows", "从表格复制六列，最多 500 行")
                  : say("Copy four columns, up to 500 posts", "从表格复制四列，最多 500 行")}
              </small>
            </span>
            <ChevronRight size={16} />
          </button>
        </>
      )}
      {step === "paste" && (
        <>
          <p>
            {preset
              ? label(preset.check) +
                say(" Use tabs or commas. One value per row.", " 用制表符或英文逗号分隔，每行一个数值。")
              : say(
                  "Include the four headers below. Use tabs or commas, with one post per line.",
                  "保留下面四个表头。用制表符或英文逗号分隔，每行一条作品。",
                )}
          </p>
          <strong>{label(goals[goal])}</strong>
          <code>
            {preset ? label(headers) : say("Account,Post ID,Topic,7-day likes", "账号,作品ID,选题,7天点赞")}
          </code>
          <textarea
            rows={5}
            aria-label={titles.paste}
            value={text}
            spellCheck={false}
            placeholder={
              preset
                ? label(headers) +
                  "\n" +
                  [
                    label(preset.subjects[0]),
                    label(preset.metrics[0]),
                    preset.values[0],
                    label(preset.units[0]),
                    label(preset.contexts[0]),
                    say("Table 1", "表 1"),
                  ].join(",")
                : say(
                    "Account,Post ID,Topic,7-day likes\nMy account,101,Build log,40",
                    "账号,作品ID,选题,7天点赞\n我的账号,101,项目实战,40",
                  )
            }
            onChange={(e) => {
              setText(e.target.value);
              setProblem(undefined);
            }}
          />
          {problem && (
            <div role="alert">
              {problem.line && say("Row " + problem.line + " · ", "第 " + problem.line + " 行 · ")}
              {label(problems[problem.error])}
              <button
                className="subtle"
                onClick={() => preview(comparison(goal) ? exampleFacts(goal) : sample)}
              >
                {say("Try sample data instead", "先用合成示例体验")}
              </button>
            </div>
          )}
        </>
      )}
      {step === "plan" && (
        <>
          <h3>{label(goals[goal])}</h3>
          <div className="report-outline">
            <strong>{say("Report outline", "报告预览")}</strong>
            <p>
              {preset
                ? say("Metric differences → Unmatched rows → Sources", "指标差异 → 不可比记录 → 数据出处")
                : goal === "ideas"
                  ? say("Topic medians → Two-week plan → Posts", "选题中位数 → 两周实验 → 作品明细")
                  : say("Account medians → Outlier check → Posts", "账号中位数 → 极值复算 → 作品明细")}
            </p>
            {unmatched > 0 && (
              <small>
                {say(
                  unmatched +
                    " rows have no comparable match. Check the units and conditions or list them separately.",
                  unmatched + " 条记录缺少可比对象。可返回核对单位与口径，或在报告中单列。",
                )}
              </small>
            )}
          </div>
          <p>
            {data.source === "sample"
              ? say("Fictional sample", "合成示例")
              : say("Pasted table", "粘贴的表格")}{" "}
            ·{" "}
            {data.facts
              ? say(data.facts.length + " measurements", data.facts.length + " 条测量记录")
              : say(
                  counts.length + " accounts · " + data.posts.length + " posts",
                  counts.length + " 个账号 · " + data.posts.length + " 条作品",
                )}
          </p>
          {preset ? (
            <div className="study-plan">
              <p className="study-accounts">
                {Array.from(new Set(data.facts?.map((f) => label(f.subject))))
                  .slice(0, 4)
                  .join(" · ")}
              </p>
              <p>
                {say("Metrics", "本次指标")} · {metrics.slice(0, 4).join(" · ")}
                {metrics.length > 4
                  ? say(" and " + (metrics.length - 4) + " more", " 等 " + metrics.length + " 项")
                  : ""}
              </p>
              <p>{label(preset.check)}</p>
              <small>
                {say(
                  "Compare each matching group against its first row. Separate different units or conditions and retain source references.",
                  "相同指标、单位和口径以首行作基准，列出差值和出处。口径不同的记录单列。",
                )}
              </small>
            </div>
          ) : (
            <div className="study-plan">
              <p className="study-accounts">
                {counts
                  .slice(0, 4)
                  .map((c) => label(c.name) + " (" + c.rows.length + ")")
                  .join(" · ")}
                {counts.length > 4 ? " …" : ""}
              </p>
              {counts.length === 1 && (
                <strong>
                  {say("One account only. This is a self-review.", "只有一个账号，将做单账号复盘。")}
                </strong>
              )}
              <p>
                {say(
                  "Compare median likes seven days after posting. Check each number against the original rows.",
                  "比较发布七天后的点赞中位数，每个数字都可核对原始行。",
                )}
              </p>
              <p>
                {goal === "ideas"
                  ? say(
                      "Compare topics and suggest an experiment if there are enough posts.",
                      "对比选题，样本充足时再给出两周实验安排。",
                    )
                  : say("Deliver an account comparison and post details.", "交付账号表现对照和作品明细。")}
              </p>
              <small>
                {say("Likes cannot establish views or follower growth.", "点赞数不能推算播放量或涨粉。")}
              </small>
            </div>
          )}
          {data.source === "paste" && (
            <label className="line">
              <input
                type="checkbox"
                disabled={busy}
                checked={confirmed}
                onChange={(e) => confirm(e.target.checked)}
              />
              {preset
                ? say("I checked the units, conditions and sources", "已核对单位、比较口径和来源")
                : say("Same platform and seven-day window", "确认来自同一平台，均为发布七天后的点赞数")}
            </label>
          )}
          {projectId && (
            <p>
              {say("Project", "项目")} · {projects.find((p) => p.id === projectId)?.name} ({projectId})
            </p>
          )}
          {!chatId && !projectId && projects.length > 0 && (
            <label className="line">
              {say("Project", "项目")}
              <select disabled={busy} value={project} onChange={(e) => setProject(e.target.value)}>
                <option value="">{say("One-time study", "仅本次")}</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} · {p.id}
                  </option>
                ))}
              </select>
            </label>
          )}
          {desktop && (
            <label className="line">
              <input
                disabled={busy}
                type="checkbox"
                checked={pause}
                onChange={(e) => setPause(e.target.checked)}
              />
              {say("Pause after validation", "校验后暂停，等我继续")}
            </label>
          )}
          {retainable && (
            <label className="line">
              <input
                disabled={busy}
                type="checkbox"
                checked={keep}
                onChange={(e) => setKeep(e.target.checked)}
              />
              {say("Save this sample on this Mac", "在本机保存本次示例任务，重启后可继续")}
            </label>
          )}
          {failure && (
            <div role="alert">
              {say(
                "Could not confirm the task. Retry with the same request.",
                "未能确认任务状态。可用原请求重试。",
              )}
            </div>
          )}
        </>
      )}
      <p className="study-privacy">
        {desktop && step === "plan"
          ? retainable && keep
            ? say("Only this sample and its progress are saved locally.", "仅在本机保存示例任务和进度。")
            : say(
                "Local Python analysis, in memory only. No network, model or file access.",
                "本机 Python 计算，仅保留在内存中。不联网、不调用模型、不读取个人文件。",
              )
          : say(
              "Kept in this window only. No web, model or file access.",
              "仅保留到窗口关闭。不联网、不调用模型、不读取文件。",
            )}
      </p>
      <div className="row">
        {step !== "goal" && (
          <button
            disabled={busy}
            className="subtle"
            onClick={() =>
              setStep(
                step === "source" ? "goal" : step === "plan" && data.source === "paste" ? "paste" : "source",
              )
            }
          >
            <ArrowLeft size={14} />
            {say("Back", "上一步")}
          </button>
        )}
        {step === "paste" && (
          <button className="primary" disabled={!text.trim()} onClick={check}>
            {say("Check data", "检查数据")}
            <ArrowRight size={14} />
          </button>
        )}
        {step === "plan" && (
          <button
            className="primary"
            disabled={busy || (data.source === "paste" && !confirmed)}
            onClick={begin}
          >
            {busy ? say("Starting…", "受理中…") : say("Start research", "开始研究")}
            <ArrowRight size={14} />
          </button>
        )}
      </div>
    </dialog>
  );
}

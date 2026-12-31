import { useDesk } from "../../app/Workspace";
import { Select } from "../../components/Select";
import { followExample, windowOptions, type FeishuWindows } from "../../core/ipc/feishuPersonal";

type Props = {
  value: FeishuWindows;
  running: boolean;
  disabled: boolean;
  onChange: (next: FeishuWindows) => void;
};

export function FeishuWindowSettings({ value, running, disabled, onChange }: Props) {
  const { say } = useDesk();
  const example = followExample(value);
  function row(field: keyof FeishuWindows, title: string, hint: string) {
    const choices = windowOptions(field, value);
    const format = (n: number) => n < 60 ? n + say(" min", " 分钟") : n / 60 + say(" h", " 小时");
    return <div className="feishu-window">
      <div><strong>{title}</strong><p>{hint}</p></div>
      <Select size="compact" ariaLabel={title} value={String(value[field])}
        options={choices.map(n => ({ value: String(n), label: format(n) }))}
        disabled={running || disabled} onChange={next => {
          const minutes = choices.find(n => String(n) === next);
          if (minutes && minutes !== value[field]) onChange({ ...value, [field]: minutes });
        }} />
    </div>;
  }

  return <section className="feishu-windows" aria-label={say("Message and workflow timing", "消息与跟进时长")}>
    <p>{say("With auto-creation on, a single clear request can start a workflow without waiting for a reply.",
      "开启自动创建后，一条明确的委托就能触发工作流，无需等待你回复或窗口结束。")}</p>
    {row("context_minutes", say("Message context window", "消息上下文窗口"),
      say("Each message is kept from receipt for this long. Up to 100 messages.",
        "从每条消息收到时起计时。到期清除原文，最多保留 100 条。"))}
    {row("follow_minutes", say("Workflow follow-up window", "工作流跟进窗口"),
      say("Starts at creation. New relevant details restart the timer. Chatter and repeats do not.",
        "从创建工作流开始。收到有效补充后重新计时，闲聊和重复内容不续期。"))}
    {row("max_minutes", say("Maximum follow-up duration", "最长跟进时长"),
      say("A fixed limit from creation. Tracking ends but the draft stays.",
        "从创建时算起，续期也不能超过这个上限。到期停止跟进，保留草稿。"))}
    <p className="feishu-example">
      {say("A workflow created at 10:00 runs until " + example.initial + ". New details at " +
        example.reply + " move the cutoff to " + example.renewed + ". Tracking ends by " + example.end + ".",
        "例如，10:00 创建，原定 " + example.initial + " 停止跟进。" + example.reply +
        " 收到补充后，跟进至 " + example.renewed + "，最晚 " + example.end + " 结束。")}
    </p>
    <p>{running ? say("Stop receiving to edit these settings.", "停止接收后可修改以上设置。")
      : say("Saved automatically for this Feishu account.", "自动保存到本机，仅对当前飞书账号生效。")}</p>
  </section>;
}

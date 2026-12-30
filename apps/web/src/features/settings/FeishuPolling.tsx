import { useEffect, useState } from "react";
import { useDesk } from "../../app/Workspace";
import { Select } from "../../components/Select";
import { feishuPolling, pollIntervals, type PollSeconds } from "../../core/ipc/feishuPersonal";

export function useFeishuPolling() {
  const [seconds, setSeconds] = useState<PollSeconds>();
  const [busy, setBusy] = useState(true);
  const [failed, setFailed] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let active = true;
    setBusy(true);
    setFailed(false);
    feishuPolling({ op: "read" })
      .then(value => { if (active) setSeconds(value); })
      .catch(() => { if (active) setFailed(true); })
      .finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [attempt]);

  async function save(value: string) {
    const next = pollIntervals.find(n => String(n) === value);
    if (!next || next === seconds || busy) return;
    setBusy(true);
    setFailed(false);
    try {
      setSeconds(await feishuPolling({ op: "set", seconds: next }));
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  return { seconds, busy, failed, save, reload: () => retry(n => n + 1) };
}

export function FeishuPolling() {
  const { say } = useDesk();
  const { seconds, busy, failed, save, reload } = useFeishuPolling();
  const title = say("Feishu polling interval", "飞书消息轮询间隔");
  return (
    <div className="mode-polling">
      <div>
        <strong>{title}</strong>
        <p>{say("Saved automatically. Applies while receiving messages.", "自动保存，接收中也会生效。")}</p>
        {failed && (
          <p role="alert">
            {say("Could not read or save the interval.", "无法读取或保存轮询间隔。")}
            <button className="subtle" onClick={reload}>{say("Reload", "重新读取")}</button>
          </p>
        )}
      </div>
      <Select
        size="compact"
        ariaLabel={title}
        value={String(seconds ?? "")}
        placeholder="—"
        options={pollIntervals.map(n => ({
          value: String(n),
          label: n + say(" s", " 秒") + (n === 20 ? say(" (default)", "（默认）") : ""),
        }))}
        onChange={save}
        disabled={busy || !seconds}
      />
    </div>
  );
}

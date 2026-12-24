import { useCallback, createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { scenarios, type Focus } from "../core/preview/fileOrganization";
import { RunStatus } from "../core/enums";
import { checkHealth } from "../core/ipc/client";
import { listWorkspaces, saveWorkspace } from "../core/ipc/workspaces";
import * as prefIpc from "../core/ipc/preferences";
import {
  applyLocalPreferenceUpdate,
  removeLocalPreference,
  upsertLocalPreference,
} from "../core/preview/preferences";
import { desktop } from "../core/ipc/sample";
import * as filing from "../core/ipc/filing";
import { fileRecord, type FileSnapshot } from "../core/ipc/filingTypes";
import * as tasks from "../core/ipc/tasks";
import { comparison, exampleFacts } from "../core/preview/comparisons";
import type { ProjectProfile } from "../core/preview/projectTemplates";
import { changeProject, type ProjectChange } from "../core/preview/projects";
import { sameStudy } from "../core/preview/taskView";
import type { Snapshot } from "../core/ipc/taskTypes";
import { sample } from "../core/preview/research";
import { chatTitle, withTitle, hasSavedMessages } from "../core/preview/recentChats";
import { initialLocale, messages, saveLocale, type Locale } from "../core/locale";
import type { HealthResponse } from "../core/types";
import { useRecommendations } from "./useRecommendations";
import { useLocalModel } from "./useLocalModel";
import {
  addStudy,
  appendTurn,
  conversationScope,
  type Study,
  example,
  initialWorkspace,
  nextPrefixedId,
  previewTurn,
  transition,
  type Changes,
  type Copy,
  type Run,
  type Turn,
} from "../core/preview/workspace";

type Connection =
  { phase: "checking" | "failed" | "preview" } | { phase: "ready"; health: HealthResponse; time: Date };
function useStateModel() {
  const [locale, setLocale] = useState(initialLocale);
  const [saved, setSaved] = useState(true);
  const [connection, setConnection] = useState<Connection>({ phase: desktop ? "checking" : "preview" });
  const [attempt, setAttempt] = useState(0);
  const [state, update] = useState(initialWorkspace);
  const { chats, runs, reports, projects, stations } = state;
  async function renameChat(id: string, input: string) {
    const title = chatTitle(input);
    const chat = chats.find((c) => c.id === id);
    if (!title || !chat) throw new Error("invalid_title");
    if (hasSavedMessages(chat, reports)) await filing.renameConversation(id, title);
    update((old) => ({
      ...old,
      chats: old.chats.map((c) => (c.id === id ? withTitle(c, title) : c)),
    }));
  }
  const [stationError, setStationError] = useState(false);
  const [preferences, setPreferences] = useState<prefIpc.Preference[]>([]);
  const [memoryEnabled, setMemoryEnabled] = useState(true);
  const [preferenceError, setPreferenceError] = useState(false);
  async function reloadPreferences() {
    if (!desktop) return;
    try {
      const page = await prefIpc.listPreferences();
      setPreferences(page.preferences);
      setMemoryEnabled(page.enabled);
      setPreferenceError(false);
    } catch {
      setPreferenceError(true);
    }
  }
  async function savePreference(input: prefIpc.PreferenceCreate) {
    if (!desktop) {
      let saved!: prefIpc.Preference;
      setPreferences((old) => {
        const res = upsertLocalPreference(old, input, tasks.key());
        saved = res.saved;
        return res.list;
      });
      return saved;
    }
    const saved = await prefIpc.savePreference(input);
    setPreferences((old) => [saved, ...old.filter((p) => p.preference_id !== saved.preference_id)]);
    return saved;
  }
  async function updatePreference(change: prefIpc.PreferenceUpdate) {
    if (!desktop) {
      let updated!: prefIpc.Preference;
      setPreferences((old) => {
        const res = applyLocalPreferenceUpdate(old, change);
        updated = res.updated;
        return res.list;
      });
      return updated;
    }
    const updated = await prefIpc.updatePreference(change);
    setPreferences((old) => old.map((p) => (p.preference_id === updated.preference_id ? updated : p)));
    return updated;
  }
  async function forgetPreference(ref: prefIpc.PreferenceRef) {
    if (!desktop) {
      setPreferences((old) => removeLocalPreference(old, ref));
      return ref;
    }
    const deleted = await prefIpc.forgetPreference(ref);
    setPreferences((old) => old.filter((p) => p.preference_id !== deleted.preference_id));
    return deleted;
  }
  async function toggleMemory(enabled: boolean) {
    if (!desktop) {
      setMemoryEnabled(enabled);
      return;
    }
    const result = await prefIpc.setMemoryEnabled(enabled);
    setMemoryEnabled(result.enabled);
  }
  async function registerStation(id: string, profile: ProjectProfile, editing: boolean) {
    const station = await saveWorkspace(id, profile, editing);
    update((old) => ({
      ...old,
      stations: editing
        ? old.stations.map((s) => (s.id === id ? station : s))
        : [station, ...old.stations.filter((s) => s.id !== id)],
    }));
  }
  async function restoreStations() {
    try {
      const saved = await listWorkspaces();
      update((old) => {
        const known = new Set(old.stations.map((s) => s.id));
        return { ...old, stations: [...old.stations, ...saved.filter((s) => !known.has(s.id))] };
      });
      setStationError(false);
    } catch {
      setStationError(true);
    }
  }
  function applyProject(change: ProjectChange) {
    update((old) => changeProject(old, change));
  }
  const editorDrafts = useRef(new Map<string, ProjectProfile>());
  const projectDrafts = useRef(new Map<string, string>());
  const owners = useRef(new Map<string, string>());
  function owner(chatId?: string) {
    if (!chatId) return tasks.key();
    if (/^[0-9a-f]{32}$/.test(chatId)) return chatId;
    if (!owners.current.has(chatId)) owners.current.set(chatId, tasks.key());
    return owners.current.get(chatId)!;
  }
  const [saveChat, setSaveChat] = useState(false);
  function fileUpdate(file: FileSnapshot) {
    update((old) => {
      const current = old.runs.find((r) => r.id === file.run_id);
      if (
        !current?.file ||
        current.file.version > file.version ||
        current.file.conversation_id !== file.conversation_id ||
        current.file.message_id !== file.message_id
      )
        return old;
      const record = fileRecord(file, current.chatId);
      // A revoked folder name must not survive in a cached chat title or its source turn.
      const chats = old.chats.map((c) =>
        c.id === record.chatId
          ? {
              ...c,
              title: !c.renamed && c.turns[0]?.runId === record.id ? record.title : c.title,
              turns: c.turns.map((t) => (t.runId === record.id ? { ...t, user: record.title } : t)),
            }
          : c,
      );
      return { ...old, chats, runs: old.runs.map((r) => (r.id === record.id ? record : r)) };
    });
  }
  function attachFile(old: ReturnType<typeof initialWorkspace>, file: FileSnapshot, chatId: string) {
    if (old.runs.some((r) => r.id === file.run_id)) return old;
    const run = fileRecord(file, chatId);
    const chat = old.chats.find((c) => c.id === chatId) ?? { id: chatId, title: run.title, turns: [] };
    const turn: Turn = {
      user: run.title,
      runId: run.id,
      messageId: file.message_id,
      answer: ["Open the saved task to review the next step.", "打开已保存的任务查看下一步。"],
    };
    return {
      ...old,
      runs: [run, ...old.runs],
      chats: [{ ...chat, turns: [...chat.turns, turn] }, ...old.chats.filter((c) => c.id !== chatId)],
    };
  }
  async function beginFile(root: string | null, chatId?: string) {
    const file = await filing.start(owner(chatId), root);
    update((old) => attachFile(old, file, chatId ?? file.conversation_id));
    return file.run_id;
  }
  const [olderPending, setOlderPending] = useState(0);
  const [historyError, setHistoryError] = useState(false);
  const [before, setBefore] = useState<number | null>(0);
  const loading = useRef(false);
  async function restore(cursor = 0) {
    if (loading.current) return;
    loading.current = true;
    try {
      const page = await filing.history(cursor);
      update((old) => {
        let next = old;
        for (const entry of page.entries) {
          const id = entry.conversation_id;
          if (entry.file) next = attachFile(next, entry.file, id);
          else if (entry.study?.goal && !next.reports.some((r) => r.id === entry.run_id)) {
            const goal = entry.study.goal;
            next = addStudy(next, {
              backend: entry.study,
              goal,
              chatId: next.chats.find((c) => c.id === id)?.id,
              input: comparison(goal) ? exampleFacts(goal) : sample,
            });
          } else if (entry.text) {
            const chat = next.chats.find((c) => c.id === id) ?? {
              id,
              title: [entry.text, entry.text] as Copy,
              turns: [],
            };
            if (chat.turns.some((t) => t.messageId === entry.message_id)) continue;
            const turn: Turn = {
              messageId: entry.message_id,
              user: [entry.text, entry.text],
              answer: entry.answer
                ? [entry.answer, entry.answer]
                : ["No reply was recorded. Nothing was resent.", "未记录回复，未自动重发。"],
              model: "ALDER · Local",
            };
            next = {
              ...next,
              chats: [{ ...chat, turns: [...chat.turns, turn] }, ...next.chats.filter((c) => c.id !== id)],
            };
          }
        }
        const titles = new Map(page.conversations.map((c) => [c.conversation_id, c.title]));
        const restored = next.chats.map((c) => {
          const title = titles.get(c.id);
          return title && !c.renamed ? withTitle(c, title) : c;
        });
        function sorted<T extends { id: string }>(previous: T[], rows: T[], appendOlder = !!cursor) {
          const known = new Set(previous.map((r) => r.id));
          const fresh = rows.filter((r) => !known.has(r.id)).reverse();
          const kept = rows.filter((r) => known.has(r.id));
          return appendOlder ? [...kept, ...fresh] : [...fresh, ...kept];
        }
        return {
          ...next,
          // New local turns can arrive while the initial page is loading.
          chats: sorted(old.chats, restored, true),
          runs: sorted(old.runs, next.runs),
          reports: sorted(old.reports, next.reports),
        };
      });
      setOlderPending(page.older_pending);
      setBefore(page.next_before);
      setHistoryError(false);
    } catch {
      setHistoryError(true);
    } finally {
      loading.current = false;
    }
  }
  useEffect(() => {
    if (connection.phase === "ready") {
      void restore();
      void restoreStations();
      void reloadPreferences();
    }
  }, [connection.phase]);
  const runsRef = useRef(runs);
  runsRef.current = runs;
  const inflightFiles = useRef(new Set<string>());
  const activeFileKey = runs
    .filter((r) => r.file && ["planning", "applying", "undoing"].includes(r.file.stage))
    .map((r) => `${r.file!.run_id}:${r.file!.version}`)
    .join(",");
  useEffect(() => {
    if (!activeFileKey) return;
    let stopped = false;
    const inflight = inflightFiles.current;
    const timer = setInterval(() => {
      const active = runsRef.current.flatMap((r) =>
        r.file && ["planning", "applying", "undoing"].includes(r.file.stage) ? [r.file] : [],
      );
      for (const file of active) {
        if (inflight.has(file.run_id)) continue;
        inflight.add(file.run_id);
        void filing
          .follow(file)
          .then(
            (result) => {
              if (!stopped && result.version > file.version) fileUpdate(result);
            },
            () => {
              if (!stopped) setHistoryError(true);
            },
          )
          .finally(() => inflight.delete(file.run_id));
      }
    }, 500);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [activeFileKey]);
  const syncStudy = useCallback((previous: Snapshot, next?: Snapshot) => {
    update((old) => {
      let changed = false;
      const reports = old.reports.map((report) => {
        const current = report.backend;
        if (!current || current.run_id !== previous.run_id) return report;
        if (next && sameStudy(current, next)) {
          if (
            !report.syncFailed &&
            current.version === next.version &&
            current.last_seq === next.last_seq &&
            current.status === next.status &&
            current.phase === next.phase &&
            current.size === next.size
          ) {
            return report;
          }
          changed = true;
          return { ...report, backend: next, syncFailed: false };
        }
        if (previous === current && !report.syncFailed) {
          changed = true;
          return { ...report, syncFailed: true };
        }
        return report;
      });
      return changed ? { ...old, reports } : old;
    });
  }, []);
  function prepare(options: Study) {
    conversationScope(state, options.chatId, options.projectId);
    return tasks.startPayload(options, owner(options.chatId));
  }
  async function study(options: Study, payload: ReturnType<typeof prepare>) {
    if (!desktop) {
      let createdId = "";
      update((old) => {
        const next = addStudy(old, options);
        createdId = next.reports[0]?.id ?? "";
        return next;
      });
      return createdId;
    }
    const backend = await tasks.start(payload);
    update((old) => addStudy(old, { ...options, backend }));
    return backend.run_id;
  }
  const local = useLocalModel();
  const [modelDraft, setModelDraft] = useState({
    provider: "Ollama",
    endpoint: "http://localhost:11434",
    model: "",
  });
  const say = (en: string, zh: string) => (locale === "en" ? en : zh);
  const recommendations = useRecommendations(local, say);
  const label = (text: Copy) => say(...text);
  const t = messages[locale];
  useEffect(() => {
    document.documentElement.lang = locale;
    document.title = "ALDER · " + t.title;
  }, [locale, t]);
  useEffect(() => {
    if (!desktop) return;
    let active = true;
    setConnection({ phase: "checking" });
    checkHealth().then(
      (health) => {
        if (active) setConnection({ phase: "ready", health, time: new Date() });
      },
      () => {
        if (active) setConnection({ phase: "failed" });
      },
    );
    return () => {
      active = false;
    };
  }, [attempt]);
  function send(text: string, chatId?: string, requestedProject?: string) {
    const projectId = conversationScope(state, chatId, requestedProject);
    if (!text.trim() || local.busy) return;
    const id = chatId ?? (desktop ? tasks.key() : nextPrefixedId("C", chats.map((c) => c.id), 1));
    const messageId = local.active && saveChat && !projectId ? tasks.key() : undefined;
    const user: Copy = [text, text];
    const turn: Turn = local.active
      ? { user, messageId, answer: ["Thinking…", "正在回复…"], phase: "sending", model: local.active.model }
      : previewTurn(
          user,
          projects.find((p) => p.id === projectId),
        );
    if (local.active) {
      const sent = local.ask(
        owner(id),
        text,
        (answer, failed) => {
          const completed: Turn = { ...turn, answer, phase: failed ? "failed" : "answered" };
          update((old) => ({
            ...old,
            chats: old.chats.map((c) =>
              c.id === id ? { ...c, turns: c.turns.map((t) => (t === turn ? completed : t)) } : c,
            ),
          }));
        },
        { request_id: messageId },
      );
      if (!sent) return;
    }
    update((old) => appendTurn(old, id, turn, projectId));
    return id;
  }
  function start(chatId: string, focus: Focus) {
    const scenario = scenarios.find((item) => item.id === focus);
    const id = nextPrefixedId("R", runs.map((r) => r.id), 7);
    const title: Copy = scenario
      ? [scenario.name[0] + " · Sample", scenario.name[1] + " · 示例"]
      : ["Sample receipts", "示例票据"];
    const run: Run = {
      id,
      chatId,
      focus,
      title,
      status: RunStatus.INSPECTING,
      changes: {},
      source: desktop ? "sidecar" : "example",
    };
    const turn: Turn = {
      user: scenario
        ? ["Inspect the sample · " + scenario.name[0], "巡检示例 · " + scenario.name[1]]
        : ["Inspect the sample folder", "巡检示例文件夹"],
      focus,
      answer: ["Here’s the sample inspection.", "这是示例巡检任务。"],
      runId: id,
    };
    update((old) => ({
      ...old,
      chats: old.chats.map((c) => (c.id === chatId ? { ...c, turns: [...c.turns, turn] } : c)),
      runs: [run, ...old.runs],
    }));
    const task = desktop ? tasks.inspectReceipts(owner(chatId)) : Promise.resolve(example);
    task.then(
      (report) => editRun(id, (r) => ({ ...r, report, status: RunStatus.WAITING_APPROVAL })),
      () => editRun(id, (r) => ({ ...r, status: RunStatus.FAILED })),
    );
    return id;
  }
  function editRun(id: string, fn: (r: Run) => Run) {
    update((old) => ({ ...old, runs: old.runs.map((r) => (r.id === id ? fn(r) : r)) }));
  }
  const decide = (id: string, status: RunStatus, changes?: Changes) =>
    editRun(id, (r) => transition(r, status, changes));
  const changeLanguage = (next: Locale) => {
    setLocale(next);
    setSaved(saveLocale(next));
  };
  const statuses: Record<RunStatus, string> = {
    completed: say("Completed", "已完成"),
    cancelled: say("Cancelled", "已取消"),
    pending: say("Pending", "等待中"),
    inspecting: say("Inspecting", "只读巡检中"),
    waiting_approval: say("Pending review", "待审批"),
    committing: say("Applying", "应用中"),
    committed: say("Applied · demo", "已模拟应用"),
    rejected: say("Rejected", "已驳回"),
    rolled_back: say("Undone · demo", "已模拟撤销"),
    failed: say("Failed", "失败"),
  };
  return {
    chats,
    runs,
    projects,
    stations,
    applyProject,
    recommendations,
    registerStation,
    stationError,
    restoreStations,
    preferences,
    memoryEnabled,
    preferenceError,
    reloadPreferences,
    savePreference,
    updatePreference,
    forgetPreference,
    toggleMemory,
    renameChat,
    projectDrafts,
    editorDrafts,
    reports,
    study,
    syncStudy,
    prepare,
    fileUpdate,
    beginFile,
    saveChat,
    setSaveChat,
    olderPending,
    historyError,
    before,
    restore,
    modelDraft,
    setModelDraft,
    local,
    send,
    start,
    decide,
    statuses,
    locale,
    say,
    label,
    t,
    saved,
    changeLanguage,
    connection,
    retry: () => setAttempt((a) => a + 1),
  };
}
const Context = createContext<ReturnType<typeof useStateModel> | null>(null);
export function Workspace({ children }: { children: ReactNode }) {
  const value = useStateModel();
  return (
    <Context.Provider value={value}>
      {value.reports.map(({ backend, syncFailed }) =>
        backend && tasks.active(backend) && !syncFailed ? (
          <StudySubscription key={backend.run_id} snapshot={backend} publish={value.syncStudy} />
        ) : null,
      )}
      {children}
    </Context.Provider>
  );
}

// Keep one subscription per running study, independent of routes and language.
function StudySubscription({
  snapshot,
  publish,
}: {
  snapshot: Snapshot;
  publish: (previous: Snapshot, next?: Snapshot) => void;
}) {
  useEffect(() => {
    let stopped = false;
    let timer: number | undefined;
    const poll = async () => {
      try {
        const next = await tasks.follow(snapshot);
        if (stopped) return;
        const unchanged =
          next.version === snapshot.version &&
          next.last_seq === snapshot.last_seq &&
          next.status === snapshot.status &&
          next.phase === snapshot.phase &&
          next.size === snapshot.size;
        if (unchanged && tasks.active(next)) {
          timer = window.setTimeout(poll, 350);
          return;
        }
        publish(snapshot, next);
      } catch {
        if (!stopped) publish(snapshot);
      }
    };
    timer = window.setTimeout(poll, 350);
    return () => {
      stopped = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [snapshot, publish]);
  return null;
}
export function useDesk() {
  const desk = useContext(Context);
  if (!desk) throw new Error("Workspace provider required");
  return desk;
}

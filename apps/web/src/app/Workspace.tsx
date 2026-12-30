import { useCallback, createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { binding,deskAction,type Review,type Citation } from "../core/ipc/desk";
import { sendMessage } from "../core/ipc/chat";
import { conversationTitle, titleExcerpt, titleRequest } from "../core/preview/conversationNaming";
import { useWorkspaceAccess } from "./useWorkspaceAccess";
import { previous, type DraftSource, type draftPolicy } from "../core/preview/turnContext";
import { scenarios, type Focus } from "../core/preview/fileOrganization";
import { RunStatus, TaskStatus } from "../core/enums";
import { sourceOf, workflowChat } from "../core/preview/workflowChat";
import type { WorkDetail } from "../core/ipc/work";
import { desktopState, storageFailed } from "../core/ipc/desktop";
import { checkHealth } from "../core/ipc/client";
import { confirmMemory, deleteProject, listProjects, saveProject, type MemoryPreview } from "../core/ipc/projects";
import type { Project } from "../core/preview/research";
import { listWorkspaces } from "../core/ipc/workspaces";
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
import {
  changeProject,
  restoreProjectChats,
  validateMainBindings,
  projectQueryTarget,
  withoutChat,
  withoutProject,
  type ProjectChange,
} from "../core/preview/projects";
import { sameStudy } from "../core/preview/taskView";
import type { Snapshot, Result } from "../core/ipc/taskTypes";
import { sample,tableDraft } from "../core/preview/research";
import { chatTitle, withTitle, hasSavedMessages } from "../core/preview/recentChats";
import { initialLocale, messages, saveLocale, type Locale } from "../core/locale";
import { initialMaxTokens, saveMaxTokens, type Limit } from "../core/tokenLimit";
import type { HealthResponse } from "../core/types";
import { useRecommendations } from "./useRecommendations";
import { useMemoryHints } from "./useMemoryHints";
import { choiceKey } from "./useModelChoices";
import { useLocalModel } from "./useLocalModel";
import {
  addStudy,
  appendTurn,
  conversationScope,
  example,
  nextPrefixedId,
  previewTurn,
  transition,
  type Changes,
  type Chat,
  type Copy,
  type Run,
  type ThinkingStep,
  type Turn,
} from "../core/preview/workspace";

type Connection =
  { phase: "checking" | "failed" | "preview" } | { phase: "ready"; health: HealthResponse; time: Date };
function useStateModel() {
  const [locale, setLocale] = useState(initialLocale);
  const [maxTokens, setMaxTokensState] = useState(initialMaxTokens);
  const setMaxTokens = (value: Limit) => setMaxTokensState(saveMaxTokens(value));
  const [saved, setSaved] = useState(true);
  const [connection, setConnection] = useState<Connection>({ phase: desktop ? "checking" : "preview" });
  const [attempt, setAttempt] = useState(0);
  const [state, update] = useState(desktopState.initial);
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
  const [projectLoadError, setProjectLoadError] = useState(false);
  const [preferences, setPreferences] = useState<prefIpc.Preference[]>([]);
  const [memoryEnabled, setMemoryEnabled] = useState(true);
  const [preferenceError, setPreferenceError] = useState(false);
  const [preferencesReady, setPreferencesReady] = useState(false);
  const [restored, setRestored] = useState(!desktop);
  const local = useLocalModel(restored && !projectLoadError, projects);
  const workspaceAccess = useWorkspaceAccess(local.active);
  const memoryHints = useMemoryHints(memoryEnabled && preferencesReady && !preferenceError, local.active?.session);
  async function reloadPreferences() {
    if (!desktop) return;
    try {
      const page = await prefIpc.listPreferences();
      setPreferences(page.preferences);
      setMemoryEnabled(page.enabled);
      setPreferencesReady(true);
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
  async function restoreProjects() {
    try {
      const registered = await listProjects();
      // Only pre-M1 projects still use shared folder registrations.
      const legacy = new Set(registered.filter(p => p.stationId !== p.id).map(p => p.stationId));
      const saved = legacy.size ? (await listWorkspaces()).filter(s => legacy.has(s.id)) : [];
      validateMainBindings(registered, chats);
      update((old) => {
        const stations = [...old.stations.filter(s=>/^WS\d+$/.test(s.id)),...saved];
        const projects = [...old.projects.filter(p=>!p.revision),...registered];
        return restoreProjectChats({ ...old, stations, projects });
      });
      setProjectLoadError(false);
    } catch {
      setProjectLoadError(true);
    }
  }
  const [contextEpoch,setContextEpoch]=useState<number>();
  const seenEpoch=useRef<number | undefined>(undefined);
  async function refreshContext(){
    if(!desktop)return;
    try{
      const status=await deskAction({op:"status"});
      if(seenEpoch.current!==undefined && status.epoch<seenEpoch.current)return;
      const updated=seenEpoch.current!==undefined&&seenEpoch.current!==status.epoch;
      seenEpoch.current=status.epoch;
      if(updated){
        memoryHints.cancel();
        await Promise.all([restoreProjects(),reloadPreferences()]);
      }
      if(seenEpoch.current!==status.epoch)return;
      setMemoryEnabled(status.enabled);
      setContextEpoch(status.epoch);
    }catch{setContextEpoch(undefined)}
  }
  useEffect(()=>{
    if(!desktop||!restored)return;
    const refresh=()=>void refreshContext();
    refresh();
    window.addEventListener("focus",refresh);
    const timer=window.setInterval(refresh,4000);
    return ()=>{window.clearInterval(timer);window.removeEventListener("focus",refresh)};
  },[restored]);
  function installProject(project: Project, reportId?: string) {
    update((old) => {
      const next = { ...old, projects: old.projects.some((p) => p.id === project.id)
        ? old.projects.map((p) => p.id === project.id && (p.revision ?? 0) < (project.revision ?? 0) ? project : p)
        : [project, ...old.projects] };
      return restoreProjectChats(reportId ? changeProject(next, { kind: "link", projectId: project.id, reportId }) : next);
    });
  }
  async function registerProject(stationId: string | undefined, profile: ProjectProfile, current?: Project,
    reportId?: string, requestId?: string, folderSelection?: string) {
    const saved = await saveProject(stationId, profile, current, requestId, folderSelection);
    installProject(saved, reportId);
    return saved.id;
  }
  function activeStudy(chatId: string) {
    return reports.some(r => r.chatId === chatId && r.backend &&
      (r.backend.status === TaskStatus.PENDING || r.backend.status === TaskStatus.RUNNING ||
        r.backend.status === TaskStatus.PAUSED));
  }
  async function removeProject(project: Project) {
    if (editorDrafts.current.has(project.id) || chats.some((chat) =>
      chat.projectId === project.id && (activeStudy(chat.id) || chat.turns.some((turn) => turn.phase === "sending"))
    )) throw new Error("project_busy");
    if (project.revision) await deleteProject(project);
    memoryHints.cancel();
    for (const chat of chats.filter(c => c.projectId === project.id)) {
      const key = choiceKey(chat.id, project.id);
      projectDrafts.current.delete(key);
      desktopState.draft(key, "");
    }
    const scope = choiceKey(undefined, project.id);
    projectDrafts.current.delete(scope);
    desktopState.draft(scope, "");
    setPreferences((old) => old.filter((p) => p.scope_type !== "project" || p.scope_id !== project.id));
    update((old) => withoutProject(old, project.id));
    if (project.revision) void refreshContext();
  }
  async function removeChat(chat: Chat) {
    const busyRun = runs.some(
      (r) =>
        r.chatId === chat.id &&
        (r.status === RunStatus.WAITING_APPROVAL ||
          r.status === RunStatus.COMMITTING ||
          r.status === RunStatus.INSPECTING),
    );
    if (busyRun || activeStudy(chat.id) || chat.turns.some((turn) => turn.phase === "sending")) {
      throw new Error("chat_busy");
    }
    if (desktop && /^[0-9a-f]{32}$/.test(chat.id)) {
      await filing.deleteConversation(chat.id);
    }
    memoryHints.cancel();
    local.forget(chat.id);
    const scope = choiceKey(chat.id, chat.projectId);
    projectDrafts.current.delete(scope);
    desktopState.draft(scope, "");
    update((old) => withoutChat(old, chat.id));
  }
  async function applyMemory(review: MemoryPreview) {
    const changed = await confirmMemory(review);
    if ("stationId" in changed) installProject(changed);
    else update((old) => ({
      ...old, stations: old.stations.map((s) => s.id === changed.id ? changed : s),
    }));
  }
  function applyProject(change: ProjectChange) {
    update((old) => changeProject(old, change));
  }
  const editorDrafts = useRef(new Map<string, ProjectProfile>());
  const movedDraft = useRef<{ scope: string; source: DraftSource } | undefined>(undefined);
  const projectDrafts = useRef(new Map<string, string>(desktopState.read().drafts));
  const owners = useRef(new Map<string, string>());
  function owner(chatId?: string) {
    if (!chatId) return tasks.key();
    if (/^[0-9a-f]{32}$/.test(chatId)) return chatId;
    if (!owners.current.has(chatId)) owners.current.set(chatId, tasks.key());
    return owners.current.get(chatId)!;
  }
  const [saveChat, setSaveChat] = useState(()=>desktop&&desktopState.read().save);
  useLayoutEffect(()=>{
    if(desktop && (state!==desktopState.initial()||saveChat!==desktopState.read().save))desktopState.update(state,saveChat);
  },[state,saveChat]);
  function createWorkflowChat(project: Project, record: WorkDetail) {
    if (!saveChat || storageFailed() || !projects.includes(project)) return;
    const chat = workflowChat(project, record, tasks.key());
    if (!chat || !chat.workflow) return;
    update(old => ({ ...old, chats: [chat, ...old.chats] }));
    return chat.id;
  }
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
  function attachFile(old: ReturnType<typeof desktopState.initial>, file: FileSnapshot, chatId: string) {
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
          else if (entry.study?.goal) {
            const study=entry.study;
            const cached=next.reports.find(r=>r.id===study.run_id);
            if(cached){
              if(cached.chatId!==id||cached.projectId||cached.goal!==study.goal||cached.source!==study.source) continue;
              next={...next,reports:next.reports.map(r=>r===cached?{...r,backend:study}:r)};
              continue;
            }
            const goal = entry.study.goal;
            next = addStudy(next, {
              backend: entry.study,
              retained:true,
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
              model: entry.receipt?.model ?? "ALDER",
              receipt: entry.receipt ?? undefined,
              timing: entry.timing ?? undefined,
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
        // A demo chat can also contain SQL-backed model turns after connecting.
        // Merge timestamped messages without moving older, undated task cards.
        const time=(turn?:Turn)=>turn?.timing?.completed_at_ms??turn?.startedAt??0;
        const merged=sorted(old.chats,restored,true).map(chat=>{
          if(!chat.turns.every(t=>time(t)))return chat;
          const turns=[...chat.turns].sort((a,b)=>time(a)-time(b));
          return {...chat,turns,title:chat.renamed?chat.title:turns[0]?.user??chat.title};
        });
        const latest=(chat:typeof merged[number])=>time(chat.turns.at(-1));
        return {
          ...next,
          chats:merged.sort((a,b)=>latest(b)-latest(a)),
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
      void Promise.all([restore(), restoreProjects()]).then(()=>setRestored(true));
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
  const cacheResult=useCallback((snapshot:Snapshot,result:Result)=>{
    update(old=>({...old,reports:old.reports.map(r=>r.backend===snapshot&&r.retained ? {...r,...result}:r)}));
  },[]);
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
  // Only the first successful exchange may suggest a title. It never renames a project.
  async function nameConversation(id: string, session: string, question: string, stored: boolean) {
    const excerpt = titleExcerpt(question);
    if (!excerpt || !desktopState.read().save) return;
    try {
      const result = await sendMessage({
        session, conversation_id: tasks.key(), turn: 1, text: titleRequest(excerpt), one_shot: true,
      });
      const title = conversationTitle(excerpt, result.text);
      if (!title) return;
      if (stored) await filing.renameConversation(id, title, true);
      update((old) => ({
        ...old,
        chats: old.chats.map((chat) =>
          chat.id === id && !chat.renamed ? withTitle(chat, title) : chat,
        ),
      }));
    } catch {
      // Keep the original question when the independent request fails or a manual title won.
    }
  }

  function localProgressTurn(text: string, projectId: string, chatId?: string) {
    const id = projectQueryTarget(state, projectId, chatId, tasks.key());
    if (!id || local.blocked(id)) return;
    const turn: Turn = {
      user: [text, text], answer: ["Local project query", "本机项目查询"],
      startedAt: Date.now(), privateTurn: true, retained: saveChat, localProgress: true,
    };
    update(old => projectQueryTarget(old, projectId, chatId, id) === id ? appendTurn(old, id, turn, projectId) : old);
    return id;
  }
  function send(text: string, chatId: string | undefined, requestedProject: string | undefined,
    policy: ReturnType<typeof draftPolicy>, draftScope?: string, review?: Review, citations?: Citation[]) {
    const projectId = conversationScope(state, chatId, requestedProject);
    if (!text.trim() || local.blocked(chatId)) return;
    if (review?.work && (!local.active || !saveChat || !chatId || !policy.privateTurn || !policy.skipMemory ||
        !projectId || review.project?.project_id!==projectId ||
        !chats.some(c=>c.id===chatId && c.projectId===projectId))) return;
    const id = chatId ?? (desktop ? tasks.key() : nextPrefixedId("C", chats.map((c) => c.id), 1));
    const scope = draftScope ?? choiceKey(chatId, projectId);
    if (local.choices.blocked(scope, local.active?.model ?? "")) return;
    const defaults = local.choices.inherited(scope);
    const selection = local.active && local.choices.current(scope, local.active.model);
    const messageId = local.active && saveChat && !projectId ? tasks.key() : undefined;
    const user: Copy = [text, text];
    const project = projects.find((p) => p.id === projectId);
    const conversationId = owner(id);
    const suggest = memoryHints.prepare(id, conversationId, project, user, policy.skipMemory || !saveChat);
    const model=selection?.model??local.active?.model;
    if(local.active && model){
      if(review && (review.model!==model||review.endpoint!==local.active.endpoint))return;
      review ??= {private_turn:!!tableDraft(text)||policy.privateTurn,model,endpoint:local.active.endpoint,project:binding(project),epoch:project?contextEpoch:undefined,recent:previous(chats.find(c=>c.id===chatId),local.active.endpoint,model,saveChat,contextEpoch)};
      if (review.project && !review.private_turn && !review.sources?.length && !Object.keys(review.notes ?? {}).length) {
        const grant = workspaceAccess.token(review.project.station_id);
        if (review.epoch !== undefined) {
          review = {
            ...review, project_tools: locale === "en" ? "en" : "zh",
            task_conversation: saveChat ? id : undefined,
          };
        }
        if (grant && review.project_tools) review = { ...review, auto_grant: grant };
      }
    }
    const startedAt = Date.now();
    const started = performance.now();
    const turn: Turn = local.active
      ? { user, startedAt, messageId, answer: ["", ""], phase: "sending", model: selection?.model ?? local.active.model }
      : { ...previewTurn(user, project), timing: { completed_at_ms: Date.now(), elapsed_ms: Math.round(performance.now() - started) } };
    // SQLite owns regular model turns. Project and demo turns have no SQLite message.
    if (review?.work) {
      turn.workSource = sourceOf(review.work.pin);
    }
    if (policy.privateTurn) turn.privateTurn = true;
    turn.retained = saveChat && !messageId;
    if(citations?.length) turn.citations=citations.map(({path,first,last,version})=>({path,first,last,version}));
    if (local.active) {
      const session = local.active.session;
      const existing = chats.find((chat) => chat.id === chatId);
      const canName = saveChat && !review?.private_turn && !tableDraft(text) &&
        (!existing || (!existing.renamed && existing.turns.every((t) => t.phase === "failed")));
      let streamed = "";
      let thinkingText = "";
      let steps: ThinkingStep[] = [];
      let raf = 0;
      const markStep = (kind: ThinkingStep["kind"]) => {
        const now = Date.now();
        const last = steps[steps.length - 1];
        if (last?.kind === kind) return;
        const closed = last && !last.finishedAt ? [...steps.slice(0, -1), { ...last, finishedAt: now }] : steps;
        steps = [...closed, { kind, startedAt: now }];
      };
      const flushStream = () => {
        raf = 0;
        const answerSnap = streamed;
        const thinkingSnap = thinkingText;
        const stepsSnap = steps;
        update((old) => ({
          ...old,
          chats: old.chats.map((c) =>
            c.id === id
              ? {
                  ...c,
                  turns: c.turns.map((t) =>
                    t.phase === "sending" && t.startedAt === startedAt
                      ? {
                          ...t,
                          answer: [answerSnap, answerSnap],
                          thinking: thinkingSnap || undefined,
                          steps: stepsSnap.length ? stepsSnap : undefined,
                        }
                      : t,
                  ),
                }
              : c,
          ),
        }));
      };
      const sent = local.ask(
        conversationId,
        text,
        (answer, failed, number, receipt, timing, panel) => {
          if (raf) {
            window.cancelAnimationFrame(raf);
            raf = 0;
          }
          const finishedNow = Date.now();
          const finalSteps = steps.map((s) => (s.finishedAt ? s : { ...s, finishedAt: finishedNow }));
          if (!failed && (!panel || (panel.stop === "answer" && !panel.calls.length))) {
            void suggest?.afterReply(number);
            if (canName) void nameConversation(id, session, text, !!messageId);
          }
          const finalAnswer: Copy =
            failed && !review?.work && streamed.trim() && answer[0].startsWith("Stopped.")
              ? [streamed + "\n\n*(Stopped)*", streamed + "\n\n*(已停止生成)*"]
              : answer;
          const completed: Turn = {
            ...turn,
            answer: finalAnswer,
            panel,
            manualTools: !failed && !!review?.project_tools && !panel,
            thinking: !failed && thinkingText.trim() ? thinkingText : undefined,
            steps: finalSteps.length ? finalSteps : undefined,
            receipt,
            phase: failed ? "failed" : "answered",
            timing: timing ?? { completed_at_ms: Date.now(), elapsed_ms: Math.round(performance.now() - started) },
          };
          update((old) => ({
            ...old,
            chats: old.chats.map((c) =>
              c.id === id
                ? {
                    ...c,
                    turns: c.turns.map((t) =>
                      t === turn || (t.phase === "sending" && t.startedAt === startedAt)
                        ? completed
                        : t,
                    ),
                  }
                : c,
            ),
          }));
        },
        { request_id: messageId, memory: suggest?.binding, selection, review,
          max_tokens: defaults?.max_tokens ?? maxTokens,
          chat_revision: defaults ? local.modes.state?.chat_revision : undefined },
        (event) => {
          if (event.event === "chunk") {
            streamed += event.delta;
          } else if (event.event === "thinking") {
            thinkingText += event.delta;
            if (!steps.some((s) => s.kind === "thinking")) markStep("thinking");
          } else if (event.event === "step") {
            if (event.step === "reset") {
              streamed = "";
              thinkingText = "";
              steps = [];
            } else markStep(event.step);
          }
          if (!raf) raf = window.requestAnimationFrame(flushStream);
        },
      );
      if (!sent) return;
      local.choices.bind(scope, id, selection);
    } else void suggest?.afterReply();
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
    registerProject,
    removeProject,
    removeChat,
    applyMemory,
    memoryHints,
    restored,
    projectLoadError,
    restoreProjects,contextEpoch,refreshContext,workspaceAccess,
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
    movedDraft,
    editorDrafts,
    reports,
    syncStudy,
    cacheResult,
    fileUpdate,
    beginFile,
    saveChat,
    setSaveChat,
    olderPending,
    historyError,
    before,
    restore,
    stopReply:(id:string)=>local.cancel(owner(id)),
    availableHistory: (chat?: string) => chat ? local.availableHistory(owners.current.get(chat) ?? chat) : 0,
    modelDraft,
    setModelDraft,
    maxTokens,
    setMaxTokens,
    local,
    send,
    createWorkflowChat,
    localProgressTurn,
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

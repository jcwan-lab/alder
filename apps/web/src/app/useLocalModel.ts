import { chatError } from "../core/chatError";
import { desktop } from "../core/ipc/sample";
import { deskAction, binding } from "../core/ipc/desk";
import type { Project } from "../core/preview/research";
import { personalSources } from "../core/ipc/feishuPersonal";
import { isCloud, modelEndpoint } from "../core/localModel";
import { useModes } from "./useModes";
import { useModelChoices, type Connection } from "./useModelChoices";
import { useEffect, useRef, useState } from "react";
import {
  connectModel,
  restoreConnection,
  listProfiles,
  type SavedProfile,
  disconnectModel,
  sendMessage,
  type ChatOptions,
  type Receipt,
  type ReplyTiming,
  type Effort,
  type ConnectRequest,
  type StreamEvent,
} from "../core/ipc/chat";
import type { Copy } from "../core/preview/workspace";

type Cursor = { id: string; turn: number };
type Operation = "connect" | "disconnect" | "send";

export function useLocalModel(ready: boolean, projects: Project[]) {
  const attempted = useRef(false);
  const [restoring, setRestoring] = useState(false);
  const [restoreIssue, setRestoreIssue] = useState<"model" | "feishu">();
  const [connections, setConnections] = useState<Connection[]>([]);
  const [profiles, setProfiles] = useState<SavedProfile[]>([]);
  const [loadingProfiles, setLoadingProfiles] = useState(desktop);
  const [storageError, setStorageError] = useState(false);
  useEffect(() => {
    if (!desktop) return;
    let mounted = true;
    void listProfiles()
      .then(
        (rows) => {
          if (mounted) setProfiles(rows);
        },
        () => {
          if (mounted) setStorageError(true);
        },
      )
      .finally(() => {
        if (mounted) setLoadingProfiles(false);
      });
    return () => {
      mounted = false;
    };
  }, []);
  const modes = useModes();
  const choices = useModelChoices(connections, modes);
  const { active } = choices;
  const [busy, setBusy] = useState<Operation>();
  const [problem, setProblem] = useState<Copy>();
  const lock = useRef(false);
  const generation = useRef(0);
  const pending = useRef(new Map<string, () => void>());
  const owners = useRef(new Map<string, string>());
  const [, redraw] = useState(0);
  function blocked(id?: string) {
    return lock.current || pending.current.size >= 2 || !!(id && pending.current.has(id));
  }
  function cancel(id: string) {
    const session = owners.current.get(id);
    if (!session || !pending.current.has(id)) return;
    const stop = pending.current.get(id);
    pending.current.delete(id);
    owners.current.delete(id);
    conversations.current.delete(session + ":" + id);
    stop?.();
    redraw((i) => i + 1);
    void deskAction({ op: "cancel", session, conversation: id }).catch(() => {});
  }
  const conversations = useRef(new Map<string, Cursor>());

  function begin(operation: Operation, force = false) {
    if (lock.current && !force) return false;
    lock.current = true;
    setBusy(operation);
    setProblem(undefined);
    return true;
  }
  function finish(gen: number) {
    if (gen !== generation.current) return;
    lock.current = false;
    setBusy(undefined);
  }

  function remove(connection: Connection) {
    for (const [id, session] of owners.current) if (session === connection.session) cancel(id);
    for (const id of conversations.current.keys())
      if (id.startsWith(connection.session + ":")) conversations.current.delete(id);
    choices.clear(connection);
    setConnections((old) => old.filter((c) => c.session !== connection.session));
  }

  async function configure(config?: ConnectRequest, savedEffort?: Effort, target = active) {
    if (!begin(config ? "connect" : "disconnect")) return false;
    const gen = ++generation.current;
    try {
      if (config) {
        const result = await connectModel(config);
        const existing = connections.find((c) => c.provider === config.provider);
        if (existing) remove(existing);
        if (config.use_saved) choices.setDefaultEffort(savedEffort, result.session);
        if (config.cloud_consent) void choices.refresh(result.session);
        setConnections((old) => [
          {
            provider: config.provider,
            endpoint: config.endpoint,
            model: config.model,
            session: result.session,
            usesProfile: config.use_saved || config.remember,
          },
          ...old.filter((c) => c.provider !== config.provider),
        ]);
      } else if (target) {
        const state = modes.state;
        if (state?.background?.provider === target.provider && (state.resume || state.status !== "off")) {
          await modes.request({ op: "disable", revision: state.background_revision });
        }
        await disconnectModel(target.session);
        remove(target);
      }
      return true;
    } catch (reason) {
      if (gen !== generation.current) return false;
      if (reason === "credential_unavailable" || reason === "profile_changed") {
        setProblem([
          "Saved settings unavailable. Check Keychain or use a temporary connection.",
          "无法使用保存的配置。请检查钥匙串，或改用临时连接。",
        ]);
        return false;
      }
      if (config && isCloud(config.provider)) {
        setProblem([
          config.provider +
            " did not return a usable response. Check your API key, model ID, quota and network.",
          config.provider + " 未返回可用回复。请检查 API 密钥、模型标识、配额和网络连接。",
        ]);
        return false;
      }
      setProblem(
        config
          ? [
              "No usable reply. Check that the local server is running and the model ID and API key are correct.",
              "没有收到可用回复。请检查本机服务是否运行、模型标识和密钥是否正确。",
            ]
          : ["Could not disconnect this provider.", "未能断开该服务商的连接。"],
      );
    } finally {
      finish(gen);
    }
  }

  // Run once after local projects and profiles have loaded. Never expand "all" to
  // cover projects added since the last explicit authorization.
  useEffect(() => {
    const state = modes.state;
    if (!desktop || attempted.current || !ready || loadingProfiles || !state || modes.failed) return;
    attempted.current = true;
    const { background: model, resume } = state;
    if (!resume || !model || state.status !== "off") return;
    const profile = profiles.find(p => p.provider === model.provider && p.model === resume.profile &&
      modelEndpoint(p.endpoint) === model.endpoint && (!isCloud(p.provider) || p.has_key));
    const scope = projects.map(binding);
    if (!profile || !resume.projects.every(p => scope.some(s => s?.project_id === p.project_id &&
        s.station_id === p.station_id && s.revision === p.revision)) ||
        connections.length || !begin("connect")) {
      setRestoreIssue("model");
      return;
    }
    setRestoring(true);
    const gen = ++generation.current;
    void (async () => {
      const { provider, endpoint, model: base } = profile;
      let session: string | undefined;
      let connected = false;
      try {
        const result = await restoreConnection({ provider, endpoint, model: base,
          cloud_consent: isCloud(provider), remember: false, use_saved: true });
        session = result.session;
        const catalog = await choices.refresh(session);
        if (!catalog || generation.current !== gen) throw Error("catalog");
        const active = await modes.request({
          op: "background", restore: true, profile: base, session, catalog: catalog.revision,
          model: model.model, effort: model.effort ?? undefined, max_tokens: model.max_tokens,
          projects: resume.projects, budget: state.budget, revision: state.background_revision,
        });
        connected = true;
        choices.setDefaultEffort(profile.effort, session);
        setConnections([{ provider, endpoint, model: base, session, usesProfile: true }]);
        if (active.status === "ready") {
          await personalSources({ op: "restore", projects: active.projects,
            revision: active.background_revision, model: model.model, endpoint: model.endpoint });
        }
      } catch {
        if (session && !connected) await disconnectModel(session).catch(() => {});
        setRestoreIssue(connected ? "feishu" : "model");
      } finally {
        modes.refresh();
        setRestoring(false);
        finish(gen);
      }
    })();
  }, [ready, loadingProfiles, modes.state, modes.failed, profiles, projects]);

  function ask(
    chatId: string,
    text: string,
    done: (answer: Copy, failed: boolean, turn?: number, receipt?: Receipt, timing?: ReplyTiming, panel?:import("../core/preview/projectActions").ProjectPanel) => void,
    options: ChatOptions = {},
    onStream?: (event: StreamEvent) => void,
  ) {
    if (!active || blocked(chatId)) return false;
    const stop = () =>
      done(["Stopped. Any late reply will be ignored.", "已停止，之后返回的回复会被忽略。"], true);
    pending.current.set(chatId, stop);
    owners.current.set(chatId, active.session);
    redraw((i) => i + 1);
    const cursorKey = active.session + ":" + chatId;
    const cursor = (!options.one_shot ? conversations.current.get(cursorKey) : undefined) ?? {
      id: chatId,
      turn: 0,
    };
    const payload = {
      ...options,
      session: active.session,
      conversation_id: cursor.id,
      turn: cursor.turn + 1,
      text,
    };
    sendMessage(
      payload,
      onStream
        ? (event) => {
            if (pending.current.get(chatId) !== stop) return;
            onStream(event);
          }
        : undefined,
    )
      .then(
        (result) => {
          if (pending.current.get(chatId) !== stop) return;
          if (!options.one_shot)
            conversations.current.set(cursorKey, { id: cursor.id, turn: result.turn });
          done([result.text, result.text], false, result.turn, result.receipt, result.timing, result.panel);
        },
        (reason: unknown) => {
          if (pending.current.get(chatId) !== stop) return;
          const error = chatError(reason);
          if (reason === "session_expired") {
            owners.current.delete(chatId);
            remove(active);
            setProblem(error);
          }
          done(error, true);
        },
      )
      .finally(() => {
        if (pending.current.get(chatId) === stop) {
          pending.current.delete(chatId);
          owners.current.delete(chatId);
          redraw((i) => i + 1);
        }
      });
    return true;
  }
  function availableHistory(id: string) {
    return Math.min(6, conversations.current.get(active?.session + ":" + id)?.turn ?? 0);
  }
  return {
    connections,
    profiles,
    setProfiles,
    loadingProfiles,
    storageError,
    setStorageError,
    active,
    busy,
    blocked,
    cancel,
    sending: (id: string) => pending.current.has(id),
    problem,
    configure,
    ask,
    choices,
    modes: { ...modes, restoring, restoreIssue, clearRestoreIssue: () => setRestoreIssue(undefined) },
    availableHistory,
    forget(id: string) {
      for (const key of conversations.current.keys())
        if (key.endsWith(":" + id)) conversations.current.delete(key);
    },
  };
}

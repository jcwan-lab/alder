import { desktop } from "../core/ipc/sample";
import { deskAction } from "../core/ipc/desk";
import { isCloud } from "../core/localModel";
import { useModelChoices, type Connection } from "./useModelChoices";
import { useEffect, useRef, useState } from "react";
import {
  connectModel,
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

export function useLocalModel() {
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
  const choices = useModelChoices(connections);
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

  function ask(
    chatId: string,
    text: string,
    done: (answer: Copy, failed: boolean, turn?: number, receipt?: Receipt, timing?: ReplyTiming) => void,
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
          done([result.text, result.text], false, result.turn, result.receipt, result.timing);
        },
        (reason: unknown) => {
          if (pending.current.get(chatId) !== stop) return;
          if (reason === "selection_invalid") {
            done(
              ["Refresh the model list and review your selection.", "请刷新模型列表，重新核对本轮选择。"],
              true,
            );
            return;
          }
          const error: Copy =
            reason === "session_expired"
              ? ["Reconnect to continue.", "连接已失效，请重新连接。"]
              : reason === "busy"
                ? ["Two requests are active. Try again shortly.", "正在处理其他请求，请稍后重试。"]
                : reason === "plan_conflict" || reason === "run_conflict"
                  ? [
                      "Context changed. Review references and retry.",
                      "项目资料或权限已变化，请重新核对本次参考后重试。",
                    ]
                  : reason === "invalid_request" ||
                      reason === "frame_too_large" ||
                      reason === "unavailable"
                    ? [
                        "Request unavailable. Check your input and reduce references.",
                        "请求未完成，请检查输入或减少参考内容后重试。",
                      ]
                    : [
                        "No model reply. Check your connection and quota, then try again.",
                        "模型没有返回可用内容。请检查连接和配额后重试。",
                      ];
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
    availableHistory,
  };
}

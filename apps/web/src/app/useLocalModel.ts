import { useRef, useState } from "react";
import {
  connectModel,
  disconnectModel,
  sendMessage,
  type ChatOptions,
  type LocalModel,
  type ConnectRequest,
} from "../core/ipc/chat";
import type { Copy } from "../core/preview/workspace";

type Active = LocalModel & { session: string };
type Cursor = { id: string; turn: number };
type Operation = "connect" | "disconnect" | "send";

export function useLocalModel() {
  const [active, setActive] = useState<Active>();
  const [busy, setBusy] = useState<Operation>();
  const [problem, setProblem] = useState<Copy>();
  const lock = useRef(false);
  const generation = useRef(0);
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

  async function configure(config?: ConnectRequest) {
    const disconnecting = !config;
    if (!begin(disconnecting ? "disconnect" : "connect", disconnecting)) return;
    const gen = ++generation.current;
    conversations.current.clear();
    setActive(undefined);
    try {
      if (config) {
        const result = await connectModel(config);
        if (gen !== generation.current) return false;
        setActive({ endpoint: config.endpoint, model: config.model, session: result.session });
      } else {
        await disconnectModel();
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
      setProblem(
        config
          ? [
              "No usable reply. Check that the local server is running and the model ID and API key are correct.",
              "没有收到可用回复。请检查本机服务是否运行、模型标识和密钥是否正确。",
            ]
          : ["Connection lost. Demo mode is active.", "连接已断开，已返回演示模式。"],
      );
    } finally {
      finish(gen);
    }
  }

  function ask(
    chatId: string,
    text: string,
    done: (answer: Copy, failed: boolean) => void,
    options: ChatOptions = {},
  ) {
    if (!active || !begin("send")) return false;
    const gen = generation.current;
    const cursor = (!options.one_shot ? conversations.current.get(chatId) : undefined) ?? {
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
    sendMessage(payload)
      .then(
        (result) => {
          if (gen !== generation.current) return;
          if (!options.one_shot) conversations.current.set(chatId, { id: cursor.id, turn: result.turn });
          done([result.text, result.text], false);
        },
        (reason: unknown) => {
          if (gen !== generation.current) return;
          const error: Copy =
            reason === "model_unavailable"
              ? [
                  "No reply from the local model. Check the server and try again.",
                  "本机模型没有返回可用内容。请检查服务后重试。",
                ]
              : [
                  "This session ended. Reconnect in Settings to start with fresh context.",
                  "会话连接已失效。请在设置中重新连接，新连接将使用空白上下文。",
                ];
          if (reason !== "model_unavailable") {
            conversations.current.clear();
            setActive(undefined);
            setProblem(error);
          }
          done(error, true);
        },
      )
      .finally(() => finish(gen));
    return true;
  }
  return { active, busy, problem, configure, ask };
}

import { useCallback, useEffect, useRef, useState } from "react";
import { suggestMemory, type Hint, type MemoryMode } from "../core/ipc/projects";
import { key } from "../core/ipc/tasks";
import { suggestionKey } from "../core/preview/memory";
import type { Project } from "../core/preview/research";
import type { Copy } from "../core/preview/workspace";

type Pending = { projectId: string; revision: number; user: Copy; items: Hint[] };
const identity = (id: string, item: Hint) => suggestionKey(id, { field: item.field, value: item.quote });

export function useMemoryHints(enabled: boolean, session?: string) {
  const [pending, setPending] = useState<Pending>();
  const [choices, setChoices] = useState<Record<string, MemoryMode>>({});
  const muted = useRef(new Set<string>());
  const latest = useRef<{ chatId: string; requestId: string } | undefined>(undefined);

  const cancel = useCallback(() => {
    latest.current = undefined;
    setPending(undefined);
  }, []);
  const enter = useCallback((chatId?: string) => {
    if (latest.current?.chatId !== chatId) cancel();
  }, [cancel]);
  useEffect(() => {
    cancel();
    setChoices({});
    if (!enabled) muted.current.clear();
  }, [enabled, session, cancel]);
  useEffect(() => {
    if (!pending) return;
    const timer = window.setTimeout(cancel, 300_000);
    return () => window.clearTimeout(timer);
  }, [pending, cancel]);

  function mode(id: string): MemoryMode {
    return enabled && session ? choices[id] ?? "rules" : "rules";
  }
  function select(id: string, choice: MemoryMode) {
    cancel();
    setChoices(old => ({ ...old, [id]: choice }));
  }

  function prepare(chatId: string, conversationId: string, project: Project | undefined, user: Copy, imported: boolean) {
    cancel();
    if (!project?.revision) return;
    const scope = { project_id: project.id, station_id: project.stationId, revision: project.revision };
    const requestId = key();
    const active = () => latest.current?.requestId === requestId;
    latest.current = { chatId, requestId };
    const allowed = enabled && !imported && [...user[0]].length <= 500;
    return {
      binding: { ...scope, mode: allowed ? mode(project.id) : "rules" as const },
      async afterReply(turn?: number) {
        if (!active() || !allowed || (session && !turn)) return;
        try {
          const source = session && turn ? { session, turn } : { demo_text: user[0] };
          const items = await suggestMemory({ ...scope, ...source, conversation_id: conversationId, request_id: requestId });
          if (!active()) return;
          setPending({ projectId: project.id, revision: scope.revision, user,
            items: items.filter(item => user[0].includes(item.quote) && !muted.current.has(identity(project.id, item))) });
        } catch {
          // Suggestions are optional. Never replay a failed model call or interrupt chat.
        }
      },
    };
  }

  function dismiss(projectId: string, item: Hint, saved = false) {
    muted.current.add(identity(projectId, item));
    setPending(old => old?.items.includes(item) ? {
      ...old, revision: old.revision + Number(saved), items: old.items.filter(other => other !== item),
    } : old);
  }

  function forTurn(chatId: string, project: Project, user: Copy) {
    if (!enabled || latest.current?.chatId !== chatId || pending?.projectId !== project.id ||
        pending.revision !== project.revision || pending.user !== user) return [];
    return pending.items.filter(item => (item.previous ?? "") === (project[item.field] ?? ""));
  }
  return { cancel,prepare, forTurn, dismiss, enabled, mode, select, enter };
}

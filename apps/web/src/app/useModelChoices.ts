import { useEffect, useRef, useState } from "react";
import type { useModes } from "./useModes";
import { desktop } from "../core/ipc/sample";
import { providerForChat, isCloud } from "../core/localModel";
import { desktopState } from "../core/ipc/desktop";
import { listModels, type Catalog, type Selection, type Effort, type ModelProfile } from "../core/ipc/chat";

export const choiceKey = (chat?: string, project?: string) => chat ?? "draft:" + (project ?? "");

export type Connection = ModelProfile & { session: string; usesProfile: boolean };
type Directory = {
  status: "idle" | "loading" | "failed" | "limited" | "denied";
  catalog?: Catalog;
  updated?: number;
  defaultEffort?: Effort;
};
type Picked = { provider: string; selection?: Selection };
const initial: Directory = { status: "idle" };

export function useModelChoices(connections: Connection[], modes: ReturnType<typeof useModes>) {
  const [scope, setScope] = useState("");
  const [directories, setDirectories] = useState<Record<string, Directory>>({});
  const [picks, setPicks] = useState<Record<string, Picked>>({});
  const tickets = useRef(new Map<string, number>());
  const [clock, tick] = useState(0);
  const preference = (key: string) => desktopState.read().choices.find((c) => c.scope === key);
  const defaults = modes.state?.conversation;
  const overridden = (key: string) => !!(picks[key] || preference(key));
  const inherited = (key: string) => (overridden(key) ? undefined : defaults);
  const wanted = (key: string) => picks[key]?.provider ?? preference(key)?.provider ?? defaults?.provider;
  const active = providerForChat(connections, wanted(scope));

  function directory(session?: string) {
    const state = session ? (directories[session] ?? initial) : initial;
    const expires = (state.updated ?? 0) + (state.catalog?.ttl ?? 0) * 1000;
    return { ...state, expired: !!state.catalog && Date.now() >= expires };
  }
  useEffect(() => {
    const remaining = Object.values(directories)
      .map((d) => (d.updated ?? 0) + (d.catalog?.ttl ?? 0) * 1000 - Date.now())
      .filter((ms) => ms > 0);
    if (!remaining.length) return;
    const timer = window.setTimeout(() => tick((i) => i + 1), Math.min(...remaining) + 5);
    return () => window.clearTimeout(timer);
  }, [directories, clock]);

  function update(session: string, patch: Partial<Directory>) {
    setDirectories((all) => ({ ...all, [session]: { ...initial, ...all[session], ...patch } }));
  }
  function clear(connection: Connection) {
    tickets.current.delete(connection.session);
    setDirectories((all) => {
      const copy = { ...all };
      delete copy[connection.session];
      return copy;
    });
    setPicks((all) =>
      Object.fromEntries(
        Object.entries(all).map(([key, item]) => [
          key,
          item.provider === connection.provider ? { provider: item.provider } : item,
        ]),
      ),
    );
  }

  const resident = modes.state?.status === "ready" ? modes.state.background : undefined;
  const session = connections.find(c => c.provider === resident?.provider)?.session;
  const currentDirectory = session ? directories[session] : undefined;
  useEffect(() => {
    const catalog = currentDirectory?.catalog;
    if (!session || !catalog || !currentDirectory.updated || currentDirectory.status !== "idle") return;
    // Refresh at 90% of the TTL so a long catch-up can keep its verified selection.
    const due = currentDirectory.updated + catalog.ttl * 1000 * 0.9;
    const timer = window.setTimeout(() => {
      void refresh(session, catalog.revision).then(modes.refresh);
    }, Math.max(0, due - Date.now()));
    return () => clearTimeout(timer);
  }, [session, currentDirectory, modes.refresh]);

  async function refresh(session: string, renew?: string) {
    const ticket = (tickets.current.get(session) ?? 0) + 1;
    tickets.current.set(session, ticket);
    if (!renew) update(session, { status: "loading" });
    try {
      const result = await listModels(session, renew);
      if (ticket !== tickets.current.get(session)) return;
      if (result.session !== session) throw Error("wrong_session");
      update(session, { catalog: result, status: "idle", updated: Date.now() });
      return result;
    } catch (error) {
      if (ticket !== tickets.current.get(session)) return;
      const denied = error === "catalog_denied" || error === "session_expired";
      update(
        session,
        denied
          ? { status: "denied", catalog: undefined, updated: undefined }
          : { status: error === "catalog_limited" ? "limited" : "failed" },
      );
    }
  }

  function current(key: string, model: string): Selection | undefined {
    if (!active) return;
    const catalog = directory(active.session).catalog;
    const pick = picks[key];
    const remembered = preference(key);
    const stored = pick?.provider === active.provider ? pick.selection : undefined;
    const saved = remembered?.provider === active.provider ? remembered : undefined;
    const mode = inherited(key);
    const name = stored?.model ?? saved?.model ?? mode?.model ?? model;
    const entry = catalog?.models.find((e) => e.model === name);
    if (!catalog && !mode && !stored && (!saved || saved.model === model)) return;
    const preferred = directory(active.session).defaultEffort;
    const effort = mode
      ? (mode.effort ?? undefined)
      : stored
        ? stored.effort
        : saved
          ? saved.effort
          : preferred && entry?.efforts.includes(preferred)
            ? preferred
            : undefined;
    const fast = stored?.fast ?? false;
    const valid = entry && (!effort || entry.efforts.includes(effort)) && (!fast || entry.fast);
    return {
      model: name,
      effort,
      fast,
      confirmed_model: stored?.confirmed_model,
      revision: valid && catalog ? catalog.revision : "",
    };
  }
  function save(key: string, connection: Connection, selection?: Selection, from?: string) {
    desktopState.remember(
      {
        scope: key,
        provider: connection.provider,
        model: selection?.model ?? connection.model,
        effort: selection?.effort,
      },
      from,
    );
    setPicks((old) => {
      const next = { ...old, [key]: { provider: connection.provider, selection } };
      if (from && from !== key) delete next[from];
      return next;
    });
  }
  function choose(key: string, choice: Selection, connection = active) {
    if (!connection) return;
    const state = directory(connection.session);
    if (state.status !== "idle" || state.expired || choice.revision !== state.catalog?.revision) return;
    save(key, connection, choice);
  }
  function useTestedDefault(key: string, connection: Connection) {
    const state = directory(connection.session);
    if (!isCloud(connection.provider) && state.status === "failed" && !state.catalog) {
      save(key, connection);
    }
  }
  function bind(key: string, chat: string, selection?: Selection) {
    if (active && overridden(key)) save(chat, active, selection, key);
  }
  function reset(key: string) {
    desktopState.forgetChoice(key);
    setPicks((old) => {
      const next = { ...old };
      delete next[key];
      return next;
    });
  }
  function blocked(key: string, model: string) {
    if (!active) return !!wanted(key);
    const mode = inherited(key);
    const endpoint = active.endpoint
      .replace(/^http:\/\/localhost:/, "http://127.0.0.1:")
      .replace(/^(http:\/\/127\.0\.0\.1:\d+)(?:\/v1)?\/?$/, "$1/v1");
    if (mode && mode.endpoint !== endpoint) return true;
    if (desktop && (!modes.state || modes.failed) && !overridden(key)) return true;
    const state = directory(active.session);
    const selected = current(key, model);
    return (
      !!(wanted(key) && wanted(key) !== active.provider) ||
      state.status === "loading" ||
      state.status === "denied" ||
      state.expired ||
      !!(selected && !selected.revision)
    );
  }

  return {
    active,
    reset,
    overridden,
    inherited,
    setScope,
    clear,
    refresh,
    choose,
    useTestedDefault,
    bind,
    current,
    blocked,
    directory,
    missing: wanted(scope) && wanted(scope) !== active?.provider ? wanted(scope) : undefined,
    ...directory(active?.session),
    setDefaultEffort: (effort?: Effort, session = active?.session) => {
      if (session) update(session, { defaultEffort: effort });
    },
  };
}

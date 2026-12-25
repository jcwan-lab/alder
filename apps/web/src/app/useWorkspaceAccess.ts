import { useCallback, useRef, useState } from "react";
import { deskAction } from "../core/ipc/desk";
import type { Connection } from "./useModelChoices";

type Access = {
  session?: string;
  readable: boolean;
  grant?: string;
  pending?: boolean;
  error?: boolean;
  dismissed?: boolean;
};

// Only the host retains consent. A fresh model session needs a fresh capability.
export function useWorkspaceAccess(active?: Connection) {
  const session = active?.session;
  const [states, setStates] = useState<Record<string, Access>>({});
  const tickets = useRef(new Map<string, number>());
  const load = useCallback(
    async (station: string, action: "restore" | "allow" | "stop" = "restore") => {
      const ticket = (tickets.current.get(station) ?? 0) + 1;
      tickets.current.set(station, ticket);
      function update(next: Access) {
        if (tickets.current.get(station) !== ticket) return;
        setStates((old) => ({
          ...old,
          [station]: {
            ...next,
            dismissed:
              action === "stop" ||
              (action === "restore" && old[station]?.session === session && old[station]?.dismissed),
          },
        }));
      }
      update({ session, pending: true, readable: false });
      try {
        const result = await deskAction(
          action === "stop"
            ? { op: "stop_search", station_id: station }
            : session
              ? {
                  op: action === "allow" ? "allow_search" : "restore_search",
                  station_id: station,
                  session,
                }
              : { op: action === "allow" ? "allow_local" : "search_status", station_id: station },
        );
        update({ session, readable: result.readable, grant: result.grant });
      } catch {
        update({ session, readable: false, error: true });
      }
    },
    [session],
  );
  function get(station: string) {
    const state = states[station];
    return state?.session === session ? state : undefined;
  }
  return { load, get, token: (station: string) => get(station)?.grant };
}

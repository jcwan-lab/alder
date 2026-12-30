import { useCallback, useEffect, useRef, useState } from "react";
import { coordinate, type ModeState, type CoordinatorQuery } from "../core/ipc/coordinator";
import { desktop } from "../core/ipc/sample";

export function useModes() {
  const [state, setState] = useState<ModeState>();
  const [failed, setFailed] = useState(false);
  const ticket = useRef(0);
  const request = useCallback(async (query: CoordinatorQuery) => {
    const id = ++ticket.current;
    try {
      const result = await coordinate(query);
      if (ticket.current === id) {
        setState(result);
        setFailed(false);
      }
      return result;
    } catch (error) {
      if (ticket.current === id && query.op === "read") setFailed(true);
      throw error;
    }
  }, []);
  const refresh = useCallback(() => {
    if (desktop) void request({ op: "read" }).catch(() => {});
  }, [request]);
  useEffect(refresh, [refresh]);
  return { state, failed, request, refresh };
}

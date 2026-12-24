import { useState } from "react";
import { key } from "../core/ipc/tasks";
import type { ProjectProfile } from "../core/preview/projectTemplates";
import {
  type Kind,
  type Suggestions,
  parseRecommendations,
  recommendationRequest,
} from "../core/preview/recommendations";
import type { useLocalModel } from "./useLocalModel";

type Entry = { request: string | undefined; result: Suggestions | "busy" | "failed" };
// Only a confirmation or an explicit refresh may call the model. Navigation never submits data.
export function useRecommendations(
  local: ReturnType<typeof useLocalModel>,
  say: (en: string, zh: string) => string,
) {
  const [entries, update] = useState<Record<string, Entry>>({});
  function generate(kind: Kind, id: string, profile: ProjectProfile) {
    const request = recommendationRequest(kind, profile, say);
    function put(result: Entry["result"]) {
      update((prev) => ({ ...prev, [id]: { request, result } }));
    }
    if (!request || !local.active) return;
    const sent = local.ask(
      key(),
      request,
      (answer, failed) => put(failed ? "failed" : (parseRecommendations(kind, answer[0]) ?? "failed")),
      { one_shot: true },
    );
    put(sent ? "busy" : "failed");
  }
  function read(kind: Kind, profile: ProjectProfile & { id: string }) {
    const entry = entries[profile.id];
    if (entry && entry.request === recommendationRequest(kind, profile, say)) return entry.result;
  }
  return { generate, read };
}

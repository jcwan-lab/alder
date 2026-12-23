import { invoke } from "@tauri-apps/api/core";
import type { HealthResponse } from "../types";

export function checkHealth(): Promise<HealthResponse> {
  return invoke<HealthResponse>("health");
}

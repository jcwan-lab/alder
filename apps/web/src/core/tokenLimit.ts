export type Limit = number | "unlimited";

export const MIN_OUTPUT_TOKENS = 256;
export const MAX_OUTPUT_TOKENS = 16384;
export const DEFAULT_OUTPUT_TOKENS = 8192;
export const TOKEN_PRESETS = [1024, 2048, 4096, 8192, 16384] as const;

const STORAGE_KEY = "alder.maxOutputTokens";

export function clampOutputTokens(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_OUTPUT_TOKENS;
  return Math.min(MAX_OUTPUT_TOKENS, Math.max(MIN_OUTPUT_TOKENS, Math.round(value)));
}

export function initialMaxTokens(): Limit {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_OUTPUT_TOKENS;
    if (raw === "unlimited") return raw;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return DEFAULT_OUTPUT_TOKENS;
    return clampOutputTokens(parsed);
  } catch {
    return DEFAULT_OUTPUT_TOKENS;
  }
}

export function saveMaxTokens(value: Limit): Limit {
  const clamped = value === "unlimited" ? value : clampOutputTokens(value);
  try {
    localStorage.setItem(STORAGE_KEY, String(clamped));
  } catch {
    // Keep the value for the current window if storage is unavailable.
  }
  return clamped;
}

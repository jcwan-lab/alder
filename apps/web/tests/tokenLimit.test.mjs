import assert from "node:assert/strict";
import test from "node:test";
import {
  clampOutputTokens,
  DEFAULT_OUTPUT_TOKENS,
  MAX_OUTPUT_TOKENS,
  MIN_OUTPUT_TOKENS,
  TOKEN_PRESETS,
} from "../src/core/tokenLimit.ts";

test("output token limits clamp cleanly within allowed bounds", () => {
  assert.equal(clampOutputTokens(10), MIN_OUTPUT_TOKENS);
  assert.equal(clampOutputTokens(256), 256);
  assert.equal(clampOutputTokens(4096.4), 4096);
  assert.equal(clampOutputTokens(99999), MAX_OUTPUT_TOKENS);
  assert.equal(clampOutputTokens(Number.NaN), DEFAULT_OUTPUT_TOKENS);
  assert.equal(clampOutputTokens(Number.POSITIVE_INFINITY), DEFAULT_OUTPUT_TOKENS);
  assert.ok(TOKEN_PRESETS.every((p) => p >= MIN_OUTPUT_TOKENS && p <= MAX_OUTPUT_TOKENS));
});

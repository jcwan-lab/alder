import test from "node:test";
import assert from "node:assert/strict";
import { matchesProfile } from "../src/core/localModel.ts";

test("Saved credentials require the original provider, endpoint and model", () => {
  const saved = { provider: "Ollama", model: "example", endpoint: "http://localhost:11434" };
  assert.equal(matchesProfile(saved, saved), true);
  assert.equal(matchesProfile(saved, null), false);
  for (const patch of [{ provider: "vLLM" }, { model: "other" }, { endpoint: "http://localhost:8888" }]) {
    assert.equal(matchesProfile({ ...saved, ...patch }, saved), false);
  }
});

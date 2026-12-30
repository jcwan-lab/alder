import test from "node:test";
import assert from "node:assert/strict";
import { matchesProfile, modelEndpoint } from "../src/core/localModel.ts";

test("live local model destinations match Sidecar addresses without rewriting cloud endpoints", () => {
  for (const host of ["localhost", "127.0.0.1"]) {
    for (const suffix of ["", "/", "/v1", "/v1/"]) {
      assert.equal(modelEndpoint("http://" + host + ":11434" + suffix), "http://127.0.0.1:11434/v1");
    }
  }
  assert.equal(modelEndpoint("https://api.openai.com/v1"), "https://api.openai.com/v1");
});

test("Saved credentials require the original provider, endpoint and model", () => {
  const saved = { provider: "Ollama", model: "example", endpoint: "http://localhost:11434" };
  assert.equal(matchesProfile(saved, saved), true);
  assert.equal(matchesProfile(saved, null), false);
  for (const patch of [{ provider: "vLLM" }, { model: "other" }, { endpoint: "http://localhost:8888" }]) {
    assert.equal(matchesProfile({ ...saved, ...patch }, saved), false);
  }
});

test("Gemini is separate from local profiles and only accepts the fixed cloud endpoint", async () => {
  const { providerDefaults, validateDestination } = await import("../src/core/localModel.ts");
  const gemini = providerDefaults("Gemini");
  assert.equal(gemini.endpoint, "https://generativelanguage.googleapis.com/v1beta/openai");
  assert.deepEqual(validateDestination(gemini), { validName: true, validEndpoint: true });
  for (const endpoint of ["http://localhost:1234", gemini.endpoint + "/extra", "https://example.invalid"])
    assert.equal(validateDestination({ ...gemini, endpoint }).validEndpoint, false);
  for (const provider of ["Ollama", "vLLM", "OpenAI compatible"])
    assert.equal(validateDestination({ ...gemini, provider }).validEndpoint, false);
  assert.equal(validateDestination({ ...gemini, model: "model" }).validName, false);
  assert.equal(matchesProfile({ ...gemini, model: "gemini-other" }, gemini), false);
});

test("Official providers cannot reuse a key or override a destination", async () => {
  const { isCloud, providerDefaults, validateDestination } = await import("../src/core/localModel.ts");
  const profiles = ["Gemini", "OpenAI", "Claude", "DeepSeek"].map(providerDefaults);
  for (const profile of profiles) {
    assert.ok(isCloud(profile.provider));
    assert.deepEqual(validateDestination(profile), { validEndpoint: true, validName: true });
    for (const other of profiles.filter(item => item !== profile)) {
      assert.equal(validateDestination({ ...profile, endpoint: other.endpoint }).validEndpoint, false);
      assert.equal(validateDestination({ ...profile, model: other.model }).validName, false);
      assert.equal(matchesProfile(profile, other), false);
    }
  }
  for (const local of ["OpenAI compatible", "Ollama", "vLLM", "constructor"])
    assert.equal(isCloud(local), false);
});

test("Provider selection is scoped to each chat, including disconnected chats", async () => {
  const { providerForChat } = await import("../src/core/localModel.ts");
  const a = { provider: "Gemini", session: "a" };
  const b = { provider: "Claude", session: "b" };
  assert.equal(providerForChat([b, a]), b);
  assert.equal(providerForChat([b, a], a.provider), a);
  assert.equal(providerForChat([b, a], b.provider), b);
  assert.equal(providerForChat([b], a.provider), undefined);
  assert.equal(providerForChat([], b.provider), undefined);
});

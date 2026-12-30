// Mirrors the Sidecar's LocalModel schema so unsupported addresses fail before IPC.
export function validLocalEndpoint(value: string) {
  const port = Number(
    value.match(/^http:\/\/(?:localhost|127\.0\.0\.1):([1-9][0-9]{0,4})(?:\/v1)?\/?$/)?.[1],
  );
  return port >= 1024 && port <= 65535;
}

// Compare a live destination with the Sidecar's normalized local model address.
// Credential lookups still require the original exact endpoint in matchesProfile.
export function modelEndpoint(value: string) {
  return value.replace(
    /^http:\/\/(?:127\.0\.0\.1|localhost):([1-9][0-9]{0,4})(?:\/v1)?\/?$/,
    "http://127.0.0.1:$1/v1",
  );
}

export function validLocalModel(value: string) {
  return /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/.test(value) && !/[:-]cloud$/i.test(value);
}

type Destination = { endpoint: string; model: string; provider: string };

export function matchesProfile(draft: Destination, saved?: Destination | null) {
  return (
    !!saved &&
    draft.provider === saved.provider &&
    draft.model === saved.model &&
    draft.endpoint === saved.endpoint
  );
}

export const geminiEndpoint = "https://generativelanguage.googleapis.com/v1beta/openai";

const cloudProfiles = {
  Gemini: {
    endpoint: geminiEndpoint,
    model: "gemini-3.1-flash-lite",
    pattern: /^gemini-[a-zA-Z0-9][a-zA-Z0-9._-]*$/,
  },
  OpenAI: {
    endpoint: "https://api.openai.com/v1",
    model: "gpt-5.4-mini",
    pattern: /^(?:gpt-[a-zA-Z0-9]|o[134])[a-zA-Z0-9._-]*$/,
  },
  DeepSeek: {
    endpoint: "https://api.deepseek.com",
    model: "deepseek-flash",
    pattern: /^deepseek-[a-zA-Z0-9][a-zA-Z0-9._-]*$/,
  },
  Claude: {
    endpoint: "https://api.anthropic.com/v1",
    model: "claude-sonnet-4-6",
    pattern: /^claude-[a-zA-Z0-9][a-zA-Z0-9._-]*$/,
  },
};

export const providers = ["Ollama", ...Object.keys(cloudProfiles), "OpenAI compatible", "vLLM"];

export function isCloud(provider?: string): provider is keyof typeof cloudProfiles {
  return !!provider && Object.hasOwn(cloudProfiles, provider);
}

export function providerDefaults(provider: string): Destination {
  if (isCloud(provider)) {
    const { endpoint, model } = cloudProfiles[provider];
    return { provider, endpoint, model };
  }
  return {
    provider,
    endpoint: provider === "Ollama" ? "http://localhost:11434" : "http://127.0.0.1:8000/v1",
    model: "",
  };
}

export function validateDestination({ provider, endpoint, model }: Destination) {
  if (isCloud(provider)) {
    const profile = cloudProfiles[provider];
    return {
      validEndpoint: endpoint === profile.endpoint,
      validName: model.length <= 128 && profile.pattern.test(model),
    };
  }
  return { validEndpoint: validLocalEndpoint(endpoint), validName: validLocalModel(model) };
}

export function providerForChat<T extends { provider: string }>(
  connections: T[],
  preferred?: string,
): T | undefined {
  // A disconnected chat must never silently move to another recipient.
  return preferred ? connections.find((c) => c.provider === preferred) : connections[0];
}

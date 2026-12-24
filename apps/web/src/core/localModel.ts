// Mirrors the Sidecar's LocalModel schema so unsupported addresses fail before IPC.
export function validLocalEndpoint(value: string) {
  const port = Number(
    value.match(/^http:\/\/(?:localhost|127\.0\.0\.1):([1-9][0-9]{0,4})(?:\/v1)?\/?$/)?.[1],
  );
  return port >= 1024 && port <= 65535;
}

export function validLocalModel(value: string) {
  return /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/.test(value) && !/[:-]cloud$/i.test(value);
}

type Destination = { endpoint: string; model: string; provider: string };

export function matchesProfile(draft: Destination, saved?: Destination | null) {
  return !!saved && draft.provider === saved.provider &&
    draft.model === saved.model && draft.endpoint === saved.endpoint;
}

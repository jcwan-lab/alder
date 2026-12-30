import { invoke } from "@tauri-apps/api/core";
import { migrateLegacy } from "../preview/migrate";
import { saveProject } from "./projects";
import { saveWorkspace } from "./workspaces";
import { key } from "./tasks";
import { desktop } from "./sample";
import {
  emptyDesktop,
  restoreDesktop,
  archive,
  type DesktopData,
  type ModelPreference,
} from "../preview/desktop";
import { initialWorkspace, type PreviewState } from "../preview/workspace";

type Envelope = { version: 1; revision: number; data: DesktopData };
let revision = 0;
let writing = false;
let pending = false;
const pendingWrites = new Set<() => void>();
let ready = false;
let failed = false;
let data = emptyDesktop();
let initial = initialWorkspace();
const listeners = new Set<() => void>();
function failure() {
  failed = true;
  listeners.forEach((f) => f());
}
export const observeStorage = (notify: () => void) => {
  listeners.add(notify);
  return () => {
    listeners.delete(notify);
  };
};
export const storageFailed = () => failed;
export async function openDesktop() {
  if (!desktop) return;
  try {
    const stored = await invoke<Envelope | null>("load_desktop");
    if (stored !== null) {
      if (stored.version !== 1 || !Number.isSafeInteger(stored.revision) || stored.revision < 1)
        throw Error("unsupported_version");
      initial = restoreDesktop(stored.data);
      revision = stored.revision;
      data = await migrateLegacy(stored.data, {
        key,
        persist: async (next) => {
          restoreDesktop(next);
          const saved = await invoke<number>("save_desktop", {
            payload: { version: 1, revision, data: next },
          });
          if (saved !== revision + 1) throw Error("migration_conflict");
          revision = saved;
        },
        station: (nonce, s) => saveWorkspace(nonce, s, false, true),
        project: (nonce, parent, p) => saveProject(parent, p, undefined, nonce),
      });
      initial = restoreDesktop(data);
    }
    ready = true;
  } catch {
    failure();
  }
}

// At most one IPC write in flight. While it runs, only the latest snapshot is needed.
async function persist() {
  if (!desktop || !ready || failed) return;
  pending = true;
  if (writing) return;
  writing = true;
  try {
    while (pending) {
      pending = false;
      const payload: Envelope = { version: 1, revision, data };
      const next = await invoke<number>("save_desktop", { payload });
      if (next !== revision + 1) throw Error("desktop_conflict");
      revision = next;
    }
  } catch {
    failure();
  } finally {
    writing = false;
    pendingWrites.forEach(resolve => resolve());
    pendingWrites.clear();
  }
}

export const desktopState = {
  initial: () => initial,
  read: () => data,
  // Rust checks project membership against the committed snapshot before issuing a work reference.
  async waitForChat(id: string, projectId: string) {
    if (writing) await new Promise<void>(resolve => pendingWrites.add(resolve));
    return ready && !failed && data.save &&
      data.chats.some(c => c.id === id && c.projectId === projectId);
  },
  update(state: PreviewState, save: boolean) {
    const next = { ...data, ...archive(state), save };
    if (JSON.stringify(next) === JSON.stringify(data)) return;
    data = next;
    void persist();
  },
  draft(scope: string, value: string) {
    const drafts = new Map(data.drafts);
    if (!value && !drafts.has(scope)) return;
    if (value) drafts.set(scope, value);
    else drafts.delete(scope);
    data = { ...data, drafts: Array.from(drafts) };
    void persist();
  },
  route(path: string) {
    if (path === data.route) return;
    data = { ...data, route: path };
    void persist();
  },
  forgetChoice(scope: string) {
    data = { ...data, choices: data.choices.filter((c) => c.scope !== scope) };
    void persist();
  },
  remember(item: ModelPreference, from?: string) {
    if (!data.save) return;
    const choices = data.choices.filter((c) => c.scope !== item.scope && c.scope !== from);
    data = { ...data, choices: [...choices, item] };
    void persist();
  },
};

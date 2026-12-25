import type { DesktopData } from "./desktop.ts";
import type { Station, Project } from "./research.ts";

type Legacy = { migrationKey?: string };
type Backend = {
  key: () => string;
  persist: (data: DesktopData) => Promise<void>;
  station: (key: string, old: Station) => Promise<Station>;
  project: (key: string, station: string, old: Project) => Promise<Project>;
};

// Journal random request keys before the first DB write. A restart replays the same creates.
export async function migrateLegacy(data: DesktopData, backend: Backend): Promise<DesktopData> {
  if (!data.stations.length) return data;
  const keys = new Set<string>();
  function prepare<T extends { id: string }>(old: T): T & Legacy {
    const migrationKey = (old as Legacy).migrationKey ?? backend.key();
    if (!/^[a-f0-9]{32}$/.test(migrationKey) || keys.has(migrationKey)) throw Error("invalid_migration");
    keys.add(migrationKey);
    return { ...old, migrationKey };
  }
  const stations = data.stations.map(prepare),
    projects = data.projects.map(prepare);
  await backend.persist({ ...data, stations, projects });
  const ids = new Map<string, string>();
  for (const station of stations)
    ids.set(station.id, (await backend.station(station.migrationKey!, station)).id);
  for (const p of projects) {
    const parent = ids.get(p.stationId);
    if (!parent) throw Error("missing_parent");
    ids.set(p.id, (await backend.project(p.migrationKey!, parent, p)).id);
  }
  if (new Set(ids.values()).size !== ids.size) throw Error("duplicate_identity");
  const rewrite = (id?: string) => (id ? (ids.get(id) ?? id) : undefined);
  const scope = (value: string) =>
    value.startsWith("draft:") && ids.has(value.slice(6)) ? "draft:" + ids.get(value.slice(6)) : value;
  const result: DesktopData = {
    ...data,
    stations: [],
    projects: [],
    chats: data.chats.map((c) => ({ ...c, projectId: rewrite(c.projectId) })),
    reports: data.reports.map((r) => ({
      ...r,
      projectId: rewrite(r.projectId),
      linkedProjectId: rewrite(r.linkedProjectId),
    })),
    drafts: data.drafts.map(([k, v]) => [scope(k), v]),
    choices: data.choices.map((c) => ({ ...c, scope: scope(c.scope) })),
    route: data.route.replace(
      /^([/]workspaces[/](?:stations[/])?)(WS?\d+)(?=[/]|$)/,
      (_, root, id) => root + rewrite(id),
    ),
  };
  await backend.persist(result);
  return result;
}

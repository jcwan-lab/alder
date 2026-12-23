import { isTauri } from "@tauri-apps/api/core";
import { Box, Cable, Cpu, Database, FolderOpen, RefreshCw, ShieldCheck } from "lucide-react";
import { Sidebar, type Page } from "./Sidebar";
import { useEffect, useState } from "react";

import { checkHealth } from "../core/ipc/client";
import { initialLocale, messages, saveLocale } from "../core/locale";
import type { HealthResponse } from "../core/types";

type State = { phase: "checking" | "failed" | "preview" } | { phase: "ready"; health: HealthResponse; time: Date };

export function App() {
  const [page, setPage] = useState<Page>("overview");
  const [locale, setLocale] = useState(initialLocale);
  const [saved, setSaved] = useState(true);
  const [state, setState] = useState<State>({ phase: "checking" });
  const [attempt, setAttempt] = useState(0);
  const t = messages[locale];

  useEffect(() => {
    document.documentElement.lang = locale;
    document.title = `ALDER · ${t.title}`;
  }, [locale, t]);

  useEffect(() => {
    if (!isTauri()) {
      setState({ phase: "preview" });
      return;
    }
    let active = true;
    setState({ phase: "checking" });
    checkHealth().then(
      (health) => { if (active) setState({ phase: "ready", health, time: new Date() }); },
      () => { if (active) setState({ phase: "failed" }); },
    );
    return () => { active = false; };
  }, [attempt]);

  const checking = state.phase === "checking";
  const ready = state.phase === "ready";
  const overview = page === "overview";
  const rows = [
    { icon: Box, label: t.desktop, value: "Tauri 2" },
    { icon: Cpu, label: t.version, value: ready ? `Python Sidecar · v${state.health.version}` : "—" },
    { icon: Database, label: t.storage, value: ready ? "SQLite" : "—" },
    { icon: Cable, label: t.channel, value: ready ? t.pipes : "—" },
  ];

  return (
    <div className="flex h-screen overflow-hidden">
      <Sidebar page={page} locale={locale} onPage={setPage} onLocale={(next) => {
        setLocale(next);
        setSaved(saveLocale(next));
      }} />
      <main className="min-w-0 flex-1 overflow-y-auto px-5 py-7 sm:px-8">
        <div className="mx-auto max-w-5xl space-y-5">
          <header className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="text-2xl font-semibold tracking-tight">{overview ? t.title : t.detail}</h1>
              <p className="mt-1.5 text-sm text-muted">{t.description}</p>
            </div>
            {state.phase !== "preview" && (
              <button onClick={() => setAttempt((n) => n + 1)} disabled={checking}
                className="flex items-center gap-2 rounded-xl bg-brand px-4 py-2.5 text-sm font-medium text-white shadow-sm hover:bg-action disabled:opacity-60">
                <RefreshCw size={15} className={checking ? "animate-spin" : ""} />{t.retry}
              </button>
            )}
          </header>
          {!saved && <p role="alert" className="text-sm text-amber-800">{t.unavailable}</p>}
          <section className="rounded-2xl border border-line bg-white shadow-xs">
            <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-4">
              <h2 className="text-base font-semibold">{t.connection}</h2>
              <span role="status" className={`flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${ready ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-800"}`}>
                <span className="size-1.5 rounded-full bg-current" />{t[state.phase]}
              </span>
            </div>
            <dl className="divide-y divide-line px-5">
              {rows.slice(0, overview ? 3 : 4).map(({icon: Icon, label, value}) => (
                <div key={label} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
                  <dt className="flex items-center gap-3 text-muted">
                    <span className="rounded-lg bg-selected p-2 text-action"><Icon size={16} /></span>
                    {label}
                  </dt>
                  <dd className="font-medium">{value}</dd>
                </div>
              ))}
            </dl>
            <p className="rounded-b-2xl border-t border-line bg-[#fcfbfe] px-5 py-3 text-xs text-muted">
              {ready ? `${t.checked} · ${state.time.toLocaleTimeString(locale)}`
                : state.phase === "preview" ? t.browser : checking ? t.checking : t.error}
            </p>
          </section>
          {overview ? (
            <section className="rounded-2xl border border-line bg-white p-5 shadow-xs">
              <h2 className="flex items-center gap-2 font-semibold">
                <FolderOpen size={18} className="text-brand" />{t.tasks}
                <span className="rounded-md bg-soft px-2 py-1 text-xs font-medium text-muted">{t.later}</span>
              </h2>
              <p className="mt-2 text-sm leading-6 text-muted">{t.status}</p>
            </section>
          ) : (
            <p className="flex items-start gap-2 rounded-xl border border-indigo-100 bg-selected p-4 text-sm text-indigo-900">
              <ShieldCheck size={18} className="shrink-0" /> {t.privacy}
            </p>
          )}
        </div>
      </main>
    </div>
  );
}

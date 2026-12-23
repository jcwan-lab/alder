import { Activity, LayoutGrid, Monitor, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { useState } from "react";
import { messages, type Locale } from "../core/locale";

export type Page = "overview" | "runtime";

interface Props {
  page: Page;
  locale: Locale;
  onLocale: (locale: Locale) => void;
  onPage: (page: Page) => void;
}

export function Sidebar({ page, locale, onLocale, onPage }: Props) {
  const [collapsed, setCollapsed] = useState(false);
  const t = messages[locale];
  const Toggle = collapsed ? PanelLeftOpen : PanelLeftClose;
  const toggleLabel = collapsed ? t.expand : t.collapse;

  return (
    <aside className={`flex shrink-0 flex-col border-r border-line bg-white transition-[width] max-[740px]:w-[68px] ${collapsed ? "w-[68px]" : "w-[224px]"}`}>
      <div className={`flex items-center gap-2.5 p-5 max-[740px]:flex-col ${collapsed ? "flex-col" : ""}`}>
        <img src="/alder.svg" alt="" width="28" height="28" />
        {!collapsed && <span className="mr-auto font-bold tracking-[.14em] max-[740px]:hidden">ALDER</span>}
        <button className="rounded-md p-1 text-muted hover:bg-soft max-[740px]:hidden"
          aria-label={toggleLabel} title={toggleLabel} onClick={() => setCollapsed(!collapsed)}>
          <Toggle size={17} />
        </button>
      </div>
      <nav className="space-y-1 px-3">
        {(["overview", "runtime"] as const).map((key) => {
          const Icon = key === "overview" ? LayoutGrid : Activity;
          return (
            <button key={key} aria-current={page === key ? "page" : undefined}
              title={t[key]} aria-label={t[key]} onClick={() => onPage(key)}
              className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm font-medium text-muted hover:bg-soft">
              <Icon className="shrink-0" size={17} />
              {!collapsed && <span className="max-[740px]:hidden">{t[key]}</span>}
            </button>
          );
        })}
      </nav>
      <div className="mt-auto border-t border-line p-3">
        <div className={`flex items-center justify-between gap-2 max-[740px]:flex-col ${collapsed ? "flex-col" : ""}`}>
          <span className="flex items-center gap-2 text-xs text-muted" title={t.local}>
            <Monitor size={15} />
            {!collapsed && <span className="max-[740px]:hidden">{t.local}</span>}
          </span>
          <div role="group" aria-label={t.language}
            className={`flex rounded-lg border border-line p-0.5 max-[740px]:flex-col ${collapsed ? "flex-col" : ""}`}>
            {(["en", "zh-CN"] as const).map((lang) => (
              <button key={lang} lang={lang} aria-pressed={locale === lang}
                onClick={() => onLocale(lang)} className="rounded-md px-1.5 py-1 text-xs font-semibold text-muted hover:bg-soft">
                {lang === "en" ? "EN" : "中文"}
              </button>
            ))}
          </div>
        </div>
      </div>
    </aside>
  );
}

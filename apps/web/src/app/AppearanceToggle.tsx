import { Monitor, Moon, Sun } from "lucide-react";
import { useEffect, useState } from "react";
import { setWindowAppearance } from "../core/ipc/appearance";
import { useDesk } from "./Workspace";

const key = "alder.appearance";
type Appearance = "day" | "night" | "system";
const system = window.matchMedia("(prefers-color-scheme: dark)");
let preference: Appearance = "system";

function applyAppearance() {
  const night = preference === "system" ? system.matches : preference === "night";
  const root = document.documentElement;
  root.dataset.appearance = night ? "night" : "day";
  const rail = getComputedStyle(root).getPropertyValue("--rail").trim();
  void setWindowAppearance(night ? "dark" : "light", rail).catch(() => {
    console.warn("Could not sync the native window appearance.");
  });
}

export function restoreAppearance() {
  try {
    const saved = localStorage.getItem(key);
    if (saved === "day" || saved === "night") preference = saved;
  } catch {
    // Use the system appearance if storage is unavailable.
  }
  applyAppearance();
}

export function AppearanceToggle() {
  const { say } = useDesk();
  const [choice, setChoice] = useState(preference);
  useEffect(() => {
    if (choice !== "system") return;
    if (system.matches !== (document.documentElement.dataset.appearance === "night")) applyAppearance();
    system.addEventListener("change", applyAppearance);
    return () => system.removeEventListener("change", applyAppearance);
  }, [choice]);
  function change(next: Appearance) {
    preference = next;
    setChoice(next);
    applyAppearance();
    try {
      localStorage.setItem(key, next);
    } catch {
      // Keep the current choice in memory.
    }
  }
  const options = [
    ["day", Sun, say("Light mode", "浅色模式")],
    ["night", Moon, say("Dark mode", "深色模式")],
    ["system", Monitor, say("Follow system", "跟随系统")],
  ] as const;
  return (
    <div className="appearance" role="group" aria-label={say("Appearance", "外观")}>
      {options.map(([value, Icon, title]) => (
        <button key={value} title={title} aria-label={title} aria-pressed={choice === value}
          onClick={() => change(value)}><Icon size={15} /></button>
      ))}
    </div>
  );
}

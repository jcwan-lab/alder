import { Moon, Sun } from "lucide-react";
import { useLayoutEffect, useState } from "react";
import { useDesk } from "./Workspace";

const key = "alder.appearance";

function initialAppearance() {
  try {
    return localStorage.getItem(key) === "night" ? "night" : "day";
  } catch {
    return "day";
  }
}

export function AppearanceToggle() {
  const { say } = useDesk();
  const [appearance, setAppearance] = useState(initialAppearance);
  useLayoutEffect(() => {
    document.documentElement.dataset.appearance = appearance;
  }, [appearance]);
  const night = appearance === "night";
  const label = night ? say("Use light mode", "切换到浅色模式") : say("Use dark mode", "切换到深色模式");
  function changeAppearance() {
    const next = night ? "day" : "night";
    setAppearance(next);
    try {
      localStorage.setItem(key, next);
    } catch {
      // The current window can still change its appearance without browser storage.
    }
  }
  return (
    <button className="icon appearance" onClick={changeAppearance} aria-label={label} title={label}>
      {night ? <Sun size={17} /> : <Moon size={16} />}
    </button>
  );
}

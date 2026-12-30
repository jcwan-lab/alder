import { getCurrentWindow } from "@tauri-apps/api/window";
import { desktop } from "./sample";

export async function setWindowAppearance(theme: "light" | "dark", background: string) {
  if (!desktop) return;
  const current = getCurrentWindow();
  await Promise.all([current.setTheme(theme), current.setBackgroundColor(background)]);
}

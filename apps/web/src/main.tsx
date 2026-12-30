import { desktop } from "./core/ipc/sample";
import { openDesktop } from "./core/ipc/desktop";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { App } from "./app/App";
import { restoreAppearance } from "./app/AppearanceToggle";
import "./core/styles/index.css";
import "./core/styles/shell.css";
import "./core/styles/workbench.css";
import "./core/styles/research.css";
import "./core/styles/studies.css";
import "./core/styles/projects.css";
import "./core/styles/editor.css";
import "./features/workbench/chat.css";

if (desktop && /Macintosh/.test(navigator.userAgent)) document.documentElement.dataset.mac = "true";
restoreAppearance();
void openDesktop().then(() =>
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  ),
);

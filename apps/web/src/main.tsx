import { openDesktop } from "./core/ipc/desktop";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { App } from "./app/App";
import "./core/styles/index.css";
import "./core/styles/shell.css";
import "./core/styles/workbench.css";
import "./core/styles/research.css";
import "./core/styles/studies.css";
import "./core/styles/projects.css";
import "./core/styles/editor.css";
import "./features/workbench/chat.css";

void openDesktop().then(() =>
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  ),
);

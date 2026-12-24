# ALDER

English · [简体中文](README_zh.md)

**ALDER 1.1.0 is a personal research assistant for Mac.** Compare models, products or industry data using examples or your own tables. Trace a finding to the rows behind it, bring reports into a workspace, and save explicitly confirmed per-workspace or per-folder preferences you can edit, pause or forget at any time. Offline studies need no API key.

[Build from source](#build-the-macos-desktop-app) · [Development progress](#development-progress) · [Architecture](harness/architecture/README.md)

## Build the macOS desktop app

This is the `v1.1.0` source release. Build on the Mac you intend to use. The build was checked on Apple Silicon. This release does not include a Developer ID signed and notarized installer.

### 1. Prepare your Mac

- Check for Xcode Command Line Tools with `xcode-select -p`. If missing, run `xcode-select --install` and finish the installation.
- Install stable Rust with Cargo, Node.js 22.13 or newer with npm, and uv. The repository defaults to Python 3.12. Run `uv python install 3.12` if needed.
- The first build downloads dependencies. The repository supplies the Tauri CLI and PyInstaller.

### 2. Clone and build

Copy the HTTPS clone URL from **Code** on the repository page. Replace `REPOSITORY_URL` below with that URL and run the commands in Terminal. If you already have the desired revision checked out, start at `uv sync` in the repository root.

```sh
git clone --branch v1.1.0 --depth 1 "REPOSITORY_URL" alder
cd alder
uv sync --locked --group desktop
npm --prefix apps/web ci
npm --prefix apps/web run tauri -- build --bundles app
```

The build packages the Python sidecar, compiles the React interface and bundles both into `ALDER.app` with Tauri. Running `npm --prefix apps/web run build` alone produces only web assets.

### 3. Check and launch

Run the following from the repository root in the same terminal.

```sh
APP="apps/web/src-tauri/target/release/bundle/macos/ALDER.app"
"$APP/Contents/MacOS/alder" --check-sidecar
open "$APP"
```

A healthy build prints the following before the window opens.

```json
{"status":"ok","version":"1.1.0","database_backend":"sqlite"}
```

Switch languages at the bottom of the sidebar. You can copy the entire `ALDER.app` to Applications. The app runs without a separate Python installation or development server. For development, run `./dev/start.sh` after installing dependencies. Restart that command after editing Python. See the [developer guide](dev/README.md).

**Upgrading from a preview build?** The app now has a new identifier and uses a separate data directory and Keychain entry. Earlier data stays in place. Reconfigure your model in Settings.

## Development Progress

### Try a study

Choose **Capabilities → Compare AI models → View example → Start research**. Check the 3 percentage point accuracy difference and the 25 ms P95 latency difference. Open the source rows to see why a result from a different dataset appears separately.

- **Models, competing products, industry reports and technical options** accept samples or six-column tables. Only comparable rows contribute to differences.
- **Creator research and content experiments** accept four-column tables. The current metric is likes after seven days. Select a bar to inspect individual posts.
- All six analyses run locally. They do not browse the web, fetch papers, call a model or read your folder for research data. [Research guide](harness/architecture/research-experience.md) · [Task service](harness/plan/release_1.0.0/m4-tasks.md)

### Workspaces, projects and conversations

Choose **Workspaces → New workspace**. Describe what you are working on and your goal in separate fields. Pick how you like to receive answers during co-design. All three are optional.

After confirmation, pick a suggested project or create your own. Select a question inside the project to fill the composer. **Add background** inserts notes you can edit before sending. You can request Agent recommendations from a connected local model at confirmation. Offline suggestions are available without a model.

When you choose a folder, ALDER looks only for these three files at its root. Missing files are fine.

```text
MyWorkspace/
├── README.md
├── AGENTS.md
└── BACKGROUND.md
```

Use `README.md` for an overview, `AGENTS.md` for working preferences and `BACKGROUND.md` for context and goals. ALDER does not read or migrate older nested background files. To reuse notes, put the relevant content in the root `BACKGROUND.md`. Review and deselect excerpts before deciding whether to send them to your local model.

Both workspace and project pages include a Markdown editor with document previews. Connect a model to refine a document or select a passage and choose **Refine quote**. Workspace edits save to ALDER’s local database and persist across restarts; **the editor leaves files on disk unchanged.**

### Personal memory and preferences (1.1.0)

Confirm **Remember this setup** on a project report (or **Remember this folder rule** on an applied file task) to store defaults scoped strictly by workspace/project ID or authorized folder identity (`device:inode`). Open **Settings → Preferences** (`/settings/preferences`) to inspect every saved rule, jump back to its source run, edit defaults, pause/resume globally or per rule, or forget a preference permanently.

- Preferences never grant file, tool or network access, and never infer rules automatically from past runs.
- Same-named workspaces or folders stay isolated by ID, and explicit per-run choices override defaults without mutating saved preferences.
- Editing, pausing, disabling or forgetting a preference immediately invalidates any pending file approval that relied on it until the user explicitly replans.

### What survives closing the window

| Data | Retention |
| --- | --- |
| Confirmed folder-linked workspace & confirmed preferences | Stored locally in SQLite. Restarting does not reopen folders or auto-approve pending moves. |
| Temporary workspaces, projects, project chats, drafts and pasted tables | Cleared on close, including links between projects and reports |
| Standalone sample studies and standalone model chats | Explicitly saved records can be reopened. Old messages are never resent automatically. |
| Model configuration and credentials | Optional macOS Keychain storage after a successful test. Test again to reconnect after restarting. |

Expand **Projects** to find chats by project. **Recent** starts expanded and shows the five latest chats. Right-click a chat to rename it or use the search icon in the top bar to find older chats and reports.

### Optional local model

In **Settings → Models**, enter a trusted loopback server such as `http://localhost:11434` and an installed model ID. Select **Test and use model**. Only HTTP loopback addresses are supported. Supply a key only if your server requires one. Check that the server does not forward messages. Ordinary chat has no file tools. Disconnecting clears model context. [Setup and troubleshooting](dev/README.md)

New file organization tasks are paused. Existing tasks remain available for review and eligible undo operations in **Search records → File tasks**. [Approval and recovery](harness/plan/release_1.0.0/m4-filing.md)

## Roadmap

The following items are planned. See the [1.0.0 plan](harness/plan/release_1.0.0/README.md) for release scope and outstanding acceptance work.

| Planned release | Goal |
| --- | --- |
| [Research MVP · internal stage 1.0.1](harness/plan/release_1.0.1/README.md) | Compare authorized local material and public sources, review evidence and revisit reports |
| [1.1.0 · Personal memory](harness/plan/release_1.1.0/README.md) | Save a filing preference for a folder, inspect it, edit it or forget it |
| [1.2.0 · Skills and MCP](harness/plan/release_1.2.0/README.md) | Discover, use or skip duplicate checks and invoice matching with authorized read-only tools |
| [1.3.0 · macOS integration](harness/plan/release_1.3.0/README.md) | Open ALDER from the macOS menu bar or a shortcut and return to pending reviews from notifications |
| [1.4.0 · Proactive suggestions](harness/plan/release_1.4.0/README.md) | Opt in to folder events or scheduled reminders, group duplicates and pause suggestions |
| [1.5.0 · Work context](harness/plan/release_1.5.0/README.md) | Find earlier work, inspect its sources, choose what to resume and save repeatable steps |

## Development

The [desktop app](apps/web/) and [Python Sidecar](apps/sidecar/) live under `apps/`. The [Python core](src/alder/) is installed as `alder` by `uv sync --locked`. [Synthetic examples and sandbox evaluations](evals/) live outside the core package.

[Follow the release-by-release study plan](harness/plan/README.md). The [first exercise](harness/plan/release_1.0.0/learning.md) uses temporary folders to check file access boundaries without a model account.

[Run the desktop app locally](dev/README.md) · [Release plans](harness/plan/README.md) · [Architecture and source map](harness/architecture/README.md) · [Contributor guide](AGENTS.md)

Design notes and release plans are maintained in Chinese.

# ALDER

English · [简体中文](README_zh.md)

**ALDER is a local-first AI assistant for Mac built around personal workspaces.** Chat directly or create a project for ongoing work. A workspace holds shared background and preferences. Each project has its own conversations.

[Build from source](#build-the-macos-desktop-app) · [Development progress](#development-progress) · [Architecture](harness/architecture/README.md)

## Build the macOS desktop app

This guide targets the `release/1.1.0` development branch. Build on the Mac you intend to use. The build was checked on Apple Silicon. This release does not include a Developer ID signed and notarized installer.

### 1. Prepare your Mac

- Check for Xcode Command Line Tools with `xcode-select -p`. If missing, run `xcode-select --install` and finish the installation.
- Install stable Rust with Cargo, Node.js 22.13 or newer with npm, and uv. The repository defaults to Python 3.12. Run `uv python install 3.12` if needed.
- The first build downloads dependencies. The repository supplies the Tauri CLI and PyInstaller.

### 2. Clone and build

Copy the HTTPS clone URL from **Code** on the repository page. Replace `REPOSITORY_URL` below with that URL and run the commands in Terminal. If you already have the desired revision checked out, start at `uv sync` in the repository root.

```sh
git clone --branch release/1.1.0 --depth 1 "REPOSITORY_URL" alder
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

**Updating the desktop app**. Keep the application identifier `app.alder.desktop`. Replace only the app bundle. ALDER stores data in `~/Library/Application Support/app.alder.desktop/` and backs up older SQLite schemas before migration. Early preview builds used a different identifier. Their folders and Keychain entries stay separate.

## Development Progress

Choose **New chat** or **Workspaces** from the top of the sidebar. Expand Projects and Recent independently. The layers icon marks the workspace page and setup wizard.

Both themes follow a clean monochrome white/grey/black base accented sparingly with ALDER misty lavender in the logo, focus rings, active tabs, and the single-layer composer top shimmer. All dropdowns use a consistent custom listbox. In a new chat, choose a workspace above the text field; switch models, adjust thinking effort inline, configure output limits, and manage permissions below it.

Chat replies stream end-to-end with a collapsible **Thinking Timeline** (streaming reasoning while thinking and softly collapsing once the answer arrives; stopping mid-stream preserves generated text). Interactive chats avoid injecting an assistant-persona system prompt so native model tone comes through. Replies support Markdown emphasis next to Chinese punctuation, horizontally scrollable wide tables, and raw Markdown copy.

Connect multiple providers in **Settings → Models** and configure the per-reply max output token limit (`256–16,384`, default `8,192`; also adjustable inside the chat model options). When a reply hits the output limit, a clear notice card explains thinking-token usage and offers one-click continuation with the original question or a shortcut to raise the limit.

Settings and the chat picker show the same provider icons, bundled locally from [Lobe Icons](https://github.com/lobehub/lobe-icons). OpenAI-compatible local servers use a generic server icon, even when the model name resembles an OpenAI model.

### Start with your own work

Choose **New chat** for a standalone conversation. To start a project, select **Workspace** in the composer and choose or create a workspace. Enter a name and confirm to create the project. Send a message when ready to start a chat. You can start talking to a connected model without opening an editor or selecting a preset.

| Task | What you can do today |
| --- | --- |
| Understand a repository | Open the folder, start a project and review the cited code. Continue editing code in your IDE. |
| Write copy | Start from scratch, refine your audience and voice together, then revise the whole background or a selected passage. |
| Follow up on office work | Group related conversations in a project. Share excerpts and ask for action items and unresolved questions. |

**1.1.0 M3 is ready for local review.** Projects inherit read-only search at folder registration. Consent survives restarts. Registering a folder alone shares no files. Preset skills and new studies remain paused. Saved reports are still accessible. See the [acceptance checklist](harness/plan/release_1.1.0/acceptance.md).

### Workspaces, projects and conversations

Choose **Workspaces → New workspace** and pick a starting point.

- **Start from scratch**. Choose a template or a custom direction and name the workspace. Optionally describe your work and goal, refine your background and preferences with ALDER, then confirm the preview.
- **Open an existing folder**. Select a code repository, document folder or mixed directory to register it immediately under its folder name. No Git setup or co-design is required. Use **New project** to ask about your files. Review read-only access and recent projects here. Optional notes are under **Workspace settings**.

Both workspace origins use **New project** and group related chats under **Projects**. Neither action changes files or runs commands. Workspaces, projects, and chats can all be deleted from context menus or detail pages with confirmation dialogs—clearing only ALDER's internal records without touching folders or files on disk. Expand **Projects** in the sidebar to revisit existing projects. Suggested questions fill an editable draft. You can rename a project in project settings and use **References** in the project conversation to review notes before sharing them.

After the first successful reply in a saved chat, ALDER can ask the connection’s default model for a chat title using up to 400 characters of the first question. This extra request may incur charges. Temporary chats, restricted messages, tables and suspected credentials skip it. Your project name and manual chat titles stay unchanged.

When you choose a folder, ALDER looks only for these three files at its root. Missing files are fine.

```text
MyWorkspace/
├── README.md
├── AGENTS.md
└── BACKGROUND.md
```

Use `README.md` for an overview, `AGENTS.md` for working preferences and `BACKGROUND.md` for context and goals. ALDER does not read or migrate older nested background files. Registration neither imports excerpts into your profile nor sends them to a model.

Open **Background & preferences** for defaults inherited by new projects, or **Project background** for one project. Edit manually or connect a model to refine the full text or a selection. Markdown previews are generated from internal settings. **Applying changes leaves files in the original folder untouched.**

### Use project material in a conversation

**Automatic search for a registered folder** — Local models can search after registration. Confirm once per cloud provider before sharing automatically. For older workspaces, approve access once without picking the folder again. Suggested questions and **Edit and retry** on a regular project question use the current permission. For a restored draft, choose **Include workspace search**. Ask a project question such as “Where does this app load its settings?” Expand **Workspace excerpts** below the reply to check the paths and lines.

All projects in this workspace can use the grant on this connection. Each turn can send project notes, relative filenames and excerpts to the selected model, including material from `README.md`, `AGENTS.md` and `BACKGROUND.md`. Search adds up to three model calls and may incur charges. The host verifies the directory identity on reconnect. Choose **Revoke access** in chat permissions or the workspace overview to stop search for all projects and providers. Already sent material cannot be recalled.

**Manual references** are optional. Click the paperclip to choose them. A manual selection takes priority for that turn.

1. After creating your project, open **References**. Check the destination, select notes and exclude any unwanted recent turns. Opening history makes no model request. After reconnecting to the same endpoint and model, the next message can include up to six eligible exchanges within the local budget.
2. For an authorized folder, choose **Browse files**. Search filenames or text locally in UTF-8 documents, Markdown and source files for five minutes. Optionally send the question to the connection’s default model to choose one search.
3. Review up to four excerpts, choose **Done**, then send. The reply lists submitted paths and line ranges. These references apply only to that turn. Alternatively, draft background from the excerpts, compare, edit and confirm the replacement for the project or workspace. The original files stay untouched.

Table-like input needs fresh approval after editing or changing destinations. From a regular chat, copy selected saved exchanges into a project draft for review. A truncated reply offers an editable continuation. Replies keep timing, copy and file citations visible without displaying endpoint or usage estimates. For project overviews, ALDER can check additional documentation and entry points within the same read budget.

### Personal memory and preferences (1.1.0)

In a blank or folder-linked workspace, create a project and send “My goal is to publish weekly. I prefer summaries.” After the reply, ALDER can suggest one change at a time. Review the current value, then choose **Remember**, **Edit** or **Ignore**. Local rules check only the new message and make no extra model request. Ignored suggestions stay quiet in this project for the current window until memory is paused.

To try model assistance, connect a model in **Settings → Models**. Open the lock menu in the project composer and expand **Memory suggestions · Local rules**. Enable extraction for this project to send the latest eligible message separately after a reply. A second checkbox permits comparison with the current goal, background and response style. Disconnecting or pausing memory clears these permissions.

Automatic extraction handles a single line of up to 500 characters. Review additions in full. For conflicts, choose **Keep current**, **Edit** or **Confirm replacement**. Model suggestions never save themselves. [Memory service and limits](harness/architecture/memory-service.md)

The bookmark beside your message opens manual review. **Use in draft only** inserts text without saving or sending. **Add a memory** on the project overview works offline too.

Each confirmation replaces one field. A workspace style change affects future projects only. Project goals, background and style stay in that project. Use the editor to change or clear them. Choose the fields for each message under **References**. Bookmark extraction sends only the selected excerpt when requested. No API key is needed offline.

Blank projects also have persistent identities and memory. Folder rules still require a matching folder. Old rules without a verifiable owner are paused and marked **Unlinked**. Recreate them on the correct project report and forget the isolated copy.

Open **Settings → Preferences** to review, pause or forget saved report preferences and filing rules. A saved preference grants no permission to read files, change them or access the network.

### What survives closing the window

| Data | Retention |
| --- | --- |
| Folder-linked workspaces, search approvals, project settings and confirmed preferences | Stored locally in SQLite. Restarting does not reopen folders or auto-approve pending moves. |
| Workspaces without folders, projects and linked reports | Saved locally. Opening a saved report never reruns a task. |
| Regular, demo and project conversations, message drafts | Saved by default. The lock menu switches future turns to temporary mode. Restoring history never resends messages. |
| Existing reports and tasks | Saved records retain their original scope. Opening them never creates a new task. |
| Current conversation or project, model and thinking level | Resume a saved page. Reconnect to check model availability. Fast mode stays off. |
| Model settings and credentials | When saving is enabled, SQLite holds the provider, endpoint, default model, thinking level and key status. The API key stays in macOS Keychain. Test again to reconnect. |

Click a project name to show or hide its chats. Hover over the name and click the compose icon to start a chat in that project. Right-click or press Shift + F10 to start a new chat in the same project, open settings, rename or delete. Deleting a project requires confirmation and keeps the chats, reports and workspace files. **Recent** starts expanded and shows the five latest chats. Right-click a chat to rename it or use the search icon in the top bar to find older chats and reports.

### Reply times, copying and permissions

Each new chat reply shows its duration and completion time. The copy button copies the original reply, including Markdown. **Recent** shows the age of the last reply. Older turns without timing data leave these fields blank.

Use the lock in the composer to review what the model receives. Saving applies to new turns across chats. Memory extraction and comparison permissions are separate. [Storage and upgrades](harness/architecture/desktop-storage.md)

### Switch models in a chat

1. In the desktop app, open **Settings → Models** and choose **Gemini, OpenAI, DeepSeek or Claude**. Enter the provider’s API key, check the default model and review cloud access. **Test and use model** sends a fixed greeting, then requests the model list on success. Model calls may incur charges.
2. Choose **Add provider** to connect another service. You can save one configuration per provider. The newest connection is the default for a new chat with no selection. Each time you open the picker or expand a provider, ALDER requests that provider’s latest list. Browsing leaves the selection unchanged. Choosing a model affects the next message in this chat only.
3. Use the sliders button next to the dropdown to adjust thinking or fast mode where available. Fast mode requires separate cost confirmation. Changing models resets thinking and fast mode. Expand the reply details to check the reported model, service tier and number of prior turns sent.

All four integrations have passed [simulated checks](harness/workflows/verification.md). The list expires after 15 minutes. A listing does not guarantee access or quota. The 15-minute limit protects against stale selections. Reopening always queries the provider. After restarting, reconnect each saved provider before use.

Opening Settings reads only local metadata. If you saved a connection in an earlier build, choose **Import previous settings** once. macOS may ask for Keychain access. Import does not contact the provider. Memory extraction and comparisons with existing project fields each need separate permission. Disconnecting a provider clears its temporary context. Other providers remain connected. It does not delete data held by the provider.

**Local models**

In **Settings → Models**, enter a trusted loopback server such as `http://localhost:11434` and an installed model ID. Select **Test and use model**. Ollama, vLLM and OpenAI compatible servers use HTTP loopback addresses and can list models via the compatible models endpoint. Supply a key only if your server requires one. Check that the server does not forward messages. Ordinary chat has no file tools. Disconnecting clears model context. [Setup and troubleshooting](dev/README.md)

New file organization tasks are paused. Existing tasks remain available for review and eligible undo operations in **Search records → File tasks**. [Approval and recovery](harness/plan/release_1.0.0/m4-filing.md)

## Roadmap

The [four-stage plan](harness/plan/release_1.1.0/roadmap.md) has reached M3 local review with a simulated model. Native windows, system folder selection, Keychain and real providers still need manual verification. Context is rebuilt locally. Cloud continuation and caching remain experimental candidates.

## Development

The [desktop app](apps/web/) and [Python Sidecar](apps/sidecar/) live under `apps/`. The [Python core](src/alder/) is installed as `alder` by `uv sync --locked`. [Synthetic examples and sandbox evaluations](evals/) live outside the core package.

[Follow the release-by-release study plan](harness/plan/README.md). The [first exercise](harness/plan/release_1.0.0/learning.md) uses temporary folders to check file access boundaries without a model account.

[Run the desktop app locally](dev/README.md) · [Release plans](harness/plan/README.md) · [Architecture and source map](harness/architecture/README.md) · [Contributor guide](AGENTS.md)

Design notes and release plans are maintained in Chinese.

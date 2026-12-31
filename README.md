<h1 align="center">
  <img src="apps/web/public/alder.svg" width="88" height="88" alt="ALDER icon" />
  <br />
  ALDER
</h1>

<p align="center"><strong>An Agent Harness Built Around User Attention</strong></p>

<p align="center"><strong>English</strong> · <a href="README_zh.md">简体中文</a></p>

**Agents can handle more tasks in parallel. Your attention is still finite.** Each new session gives you more context to keep track of. Sometimes, just figuring out whether a message needs your attention means switching windows, rereading a conversation, and losing your train of thought.

ALDER looks for tasks in the Feishu direct and group chats you follow, skipping small talk, routine updates, and work assigned to others. You can turn on **Auto-create workflows** for each chat separately. With this setting on, only requests clearly assigned to you and matched to a specific project trigger a workflow that prepares a draft in the background.

**You decide when to take over.** ALDER puts the task goal, the draft, and key quotes from the conversation into a short brief. You can use it to continue in the project chat or copy it into Codex or another agent without piecing the context back together.

ALDER runs on macOS and takes a local-first approach.

[Walkthrough](#from-a-feishu-message-to-a-project-chat) · [Current capabilities](#current-capabilities) · [What’s next](#whats-next) · [Data and permissions](#data-and-permissions) · [Build on macOS](#build-the-macos-desktop-app)

## From a Feishu message to a project chat

> Maya, please investigate the Cedar checkout timeouts and draft a checklist.

Maya is in a meeting when this message arrives. By the time she gets back, she can start with a checklist and decide which two checks to run first.

*These screenshots show the English interface of the development build with simulated accounts, messages and model responses.*

### 1. Sign in with your personal Feishu account

Create a project called Cedar in **All projects**. In **Settings → Models**, set your conversation default. Under **Background workflow**, choose a model, authorize up to 12 projects and select **Save and enable**. You can [use different models for each mode](harness/plan/model-defaults.md).

Open **Settings → Connections → Sign in with Feishu** and confirm access in your browser. Your organization may require approval on first sign-in. Message reception stays off until you enable it.

![ALDER Connections settings with a disconnected Feishu account and the Sign in with Feishu button](harness/plan/guides/screenshots/en-connect.png)

### 2. Choose which people and groups to follow

Under **Direct**, search for a colleague you’ve messaged. Under **Group**, search for a group you’ve joined. Check the name and project scope, then choose **Follow**. Reading group messages requires additional permission.

Each chat defaults to **Authorized projects**. Select one project explicitly to fix the destination or several to narrow the model’s choices. Here the Cedar engineering group uses the default **@ me or name** rule. Maya can configure Noah’s direct chat separately.

<img src="harness/plan/guides/screenshots/en-follow.png" width="600" alt="Maya follows Cedar Engineering and Noah, then searches for Ava and reviews the project scope" />

Check your name, model and scope, then select **Enable reception and analysis**. To try this on your own, [follow yourself and include your own messages](harness/plan/guides/personal.md#用自己发的消息验证工作流).

### 3. See why a message triggered a workflow

Open **Resident → Messages** and select the Cedar engineering group. **Auto-create workflows** is off by default for each chat. Maya enables it for this group alone. It applies only to newly received messages. You can also leave it off, review the analysis and select **Create workflow** on individual messages.

![The release note is filtered locally while a request addressed to Maya triggers a Cedar workflow with a supporting quote](harness/plan/guides/screenshots/en-messages.png)

- **The release note** has no mention or name match. ALDER filters it locally without calling a model.
- **The investigation request** names Maya, the project and the deliverable. The model explains its assessment and quotes the message. ALDER checks the evidence and creates a Cedar workflow.

If the project is unclear, automatic creation stops. You can choose an authorized destination for that chat and confirm just that message.

### 4. Review the draft and the missing evidence

Select **View workflow** below the message, or open Cedar in **Resident** and expand the task. The draft suggests comparing timeout rates across releases, tracing a slow request and checking retries. It also identifies what’s missing — a failed request ID and a timestamp.

![Expanded Cedar workflow showing the investigation checklist, missing evidence, sources and chat options](harness/plan/guides/screenshots/en-workflow.png)

**Completed** means the checklist is ready. The cause of the timeouts still needs verification. Open **Sources and run details** to check the evidence before deciding where to continue.

### 5. Continue in Default mode or take the context to another agent

**Continue in ALDER.** With local saving enabled, choose **New chat** or **Add to existing chat** in the same project. Maya picks her earlier Cedar discussion about checkout metrics and asks which two checks to run first.

![An existing Cedar chat in Default mode with the workflow context attached above Maya’s next question](harness/plan/guides/screenshots/en-chat.png)

Expand the card above the composer to review the draft and sources, or remove it. ALDER includes that reference only when you send your next message to the model shown on the card. The original workflow stays in the project.

**Continue in Codex or another agent.** Select **Copy context** on the workflow row. Paste the goal, draft and source quotes into the destination chat. Check the content and recipient, then add your own request before sending.

![The Copied indicator on the Cedar workflow row](harness/plan/guides/screenshots/en-copy.png)

> Find the checkout timeout settings and retry logic in this repository. List the file paths and verification steps first. Leave the code unchanged for now.

ALDER only writes to your local clipboard. You control what you share and what actions you authorize. [How workflow context is shared](harness/architecture/workflow-session.md)

## Current capabilities

**The 1.0.2 development build can use the discussion that led to a request.** With auto-creation on in a direct chat, “Please investigate the Cedar checkout timeout” can start a draft immediately, even before you reply. If a colleague describes the Cedar issue first and asks “Could you look into it?” several messages later, the first draft can include relevant observations and questions from that exchange.

ALDER fits recent excerpts from the same direct chat into the available token budget. The model can select any number of relevant excerpts, including none. ALDER verifies the sources and project, then passes the selected excerpts to the draft in chronological order.

In Messages, **Background** marks earlier messages used for the draft. **Linked** marks later contributions. Select **View workflow** to return to the task. Enable your own messages to include your replies. Ambiguous matches need review. Manual creation uses only the selected message.

For a followed group, **Follow replies in the same thread** is off by default. Turn it on to let ALDER send redacted replies from other participants to the background model while a workflow is active, even if they don't mention you again. Replies admitted only by this setting can add context to that workflow. Creating, rescheduling or cancelling work still requires the usual checks.

**Expand a workflow to see its discussion summary.** Suppose you suspect slow queries. A teammate reports that query times stayed flat while retries doubled. The team decides to investigate retries first. ALDER can revise the hypothesis, keep earlier constraints and distinguish decisions from open disagreements. Select a timestamp to see the source while it is still in the inbox.

With auto-creation enabled, the background model extracts key points in the same call that classifies the message. ALDER checks each short quote against its source. If the model omits the initial summary, the draft can still proceed. That workflow will not refresh its draft automatically.

**Drafts follow the discussion.** When an automatic workflow has a summary, new evidence, constraints, decisions and corrections can trigger a revision. ALDER batches changes until 30 seconds of quiet or two minutes of continuous discussion. A hypothesis or repeated information alone does not trigger a rewrite. Expand the workflow to review what changed and check the sources.

**New copies and chat references include the latest discussion.** If an update is pending or fails, ALDER labels the last successful draft as out of date. If the context changes after preview, review it again before sending. Sent messages and text already pasted into other agents stay unchanged.

### Context lifecycle

This example uses the **default time windows**. You can change all three in **Settings → Connections → Feishu account**. ALDER looks back 30 minutes for context. Each relevant update restarts the 30-minute follow-up window. Follow-up ends no later than two hours after workflow creation.

```mermaid
flowchart TD
    A["09:40 · A colleague reports checkout timeouts"] --> B["10:00 · They ask you to investigate<br/>ALDER starts the draft immediately"]
    B --> C["10:20 · New evidence updates the summary<br/>Follow-up extends from 10:30 to 10:50"]
    C --> D["10:45 · The team confirms a decision<br/>Follow-up extends to 11:15"]
    D --> H["10:45:30 · Start revising if the discussion is quiet and budget allows"]
    D --> E{"More relevant updates before 11:15?"}
    E -->|No| F["11:15 · Stop following"]
    E -->|Yes| G["Restart the 30-minute timer for each update<br/>Stop by 12:00"]
```

Each inbox message expires on its own timer. Follow-up extensions keep the workflow open without extending the life of the original messages. The draft and summary remain available after follow-up ends.

### Working in ALDER

Use the sidebar to switch between Default and Resident. Both share one appearance setting with light, dark and system options. Changing views leaves authorized background work running.

| Mode | What you can do |
| --- | --- |
| **Default** | Start an independent chat, discuss a project or dispatch tasks from a project chat |
| **Resident** | Review followed messages and trigger decisions, filter recent workflows across projects by status or browse one project's older workflows |

In a project chat, click the paperclip to choose references or select **Reference workflow**. Click the model name and open **Model options** to set the output limit and, when supported, thinking effort and fast mode.

In Feishu settings, click the arrow beside **Followed chats** to collapse the list. The count and receiving status stay visible, and reception continues.

Each chat opens with the context panel closed. Open it from the top right to reference a completed workflow from the same project. In the workflow list, click a title or its arrow to expand details beneath the row. Click again to collapse them. Dates use local time and show only the year, month and day. Older records fall back to the source message date when available.

You can reference or copy a saved Feishu draft after stopping reception or restarting ALDER. ALDER checks the project and its authorization locally. A cancelled workflow or revoked project cannot be used. If a reference fails, the chat shows the reason and lets you check again.

Feishu small talk and notices can be filtered by category alone. Automatic workflow actions require a verified quote, an assignee and a matching project. If validation fails, the message shows the specific problem, such as a quote that does not match the original.

Project chats and follow-ups that reference a workflow show the answer as the model streams it. Tool arguments stay out of the reply. If access changes during a follow-up, ALDER stops displaying new chunks and discards the unfinished reply. Text already seen cannot be recalled. Providers that return a single response display it at completion.

When a project query fails, the chat suggests what to try next based on whether the model request, tool call, lookup or summary failed. The [local error log](harness/contracts/tool-calling.md#会话错误日志) excludes chat and file contents.

In **Settings → Models → Background workflow**, set Feishu polling to 5, 10, 20 (default), 30 or 60 seconds. Daily limits default to 20 calls and 50,000 reserved tokens. Both daily limits are optional.

In **Conversation default** and **Background workflow**, select **Unlimited** next to **Output limit per call** to let the provider set the limit. Each mode saves its own choice. Background calls then [reserve 4,096 output tokens](harness/plan/model-defaults.md) for budgeting. Actual usage and charges may be higher.

With a saved provider, ALDER verifies the previous project scope and account on launch, restores enabled background processing and Feishu reception, and [catches up on missed messages](harness/plan/guides/personal.md). Manually stopped features stay off. New Feishu workflows show the chat and time. Select **Source** to locate the original message while receiving.

[Switching views](harness/plan/guides/navigation.md) keeps authorized background work running. To stop receiving Feishu messages, open **Settings → Connections → Stop receiving and edit**.

Choose separate models for chats and resident workflows. Once you confirm a plan in a project chat, ALDER schedules up to six goals, respects dependencies and runs up to two tasks at a time. You can cancel each task independently.

[Feishu message analysis](harness/plan/guides/feishu.md) identifies the task and who owns it without requiring specific wording. For Chinese messages, assessments and drafts stay in Chinese even when the interface is in English. A manual check confirmed direct message access. Live group permissions, continuous reception and model accuracy still need verification.

<details>
<summary>Projects, storage and architecture</summary>

- Projects need only a name. Multiple projects can link to the same folder while keeping separate chats, drafts and search permissions. Expand a project to see chats by recent activity. Use `/progress` in a project chat to check local activity.
- With local saving and a tool-capable model, review and confirm task plans in a project chat. Unfinished tasks pause on restart. Deleting a chat preserves its workflow. Individual workflows cannot be deleted yet.
- Upgrades back up the database first. Existing main conversations with messages appear as ordinary chats. The retired Artifacts library’s documents, versions and save receipts remain in the local database. [Migration and recovery](harness/architecture/desktop-storage.md)
- The desktop app uses Tauri, a Python sidecar and SQLite. It supports local models, Gemini, OpenAI, DeepSeek and Claude. [Existing capabilities and verification](harness/workflows/baseline/README.md)

</details>

## What’s next

- **Resume interrupted follow-ups.** Saved drafts and summaries survive a restart. ALDER does not yet replay unfinished revisions. [See the roadmap](harness/plan/release_1.0.2/README.md)
- **Make gaps visible.** Show which messages ALDER might have missed while offline and prevent duplicate workflows when reception resumes.
- **Reduce interruptions.** Measure false triggers, missed tasks, chat switches and model cost per task. Give the active conversation priority.
- **Hand off directly to other agents.** Starting with Codex, let you review the summary and confirm the destination thread before sending. Starting a task will require separate approval. Today you can copy the context manually.

## Data and permissions

- **Reception** covers up to 12 followed direct chats and groups combined. Restarting preserves your choice about including your own messages. Stopping reception clears the checkpoint. Catch-up uses the normal routing rules and model budget.
- **The local inbox** holds up to 100 messages in memory for 30 minutes each by default. Stopping reception clears the inbox. Workflows are saved separately on this device. Summaries retain short redacted quotes, source identifiers and timestamps. Once the original expires, its entry reads “Not in inbox.”
- **Model calls** can include redacted text, your name, the message time and, when needed, candidate project names. With auto-creation on, direct and group chats can also include redacted excerpts and existing workflow summaries from that same chat. Automatic revisions send the previous draft and the latest summary to the background model. Each batch counts toward its budget. Analysis can still send individual messages to the selected background model when auto-creation is off. The Smart group rule sends all eligible group texts to the model after redaction.
- **Feishu workflows** prepare drafts within the authorized scope. ALDER stores model settings and credentials separately. They cannot send replies, change your calendar or write project files. [Account access and data handling](harness/plan/guides/personal.md)

## Build the macOS desktop app

Install Xcode Command Line Tools, stable Rust and Cargo, Node.js 22.13+, npm, uv and Python 3.12. Run these commands at the repository root to open the development window.

```sh
uv sync --locked --group desktop
npm --prefix apps/web ci
./dev/start.sh
```

Stop the development server before packaging the app. The sidecar check should report `status=ok` and the SQLite backend.

```sh
npm --prefix apps/web run tauri -- build --bundles app
APP="apps/web/src-tauri/target/release/bundle/macos/ALDER.app"
"$APP/Contents/MacOS/alder" --check-sidecar
open "$APP"
```

These steps produce a local build. No signed and notarized installer is provided. Keep the application identifier and data directory when upgrading. The interface supports English and Simplified Chinese. For local inference, configure a trusted loopback endpoint and an installed model. Keep credentials out of the repository.

[Development and troubleshooting](dev/README.md) · [Architecture](harness/architecture/README.md) · [Verification](harness/workflows/verification.md) · [Contributor guide](AGENTS.md)

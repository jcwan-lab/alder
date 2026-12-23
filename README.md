# ALDER

English · [简体中文](README_zh.md)

**ALDER is a local-first personal desktop assistant in development.** The design starts with a conversation. You can ask a question without picking a skill or a folder. The first guided workflow helps you organize files on your computer.

## Development Progress

**ALDER now runs as a macOS desktop app.** The Tauri window starts the bundled Python sidecar and checks the connection over private pipes. English is the default. Choose 简体中文 in the language menu to save that preference on this device. The installed app needs no separate server, database setup or Python installation.

The [M1 executor](harness/plan/release_1.0.0/m1.md) has passed isolated tests for approved moves, renames and undo. [M2](harness/plan/release_1.0.0/m2.md) adds three read-only Python tools for listing files, finding exact duplicates and sampling redacted text. They have been tested on synthetic files. Only the connection check is wired to the desktop so far. Chat, file organization and model integrations are in development. [Build and run](dev/README.md) · [Desktop architecture](harness/architecture/README.md)

| Planned release | What you will be able to do |
| --- | --- |
| [1.0.0 · Chat and file organization](harness/plan/release_1.0.0/README.md) | Discuss options, choose a folder when needed, stop at a list or review, approve and undo changes |
| [1.1.0 · Personal memory](harness/plan/release_1.1.0/README.md) | Save a filing preference for a folder, inspect it, edit it or forget it |
| [1.2.0 · Skills and MCP](harness/plan/release_1.2.0/README.md) | Discover, use or skip duplicate checks and invoice matching with authorized read-only tools |
| [1.3.0 · macOS integration](harness/plan/release_1.3.0/README.md) | Open ALDER from the macOS menu bar or a shortcut and return to pending reviews from notifications |
| [1.4.0 · Proactive suggestions](harness/plan/release_1.4.0/README.md) | Opt in to folder events or scheduled reminders, group duplicates and pause suggestions |
| [1.5.0 · Work context](harness/plan/release_1.5.0/README.md) | Find earlier work, inspect its sources, choose what to resume and save repeatable steps |

The 1.0.0 design uses LangChain for model and tool interfaces and LangGraph for the inspection loop and approval pause. ALDER owns permission checks and file execution. [Runtime design](harness/plan/release_1.0.0/runtime-and-safety.md)

## Starting a conversation

“I keep losing receipts” is enough to start. ALDER will offer an example before asking for files. When a choice affects the outcome, you can compare options and keep talking. File changes require separate approval. [Walk through the design](harness/architecture/guided-conversation.md)

> Organize my downloaded invoices by month. Leave duplicates and unreadable files where they are.

In the 1.0.0 design, you choose a folder. ALDER inspects its structure, checks for duplicates and reads short excerpts as needed. You review the original path, destination and reason for each proposal. Edit a name, deselect a file or reject the entire plan. The executor checks approved operations and records how to undo them. If a file changes outside ALDER, rollback stops and reports the conflict.

## What you control

- **Files.** The model gets read-only tools scoped to authorized folders. A preference, skill or reminder cannot approve file changes.
- **Model access.** You can choose a local endpoint. With a cloud model, the task and necessary file details go to the configured provider. The design calls for local redaction, excerpt limits and a reviewable record of what was sent.
- **Background activity.** You choose which sources to enable. Revoking access should stop further reads and use of that source.

## Development

[Follow the release-by-release study plan](harness/plan/README.md). The [first exercise](harness/plan/release_1.0.0/learning.md) uses temporary folders to check file access boundaries without a model account.

[Run the desktop app locally](dev/README.md) · [Release plans](harness/plan/README.md) · [Architecture and source map](harness/architecture/README.md) · [Contributor guide](AGENTS.md)

Design notes and release plans are maintained in Chinese.

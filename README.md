<h1 align="center">ALDER</h1>

<p align="center">
  <strong>A</strong>gentic <strong>L</strong>ocal <strong>D</strong>ocument <strong>E</strong>xecution &amp; <strong>R</strong>ollback
</p>

<p align="center">
  English | <a href="README_zh.md">简体中文</a>
</p>

---

**ALDER** is a local-first vertical Agent workbench for safely organizing chaotic local files—downloads, invoices, receipts, contracts, PDFs, and screenshots. Instead of letting an LLM mutate your disk directly, ALDER separates **read-only agentic inspection & planning** from **deterministic, human-approved transactional execution with one-click rollback**.

| Letter | Meaning | Core Capability |
| --- | --- | --- |
| **A** | **Agentic · Autonomous Loop** | Controlled Plan / Inspect / Verify loop with bounded steps, loop detection, error recovery, and full trace replay |
| **L** | **Local · Local-First & Sandboxed** | Files stay on your machine; local PII redaction before cloud API calls, or switch to local Ollama/vLLM for zero-egress |
| **D** | **Document · Progressive Inspection** | Context-engineered inspection of PDFs, invoices, contracts, and mixed files without blowing up token budgets |
| **E** | **Execution · Transactional HITL** | Read/write isolation: Agent proposes a structured `ChangePlan`, pauses at a checkpoint for Diff review, then commits atomically |
| **R** | **Rollback · Recovery & Eval** | Write-Ahead Undo Log (`UndoLog`) for one-click rollback, plus a deterministic sandbox Eval harness for regression testing |

> **Current Stage**　Background & Architecture Bootstrapping · [Release 1.0.0 Plan](harness/plan/release_1.0.0/README.md) · [Agent Guide](AGENTS.md)
>
> **Notice**　ALDER is currently in the initial design and documentation phase (`v1.0.0` planning). Core runtime and UI code have not been implemented yet.

---

## Development Progress

| Milestone | Scope | Status |
| --- | --- | --- |
| **Phase 0 · Foundation** | Project background, domain model, `AGENTS.md`, `harness/` governance, ADR-0001, and automated doc-link tests | In Progress |
| **Release 1.0.0 · MVP** | Local-first FastAPI + SQLite/PostgreSQL + React workbench, read-only inspection runtime with local PII redaction, HITL Diff approval, atomic commit & rollback, baseline sandbox Eval | Planned |
| **Release 1.1.0 · Deep Agent Engineering** | Multi-MCP Client orchestration, long-term user rule memory, context-compaction ablations, indirect prompt-injection Eval suite | Planned |

---

## Why ALDER?

Everyday local folders (`Downloads/`, invoices, scanned contracts, technical PDFs) suffer from ambiguous filenames, mixed formats, duplicates, and silent accumulation.

- **Why fixed scripts fall short**: Rule-based scripts can only sort by file extension or modified date; they cannot tell an invoice from a lease contract, cross-check existing folder conventions, or resolve naming conflicts based on content.
- **Why bare LLM wrappers are unsafe**: Feeding raw folders or untrusted PDFs to an agent with direct filesystem write tools invites context explosion, silent mis-moves, and indirect prompt injection.
- **ALDER's architecture**: Keep the Agent strictly read-only, compress document evidence into structured `FileCard`s, suspend execution at a persistent Human-in-the-Loop checkpoint with a tree Diff preview, and execute approved operations through a deterministic transactional engine backed by an `UndoLog`.

For detailed background, architecture boundaries, and MVP acceptance criteria, see [harness/plan/release_1.0.0/background.md](harness/plan/release_1.0.0/background.md) and [README_zh.md](README_zh.md).

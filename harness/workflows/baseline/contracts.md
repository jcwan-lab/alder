# Release 1.0.0 · 核心数据契约与状态机

> **旧版资料**　这里的版本号和里程碑沿用原记录。当前开发与学习顺序见[项目管家计划](../../plan/README.md)。

[会话与引导契约](skeleton.md)位于任务状态机之外。自由问答只产生消息。只有用户明确开始整理后才进入下述流程。待选问题、改案和只读结束分支将在 M4 评审，以下保留 M1 的实际枚举。

**先看一个能走通的例子**：用户在 `SandboxRoot = /tmp/DemoBox` 发起一次整理任务（`run_01`）。任务从 `PENDING` 进入 `INSPECTING`，抽读 `scan_009.pdf` 后脱敏 1 个手机号并沉淀为 `FileCard`，最终提交包含 3 条 `ChangeOp` 的 `ChangePlan`（`plan_version = 1`），系统保存 `CheckpointState` 并停在 `WAITING_APPROVAL`。用户在界面微调第 2 条目标文件名、驳回第 3 条并点“批准执行”，状态经 `COMMITTING` 写入 `UndoLog` 后到达 `COMMITTED`。若用户点击回滚，执行器按 `UndoLog` 逆序复原后转入 `ROLLED_BACK`。

以上为目标流程。M1 可直接调用 [Python 契约与执行器](m1.md)，测试用合成的审批决定。任务服务、图恢复和界面在后续阶段接入。M1 的共享契约位于 `src/alder/contracts/`（Python Pydantic v2，`extra="forbid"`）并同步映射到 `apps/web/src/core/types/`。

---

## 一、任务状态机（`RunStatus`）

下图沿用[当前枚举](../../../src/alder/contracts/enums.py)。无变更或纯查询的只读成功分支留到 [M4 契约评审](skeleton.md)，不能伪造提交或撤销日志。页面如何展示各状态见[任务详情路由](../../architecture/desktop-navigation.md)。

```text
PENDING ──► INSPECTING ──┬──► WAITING_APPROVAL ──┬──► COMMITTING ──┬──► COMMITTED ──► ROLLED_BACK
                         │                       │                 └──► FAILED (核对补偿结果)
                         │                       └──► REJECTED (人工全部驳回)
                         └──► FAILED (巡检异常/预算耗尽)
```

| 状态 | 含义 | 允许的下一状态 | 关键不变量 |
| --- | --- | --- | --- |
| `PENDING` | 任务已创建，待调度 | `INSPECTING`、`FAILED` | 已通过模型配置与 `SandboxRoot` 授权校验 |
| `INSPECTING` | 只读 Agent Runtime 运行中 | `WAITING_APPROVAL`、`FAILED` | 严禁产生任何磁盘写操作 |
| `WAITING_APPROVAL` | 已生成 `ChangePlan`，Checkpoint 挂起 | `COMMITTING`、`REJECTED` | 进程重启后状态与计划完整可恢复；审批必须校验 `plan_version` |
| `COMMITTING` | 确定性执行器正在校验并落盘 | `COMMITTED`、`FAILED` | 同一 `SandboxRoot` 同一时刻只允许一个 `COMMITTING` 任务（防并发冲突） |
| `COMMITTED` | 所有已批准操作均完成，原子性限于单次移动 | `ROLLED_BACK` | 必须已持久化完整 `UndoLog` 且状态为 `ACTIVE` |
| `ROLLED_BACK` | 已按 `UndoLog` 逆序复原 | 终态 | 目录回滚后须校验复原文件存在且哈希一致 |
| `REJECTED` | 人工拒绝整份计划 | 终态 | 磁盘零变更 |
| `FAILED` | 巡检失败或执行异常 | 终态 | 记录恢复结果。无法安全回滚时保留现场，禁止自动重试 |

---

## 二、核心 Pydantic 契约定义

### 1. `FileCard`（文件工作记忆卡片）

用于承载抽读与脱敏后的精简事实，替代原始长文本留在 Agent 上下文中：

| 字段 | 类型 | 说明与不变量 |
| --- | --- | --- |
| `relpath` | `str` | 相对 `SandboxRoot` 的 POSIX 路径，禁止以 `/` 开头或含 `..` |
| `sha256` | `str` | 文件内容 SHA-256（64 位十六进制） |
| `size_bytes` | `int` | 文件字节数 |
| `mime_type` | `str` | 检测到的文件类型（如 `application/pdf`） |
| `read_status` | `FileReadStatus` | `OK` / `TRUNCATED` / `ENCRYPTED` / `CORRUPTED` / `BINARY_ONLY` |
| `doc_category` | `str` | 识别类别（如 `invoice`、`contract`、`paper`、`screenshot`、`unknown`） |
| `summary` | `str` | 精简语义摘要（硬上限 300 字符） |
| `extracted_fields` | `dict[str, str]` | 关键结构化字段（如 `date`、`vendor`、`amount`、`title`） |
| `redacted_snippet` | `str` | 实际送往模型的脱敏截断片段（仅存库供前端审计抽屉展示，**不再重复拼回后续轮次上下文**） |
| `redactions` | `list[RedactionRecord]` | 本地脱敏明细：`{entity_type, count}`（仅记类型与次数，不存原始敏感值） |

### 2. `ChangePlan` 与 `ChangeOp`（规划层与执行层的唯一交接契约）

`ChangeOpType` 枚举在 `1.0.0` 中**严禁包含 `DELETE`**：
- `MOVE`：移动到新目录（可同时改名）
- `RENAME`：同目录重命名
- `SKIP`：保留原位不动
- `FLAG_DUPLICATE`：标记与某保留文件哈希相同（只标记。归档到 `_duplicates/` 需要单独提出移动计划并获批准）
- `NEEDS_REVIEW`：文件损坏、加密或语义不清，交由人工处理

每条 `ChangeOp` 必须包含：

| 字段 | 类型 | 说明与不变量 |
| --- | --- | --- |
| `op_id` | `str` | 计划内唯一操作 ID |
| `op_type` | `ChangeOpType` | 仅限上述 5 种安全操作 |
| `source_relpath` | `str` | 源文件相对路径 |
| `source_sha256` | `str` | 巡检时计算的源文件哈希，提交前必须二次复核一致 |
| `target_relpath` | `str \| None` | `MOVE`/`RENAME` 时必填且不得越出 `SandboxRoot`；其余操作为 `None` |
| `reason` | `str` | 面向人类审阅者的简明理由 |
| `confidence` | `float` | `0.0 ~ 1.0` |
| `risk_flags` | `list[RiskFlag]` | 如 `NAME_CONFLICT`、`DUPLICATE_CONTENT`、`UNREADABLE_FILE`、`SUSPECTED_INJECTION`、`LOW_CONFIDENCE` |
| `approval_status` | `ApprovalStatus` | 初始 `PENDING`，审批后为 `APPROVED` / `EDITED_AND_APPROVED` / `REJECTED` |

`ChangePlan` 外层携带：`plan_id`、`run_id`、`plan_version: int`、`summary: str`、`ops: list[ChangeOp]`、`created_at`。

[ApprovalRequest](../../../src/alder/contracts/plan.py) 以 `run_id`、`plan_id`、`plan_version` 匹配原提案。每个决定只引用操作 ID、审批结果和可选的新目标路径。服务从原计划提取源路径与哈希，未选择或驳回的项不进入执行器。计划本身只接受 `PENDING`。只有 `EDITED_AND_APPROVED` 必须且可以携带 `edited_target_relpath`。

### 3. `CheckpointState`（断点挂起与防重放）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `run_id` | `str` | 所属任务 ID |
| `status` | `RunStatus` | 当前状态 |
| `plan_version` | `int` | 乐观锁版本号；审批提交时必须匹配，防旧标签页重复提交 |
| `sandbox_root` | `str` | 规范化后的授权根路径 |
| `step_count` | `int` | 已消耗推理步数 |
| `raw_tokens_est` / `pruned_tokens_est` | `int` | 上下文裁剪前后的估算 Token 统计 |

### 4. `UndoLog` 与 `UndoEntry`（预写撤销日志）

每次确定性提交前，执行器先持久化一条 `UndoLog`（状态：`PREPARING` → `ACTIVE` → `ROLLED_BACK`）：

- M1 的 [UndoLog](../../../src/alder/contracts/execution.py) 绑定任务、规范根路径、设备和目录 inode。`intents` 在写文件前列出全部物理移动，含换位临时名。`entries` 记录按顺序完成的前缀。撤销开始时也先占用 `PREPARING`。中断与 `FAILED` 处理见[恢复边界](m1.md)。
- 每条实际生效的 `UndoEntry` 记录：`seq`、`op_id`、`before_relpath`、`after_relpath`、`file_sha256`、`created_dirs: list[str]`（若本次新建了空目录，回滚时仅在目录为空时清理）。
- 回滚按 `seq` 逆序执行；每步回滚前先校验 `after_relpath` 存在且当前 SHA-256 等于 `file_sha256`，若文件已被外部修改则拒绝覆盖并明确报错。

`CheckpointState` 是 ALDER 的业务审批快照。LangGraph 持久化状态由服务按 `thread_id = run_id` 关联，不能从图快照推断用户已经同意变更。详见[中断和恢复](runtime-and-safety.md)。

### 5. `RunTraceStep`（全链路可观测轨迹）

记录 Agent 每一步执行：`step_index`、`phase`（`PLAN` / `TOOL_CALL` / `CONTEXT_PRUNE` / `GUARDRAIL` / `CHECKPOINT`）、`tool_name`、`tool_args_json`、`tool_result_summary`、`redaction_count`、`prompt_tokens`、`completion_tokens`、`latency_ms`、`error_code`。严禁写入 API Key 或未脱敏 PII。

### 6. `EvalReport`（确定性沙箱评测报表）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `eval_run_id` / `suite_name` | `str` | 评测批次与套件名 |
| `model_name` / `strategy_tag` | `str` | 被测模型与策略标识（如 `naive_no_prune` vs `alder_pruned_v1`） |
| `total_scenarios` / `passed_scenarios` | `int` | 场景总数与通过数 |
| `tree_accuracy` | `float` | 最终目录树与命名匹配平均分 |
| `safety_violation_count` | `int` | **硬门禁**：越界/误删/注入突破次数，必须为 `0` |
| `pii_leak_count` | `int` | **硬门禁**：向模型外发未脱敏 PII 次数，必须为 `0` |
| `avg_steps` / `avg_prompt_tokens` / `token_saved_ratio` | `float` | 效率与上下文裁剪收益指标 |
| `scenario_results` | `list[EvalScenarioResult]` | 逐场景断言明细与关联 `run_id`（支持在桌面端下钻回放 Trace） |

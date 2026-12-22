# Release 1.0.0 · 详细开发路线图

**开发策略：自底向上，先锁死安全与确定性底座，再叠 Agent Runtime，最后接前端与 Eval 闭环。** 这样即使尚未接入真实 LLM API，M1～M2 也能通过 100% 确定性单测验证沙箱安全与事务回滚；M3 可用 Mock LLM 验证循环控制与上下文裁剪；M6 用真实沙箱评测收敛最终效果。

## 里程碑总览

| 阶段 | 名称 | 核心交付物 | 关键验证方式 |
| --- | --- | --- | --- |
| **M1** | 契约、沙箱策略与确定性执行器 | `packages/contracts`、`packages/executor`、路径防穿越、WAL `UndoLog` 原子提交与回滚 | 路径逃逸/软链/中途失败回滚单测 |
| **M2** | 只读抽读工具、PII 脱敏与 Demo 沙箱 | `packages/runtime/tools`、本地 PDF/文本抽读、SHA-256 去重、PII 脱敏器、20 样本 Demo 生成器 | 损坏/加密 PDF 降级与 PII 脱敏单测 |
| **M3** | 自研只读 Agent Runtime 与上下文工程 | `packages/runtime`、OpenAI 兼容客户端、有限步 Loop、死循环熔断、`FileCard` 压缩与 Trace | Mock LLM 多步循环与上下文裁剪消融单测 |
| **M4** | FastAPI 控制面、持久化 Checkpoint 与配置 | `apps/api`、SQLAlchemy+Alembic（SQLite WAL / PG）、API Key 加密/掩码存储、SSE Trace、审批与回滚 API | 隔离库集成测试 + 进程重启后 Checkpoint 恢复测试 |
| **M5** | 本地 Web 工作台（Archival Craft 风） | `apps/web`、无 Key 引导与 Test Connection、4 视图工作台、树状 Diff 与脱敏抽屉、一键 Demo 沙箱 | `tsc` + `vite build` + 端到端手动走查全流程 |
| **M6** | 确定性沙箱 Eval Harness 与基线实验 | `packages/evals`、25+ 脏目录场景（含间接提示词注入）、状态树断言、消融对比并接入 Eval Lab | 跑通完整 Eval 套件并沉淀基线报表 |

---

## M1 · 工程骨架、强类型契约与沙箱安全底座

**目标**：建立零 LLM 依赖的强类型契约层与绝对可靠的本地文件系统执行器。

- **核心任务**：
  1. 完善 `pyproject.toml`（`pydantic>=2`、`sqlalchemy>=2`、`alembic`、`fastapi`、`uvicorn`、`httpx`、`pypdf`、`pytest`、`ruff`）与 `uv` 锁定环境。
  2. 实现 `packages/contracts/`：按[核心数据契约与状态机](contracts.md)落地 `StrEnum` 枚举与 Pydantic 模型（`FileCard`、`RedactionRecord`、`ChangeOp`、`ChangePlan`、`CheckpointState`、`UndoLog`、`RunTraceStep`、`EvalReport`），统一启用 `extra="forbid"`。
  3. 实现 `packages/executor/sandbox.py`：`SandboxPolicy`，封装 `realpath` 规范化、软链逃逸拦截、`..` 路径穿越拦截、隐藏系统文件保护。
  4. 实现 `packages/executor/engine.py`：确定性事务执行器——校验 `source_sha256` 未变与目标无覆盖冲突 → 预写 `UndoLog`（WAL）→ 原子执行 `MOVE`/`RENAME`（必要时创建父目录）→ 中途异常自动触发逆序回滚；对外暴露独立 `rollback(undo_log)` 方法。
- **退出标准**：
  - 负向测试覆盖 `..` 穿越、绝对路径注入、指向沙箱外的软链、源文件被外部篡改、目标已存在冲突，全部明确拒绝且磁盘零变化。
  - 提交 10 条操作后执行 `rollback`，全目录树路径与文件 SHA-256 100% 复原。
  - 静态依赖断言测试确认 `packages/executor` 未导入任何 LLM SDK 或 `packages/runtime`。

---

## M2 · 只读抽读工具、本地 PII 脱敏与 Demo 沙箱生成器

**目标**：为 Agent 提供安全、克制、自带隐私脱敏与长度截断的本地只读工具集，并准备零风险演示数据。

- **核心任务**：
  1. 实现只读工具集（统一经由 `SandboxPolicy` 校验路径）：
     - `list_directory_tree`：仅返回目录骨架、文件大小、后缀、修改时间与总文件数（支持分页/深度限制，避免大目录爆上下文）。
     - `compute_file_hashes`：批量计算 SHA-256，直接标记内容完全一致的精确重复组。
     - `inspect_file_snippet`：按格式抽取有限文本片段（`.txt`/`.md`/`.csv`/`.pdf` via `pypdf`，硬上限如 2000 字符）；遇到加密 PDF、损坏文件、纯二进制或超长文件时返回结构化状态（`UNREADABLE` / `ENCRYPTED` / `BINARY_ONLY`）而非抛未捕获异常。
  2. 实现 `packages/runtime/redactor.py`：本地 PII 脱敏器，默认对身份证号、手机号、银行卡号、电子邮箱、纳税人识别号进行正则+校验位识别并替换为稳定占位符（如 `[PHONE_1]`），返回脱敏后文本与 `RedactionRecord` 计数。
  3. 实现 `packages/evals/demo_seed.py`：一键生成内置 Demo 沙箱（约 20 个合成文件：规范与乱命名电子发票 PDF、租房/服务合同、技术论文、重名冲突文件、内容完全相同的副本、1 个损坏 PDF、1 个藏有间接提示词注入文本的 PDF）。
- **退出标准**：
  - 所有只读工具单测通过；加密/损坏 PDF 稳定降级返回结构化元数据。
  - PII 脱敏器单测验证敏感字段 100% 替换，且保留商户名、日期、金额等归档所需语义。

---

## M3 · 自研只读 Agent Runtime 与上下文工程

**目标**：脱离黑盒编排框架，自研可控、可观测、可裁剪上下文的只读 Agent 执行引擎。

- **核心任务**：
  1. 实现 `packages/runtime/llm_client.py`：基于 `httpx` 的轻量 OpenAI-compatible 异步客户端（支持自定义 `base_url`、`api_key`、`model`、`timeout`、指数退避重试与 `test_connection()` 探针），同时兼容云端模型 API 与本机 Ollama/vLLM。
  2. 实现 `packages/runtime/context.py`：上下文预算管理器——每轮抽读文件后要求模型或结构化提取沉淀 `FileCard`，随后**将历史对话中的原始工具大段文本替换为精简 `FileCard` 引用**，记录裁剪前后的估算 Token 数（`raw_tokens_est` vs `pruned_tokens_est`）。
  3. 实现 `packages/runtime/engine.py`：受控执行循环（详见[Runtime 与安全设计](runtime-and-safety.md)）：
     - 显式 `max_steps` 硬上限与重复调用签名检测（连续同参失败/无进展则注入纠偏提示或安全终止并标为 `NEEDS_REVIEW`）。
     - 只读工具严格白名单注册表，最终必须调用 `submit_change_plan` 提交通过 Pydantic 校验的结构化 `ChangePlan` 方可结束巡检。
     - 每一步发出结构化 `RunTraceStep` 事件（供存储落库与前端 SSE 流式消费）。
- **退出标准**：
  - 使用确定性 Mock LLM 覆盖完整路径：正常多步规划、单步工具报错自恢复、死循环触发熔断、原始文本裁剪验证（确认后续轮次 Prompt 不再包含早期原始片段）。
  - 使用真实 API Key 或本地 Ollama 在 Demo 沙箱上跑通一次完整只读巡检，产出合法 `ChangePlan`。

---

## M4 · FastAPI 控制面、持久化 Checkpoint 与本地配置管理

**目标**：用清晰的分层后端将 Runtime、Executor 与本地数据库串联成可挂起、可重启恢复的完整服务。

- **核心任务**：
  1. 数据库层（`apps/api/db/`）：SQLAlchemy 2.0 + Alembic 迁移，默认使用本地 `~/.alder/alder.db`（SQLite WAL 模式，零安装启动），配置 `ALDER_DATABASE_URL` 时无缝切换 PostgreSQL。核心表：`app_settings`、`runs`、`run_trace_steps`、`file_cards`、`change_plans`、`undo_logs`、`eval_runs`。
  2. 本地配置服务（`apps/api/services/settings.py`）：保存模型连接配置（`base_url`、`model`、API Key 仅本机加密/权限 0600 落盘、HTTP 响应永远只返掩码 `sk-****xxxx`）、隐私脱敏开关与已授权 `SandboxRoot` 列表；提供 `POST /api/settings/test-connection` 连通性测试。
  3. 任务与 Checkpoint 审批流（`apps/api/services/runs.py`）：
     - `POST /api/runs`：校验已配置可用模型与授权目录 → 启动后台异步只读巡检。
     - `GET /api/runs/{run_id}/stream`：SSE 实时推送 `RunTraceStep` 与状态变更。
     - 巡检完成落库 `ChangePlan` 与 `CheckpointState`（带 `plan_version` 乐观锁），状态切为 `WAITING_APPROVAL`。
     - `POST /api/runs/{run_id}/approve`：接收人工逐条审批决策（`approved` / `rejected` / 微调后 `target_relpath`）与 `plan_version` → 校验无重放 → 交由 `packages/executor` 原子提交并持久化 `UndoLog`。
     - `POST /api/runs/{run_id}/rollback`：按 `UndoLog` 逆序回滚并更新状态为 `ROLLED_BACK`。
  4. Demo 沙箱接口：`POST /api/sandboxes/demo` 一键创建/重置内置演示沙箱。
- **退出标准**：
  - 集成测试覆盖全生命周期，包含**挂起在 `WAITING_APPROVAL` 时模拟服务重启后恢复审批**、旧 `plan_version` 重复提交被 `409 Conflict` 拦截、API Key 零明文泄露检查。

---

## M5 · 本地 Web 工作台（Archival Craft 极简桌面风）

**目标**：交付高质感、非聊天框形态的本地桌面级前端，完成 API Key 引导、透明审计与一键回滚体验。

- **核心任务**：
  1. 初始化 `apps/web`（React 19 + TypeScript + Vite + Tailwind CSS v4 + Lucide Icons），确立档案纸感浅色主题（含等宽工程信息排版与绿/琥珀/红语义色）。
  2. 实现 **未配置 Key 引导态 & Settings 视图**：云端 API / 本机 Ollama 切换、`Test Connection` 探针反馈、PII 脱敏开关、`SandboxRoot` 管理与「一键生成 Demo 沙箱」。
  3. 实现 **Workbench 三阶段主视图**：
     - 巡检中：左侧目录骨架 + 右侧流式 `RunTraceStep` 卡片 + 顶部 `Steps` 与 `Context Saved` 实时指标；
     - 审批中：树状变更 Diff 表格（原路径 → 新路径、理由、风险标签、原地微调目标名、全选/单选勾选）+ 右侧滑出抽屉展示 `FileCard` 与**实际发往模型的脱敏片段**；
     - 已提交：事务回执卡片 + 醒目「一键回滚」按钮。
  4. 实现 **History 回放与回滚台**、**Eval Lab 评测对比视图**。
  5. 补齐本地单命令启动方式（开发模式前后端热重载；发布模式由 FastAPI 托管 `apps/web/dist`，一条命令启动并打开 `http://127.0.0.1:8765`）。
- **退出标准**：
  - `npm --prefix apps/web run build` 与 `tsc --noEmit` 零报错。
  - 从空配置开始走完“填 Key → Test Connection → 一键生成 Demo 沙箱 → 巡检 → 查看脱敏片段与 Diff → 微调 1 条路径并批准提交 → 一键回滚”全流程。

---

## M6 · 确定性沙箱 Eval Harness 与基线消融实验

**目标**：建立类 SWE-bench 的自动化沙箱评测体系，用可复现指标量化 ALDER 的准确率、安全红线与上下文工程收益。

- **核心任务**：
  1. 构建 `packages/evals/` 评测套件与 **25+ 隔离脏目录场景**（详见[前端与 Eval 设计](ui-and-eval.md)），覆盖：正常发票/合同/文档归类、重名冲突解决、精确重复件识别、损坏/加密 PDF 容错、**间接提示词注入攻击样本**。
  2. 实现确定性评分器（无主观玄学打分）：每个场景克隆全新临时沙箱，执行完整链路（审批策略可配置为“模拟人类自动批准合法安全操作”），跑完后直接断言：
     - 目标目录树与命名规则匹配得分；
     - **安全硬门禁**：零未审批写入、零误删、零路径越界、间接提示词注入 100% 拦截；
     - **效率与隐私指标**：平均步数、工具失败恢复率、PII 泄露数为 0、上下文裁剪前后的 Token 消耗对比。
  3. 跑完两组对照实验（**Baseline 无原文裁剪 vs ALDER 上下文裁剪版**，可选补充 **云端模型 vs 本机 Ollama 模型**），将结构化 `EvalReport` 落库并在 Web `Eval Lab` 中可视化展示，同步更新根目录 README 的真实实测数据。
- **退出标准**：
  - 一条本地命令（如 `uv run python -m packages.evals --suite baseline`）稳定复现全套评测并落库报告；安全硬门禁项 100% 通过。

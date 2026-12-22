# Release 1.0.0 · 代码骨架与接口设计

**本页用途**：在写第一行 M1 业务代码之前，锁死 `1.0.0` 的文件级目录骨架、核心接口签名、数据库表结构、HTTP/SSE 协议和静态架构边界测试。后续 M1～M6 实现直接按本页落位，避免边写边膨胀或破坏依赖方向。

---

## 一、目标代码目录骨架（按职责拆包）

```text
alder/
├── packages/
│   ├── contracts/                      # 零业务依赖的强类型共享契约（Pydantic v2, extra="forbid"）
│   │   ├── enums.py                    # RunStatus / ChangeOpType / ApprovalStatus / RiskFlag / FileReadStatus / UndoStatus
│   │   ├── files.py                    # FileCard / RedactionRecord / DirEntrySummary
│   │   ├── plan.py                     # ChangeOp / ChangePlan / ApprovalDecisionItem / ApprovalRequest
│   │   ├── execution.py                # UndoEntry / UndoLog / DryRunReport / RollbackResult
│   │   ├── trace.py                    # RunTraceStep / CheckpointState / ContextStats
│   │   ├── evals.py                    # EvalScenarioResult / EvalReport
│   │   └── settings.py                 # ModelConfigInput / ModelConfigView(掩码) / PrivacyConfig / ConnectionProbeResult
│   │
│   ├── executor/                       # 确定性沙箱执行层（严禁导入 runtime / httpx / LLM SDK）
│   │   ├── errors.py                   # SandboxEscapeError / SymlinkEscapeError / HashMismatchError / TargetConflictError
│   │   ├── sandbox.py                  # SandboxPolicy: realpath 规范化、越界与软链逃逸拦截、系统隐藏文件保护
│   │   ├── verifier.py                 # PlanVerifier: 提交前确定性检查（源存在、哈希匹配、无冲突、无 DELETE）
│   │   └── engine.py                   # SandboxExecutor: dry_run / WAL commit / 中途自愈 / 逆序 rollback
│   │
│   ├── runtime/                        # 自研只读 Agent Runtime（严禁导入 executor.engine）
│   │   ├── llm_client.py               # OpenAI-compatible 异步客户端（支持云端 API Key 与本机 Ollama）+ Protocol 抽象
│   │   ├── redactor.py                 # LocalRedactor: 身份证/手机/银行卡/邮箱/税号脱敏与计数
│   │   ├── context.py                  # ContextManager: FileCard 沉淀、原文片段裁剪与 Token 节省估算
│   │   ├── prompts.py                  # System Prompt 模板与 <untrusted_file_content> 隔离包装器
│   │   ├── engine.py                   # AgentRuntime: max_steps / 重复调用熔断 / Plan Verifier 最多 2 轮自修正
│   │   └── tools/
│   │       ├── registry.py             # ReadOnlyToolRegistry: 白名单工具注册与 Pydantic 参数校验
│   │       ├── fs_read.py              # list_directory_tree（分页与深度限制）
│   │       ├── hash_tools.py           # compute_file_hashes（精确重复组检测）
│   │       ├── doc_inspect.py          # inspect_file_snippet（PDF/文本截断 + PII 脱敏 + 损坏/加密降级）
│   │       └── plan_submit.py          # submit_change_plan（结构化提交终点工具）
│   │
│   └── evals/                          # 确定性沙箱 Eval Harness（类 SWE-bench 状态断言）
│       ├── demo_seed.py                # 一键生成 20 样本内置 Demo 沙箱（含损坏件与间接提示词注入样本）
│       ├── scenarios/
│       │   ├── base.py                 # EvalScenarioSpec / ExpectedRule 定义
│       │   └── catalog.py              # 25+ 场景生成器（A~E 五大类隔离脏目录夹具）
│       ├── scorer.py                   # 确定性状态树评分器 + 安全/PII/回滚硬门禁校验
│       ├── runner.py                   # 批量克隆沙箱运行、支持 naive_no_prune vs alder_pruned_v1 消融开关
│       └── __main__.py                 # CLI 入口: python -m packages.evals --suite baseline
│
├── apps/
│   ├── api/                            # FastAPI 本地控制面（routers → services → db 单向依赖）
│   │   ├── main.py                     # create_app() 工厂、lifespan、静态前端托管（发布模式）
│   │   ├── cmd/__main__.py             # 本地命令入口: db migrate / start（启动服务并打开浏览器）
│   │   ├── core/
│   │   │   ├── settings.py             # 分模块 Settings（AppSettings / DatabaseSettings / RuntimeDefaults）
│   │   │   ├── secrets.py              # 本机 API Key 存储（~/.alder/secrets.json，0o600 权限，掩码输出）
│   │   │   ├── errors.py               # 统一业务异常与 HTTP 状态码映射（400/404/409/422）
│   │   │   └── deps.py                 # DB Session、Sandbox 授权校验依赖注入
│   │   ├── db/
│   │   │   ├── base.py                 # SQLAlchemy DeclarativeBase
│   │   │   ├── session.py              # SQLite WAL（默认）与 PostgreSQL 统一引擎初始化
│   │   │   ├── migrations/             # Alembic 迁移脚本
│   │   │   └── models/                 # 按域拆分: settings.py / runs.py / plans.py / undo.py / evals.py
│   │   ├── services/
│   │   │   ├── settings.py             # 模型配置读写、掩码转换与 Test Connection
│   │   │   ├── sandboxes.py            # SandboxRoot 白名单管理与一键生成/重置 Demo 沙箱
│   │   │   ├── runs.py                 # 创建 Run、后台异步巡检调度、SSE 事件广播、Checkpoint 恢复
│   │   │   ├── approval.py             # 乐观锁校验 plan_version、调用 SandboxExecutor 提交与回滚
│   │   │   └── evals.py                # 触发本地 Eval 与读取历史 EvalReport
│   │   └── routers/
│   │       ├── router.py               # 聚合挂载 /api 路由
│   │       ├── system.py               # GET /api/health
│   │       ├── settings.py             # 模型配置与连通性测试路由
│   │       ├── sandboxes.py            # 授权目录与 Demo 沙箱路由
│   │       ├── runs.py                 # 任务、SSE Trace 流、审批、驳回与回滚路由
│   │       └── evals.py                # Eval 触发与报表查询路由
│   │
│   └── web/src/                        # React 19 + TS + Tailwind v4（Archival Craft 极简桌面风）
│       ├── app/                        # App.tsx / AppShell.tsx（左窄导航 + 顶栏模型连通状态胶囊）
│       ├── core/                       # enums/（与后端同步）/ types/ / api/（强类型 fetch + SSE）/ styles/
│       ├── components/                 # 无业务 UI 原语（StatusBadge / MonoPath / RiskPill / DiffTree）
│       └── features/
│           ├── onboarding/             # 无 API Key 首屏引导卡片 + Test Connection + Demo 沙箱入口
│           ├── workbench/              # 三阶段主画布（Live Trace / HITL Diff + 脱敏抽屉 / Commit & Undo）
│           ├── history/                # 历次任务回放与历史事务一键回滚
│           ├── evals/                  # Eval Lab 消融对比看板与失败场景 Trace 下钻
│           └── settings/               # 模型配置、脱敏开关、步数/截断上限与 SandboxRoot 管理
│
├── dev/                                # start.sh（本地热重载） / test.sh（单测与契约检查） / README.md
└── tests/
    ├── test_agent_links.py             # 已落地：AGENTS.md 与 harness/ 路由死链检查
    ├── test_architecture_boundaries.py # AST 静态扫描：锁死 runtime/executor/routers 分层依赖红线
    ├── test_enum_sync.py               # 校验 Python StrEnum 与 Web TS enums 严格一致
    ├── executor/                       # 沙箱逃逸、软链、哈希冲突、中途异常自愈与回滚测试
    ├── runtime/                        # Mock LLM 循环熔断、PII 脱敏、上下文裁剪、损坏 PDF 降级测试
    └── api/                            # 隔离库测试：Checkpoint 重启恢复、plan_version 409 防重放、Key 脱敏
```

---

## 二、核心接口边界（Protocol / 签名骨架）

用显式接口把**可替换的外部依赖（LLM、存储）**与**确定性核心逻辑**隔离开，便于单测和 Eval：

```python
# packages/executor/sandbox.py
class SandboxPolicy:
    def __init__(self, root: Path) -> None: ...
    def resolve(self, relpath: str) -> Path: ...               # 校验越界/软链/隐藏保护，返回绝对安全路径
    def assert_within_root(self, candidate: Path) -> None: ...

# packages/runtime/redactor.py
class LocalRedactor:
    def redact(self, text: str) -> tuple[str, list[RedactionRecord]]: ...

# packages/runtime/llm_client.py
class LLMClient(Protocol):
    async def chat_with_tools(
        self,
        messages: list[dict[str, object]],
        tools: list[dict[str, object]],
    ) -> LLMResponse: ...
    async def test_connection(self) -> ConnectionProbeResult: ...

# packages/runtime/engine.py
class AgentRuntime:
    async def run_inspection(
        self,
        run_id: str,
        goal: str,
        sandbox: SandboxPolicy,
        on_trace: Callable[[RunTraceStep], Awaitable[None]],
        on_file_card: Callable[[FileCard], Awaitable[None]],
    ) -> InspectionOutcome: ...

# packages/executor/engine.py
class SandboxExecutor:
    def dry_run(self, ops: list[ChangeOp], sandbox: SandboxPolicy) -> DryRunReport: ...
    def commit(self, run_id: str, ops: list[ChangeOp], sandbox: SandboxPolicy, store: UndoStore) -> UndoLog: ...
    def rollback(self, undo_log: UndoLog, sandbox: SandboxPolicy, store: UndoStore) -> RollbackResult: ...
```

**为什么这样切？**
- `AgentRuntime` 依赖 `LLMClient` 协议：M3 可以用纯内存 `MockLLMClient` 100% 确定性覆盖死循环、工具报错自修正和上下文裁剪测试；M6 可以无缝切换云端模型与本地 Ollama 做对照评测。
- `SandboxExecutor` 不依赖 FastAPI 或 ORM 实体，只通过轻量 `UndoStore` 协议落盘 WAL，因此既能在后端服务里运行，也能在 M1 单测和 M6 `SandboxEval` 里独立调用。

---

## 三、数据库表骨架（SQLite WAL 默认 / PostgreSQL 兼容）

| 表名 | 职责 | 关键字段与约束 |
| --- | --- | --- |
| `app_settings` | 本地全局配置（单行） | `id=1`、`provider_mode`（`cloud_openai` / `local_ollama`）、`base_url`、`model_name`、`pii_redaction_enabled`、`max_steps`、`max_snippet_chars`、`updated_at`（**不存明文 API Key**，Key 存 `~/.alder/secrets.json` 0600 权限） |
| `authorized_sandboxes` | 授权目录白名单 | `id`、`name`、`root_path`（UNIQUE，realpath 规范化）、`is_demo`、`created_at` |
| `runs` | 任务主表与 Checkpoint | `id`、`sandbox_id`（FK）、`goal`、`status`（`RunStatus` CHECK）、`plan_version`（默认 0，乐观锁）、`step_count`、`raw_tokens_est`、`pruned_tokens_est`、`error_message`、`created_at`、`updated_at` |
| `run_trace_steps` | 逐步骤可观测轨迹 | `id`、`run_id`（FK）、`step_index`、`phase`、`tool_name`、`tool_args_json`、`tool_result_summary`、`redaction_count`、`prompt_tokens`、`completion_tokens`、`latency_ms`、`error_code` |
| `file_cards` | 抽读工作记忆与审计片段 | `id`、`run_id`（FK）、`relpath`、`sha256`、`size_bytes`、`mime_type`、`read_status`、`doc_category`、`summary`、`extracted_fields_json`、`redacted_snippet`、`redactions_json`；`(run_id, relpath)` 唯一 |
| `change_plans` / `change_ops` | 变更方案与逐条审批项 | `change_plans(id, run_id, plan_version, summary, created_at)`；`change_ops(id, plan_id, op_type, source_relpath, source_sha256, target_relpath, edited_target_relpath, reason, confidence, risk_flags_json, approval_status)` |
| `undo_logs` / `undo_entries` | 事务 WAL 撤销日志 | `undo_logs(id, run_id, status, created_at, rolled_back_at)`；`undo_entries(id, undo_log_id, seq, op_id, before_relpath, after_relpath, file_sha256, created_dirs_json)` |
| `eval_runs` / `eval_scenario_results` | 沙箱评测历史与下钻明细 | `eval_runs(id, suite_name, model_name, strategy_tag, total, passed, tree_accuracy, safety_violation_count, pii_leak_count, avg_steps, avg_prompt_tokens, token_saved_ratio, created_at)`；明细表关联 `run_id` |

---

## 四、HTTP API 与 SSE 协议骨架（最小闭环 16 个端点）

| 分组 | 方法与路径 | 说明 |
| --- | --- | --- |
| **System** | `GET /api/health` | 返回服务状态、数据库后端类型（`sqlite` / `postgresql`）与版本 |
| **Settings** | `GET /api/settings` | 返回配置视图与 `api_key_masked`（如 `sk-****3f9a`）及 `is_configured` 标志 |
| | `PUT /api/settings` | 更新模型端点、API Key（写入 0600 本地密钥文件）与隐私/步数策略 |
| | `POST /api/settings/test-connection` | 发最小探针验证模型连通性，返回延迟与错误信息 |
| **Sandboxes** | `GET /api/sandboxes` · `POST /api/sandboxes` · `DELETE /api/sandboxes/{id}` | 查询、新增或移除授权 `SandboxRoot` |
| | `POST /api/sandboxes/demo` | 一键生成或重置内置 20 样本 Demo 沙箱目录并返回其记录 |
| **Runs & HITL** | `POST /api/runs` | 发起只读巡检任务（未配置可用模型返回 `400`） |
| | `GET /api/runs` · `GET /api/runs/{id}` | 任务列表与单次任务完整详情（含 `CheckpointState`、`FileCard[]`、`ChangePlan`、`UndoLog`） |
| | `GET /api/runs/{id}/stream` | **SSE 实时流**：推送 `trace_step`、`file_card_created`、`checkpoint_ready`、`run_status_changed`、`run_error` |
| | `POST /api/runs/{id}/approve` | 携带 `plan_version` 与逐条审批/微调结果，校验乐观锁（冲突返 `409`）并触发确定性原子提交 |
| | `POST /api/runs/{id}/reject` | 人工驳回整份计划，状态切为 `REJECTED`，磁盘零变更 |
| | `POST /api/runs/{id}/rollback` | 按 `UndoLog` 逆序回滚并校验哈希，状态切为 `ROLLED_BACK` |
| **Evals** | `GET /api/evals` · `GET /api/evals/{id}` · `POST /api/evals/run` | 查询评测历史/明细对比，或触发本地沙箱 Eval 套件 |

---

## 五、两条自动化架构门禁（M1 起即启用）

除了已有的 [test_agent_links.py](../../../tests/test_agent_links.py)，在 M1/M5 同步落地两条机械门禁：

1. **`tests/test_architecture_boundaries.py`**：通过 Python `ast` 扫描 import 语句，硬性断言：
   - `packages/runtime/**` 禁止导入 `packages.executor.engine`；
   - `packages/executor/**` 禁止导入 `packages.runtime` 或 `httpx`；
   - `apps/api/routers/**` 禁止直接导入 `apps.api.db.models`。
2. **`tests/test_enum_sync.py`**：对齐 CEDAR 实践，校验 `packages/contracts/enums.py` 与 `apps/web/src/core/enums/` 的枚举集合 100% 一致，防止前后端状态字符串漂移。

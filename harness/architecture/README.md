# 架构蓝图与代码地图

**当前状态说明**：ALDER 正处于 Phase 0（文档与 Harness 建制阶段），业务源码目录尚未初始化。本页给出 `1.0.0` 的目标模块化单体分层与依赖边界；每落地一个实际模块时，同步在此补充具体源码入口链接。

## 一、总体执行流（读写硬隔离）

```text
[Local Web UI (React/TS)]
        │  HTTP / SSE (任务触发、Trace 流、Diff 审批、一键回滚)
        ▼
[FastAPI Control Plane (apps/api)]
        ├──► [Agent Runtime (Read-Only)] ──► [Local Read Tools / MCP Client] ──► SandboxRoot (只读)
        │           │
        │           ▼ 产出 ChangePlan，持久化 Checkpoint 并挂起
        │    [PostgreSQL: runs / traces / file_cards / change_plans / undo_logs]
        │           ▲
        │           │ 人工审批确认（Approve / Edit / Reject）
        └──► [Deterministic Sandbox Executor] ──► 校验边界 + 写 UndoLog ──► SandboxRoot (原子写入)
```

**核心不变量**：
1. `Agent Runtime` 永远拿不到磁盘写工具，只产出数据形态的 `ChangePlan`。
2. `Sandbox Executor` 不调用任何 LLM，只做路径沙箱校验、冲突检查、预写 `UndoLog` 与原子文件系统操作。
3. 不可信文件内容只能作为“数据”被抽读进 `FileCard`，不能改变工具权限或跳过 `Checkpoint`。

## 二、规划目录结构与依赖方向

```text
alder/
├── apps/
│   ├── api/                 # FastAPI 后端：routers → services → db 单向分层
│   │   ├── core/            # settings（分模块配置）、errors、logging、sandbox 路径策略
│   │   ├── enums/           # 按业务域拆分的 StrEnum（run 状态、操作类型、风险级别）
│   │   ├── db/              # SQLAlchemy 模型、Alembic 迁移、序列化
│   │   ├── schemas/         # Pydantic 严格入出参契约
│   │   ├── services/        # 任务编排、Checkpoint 挂起/恢复、审批流服务
│   │   └── routers/         # 薄 HTTP 控制器与 SSE Trace 推送
│   └── web/                 # 本地 React/TS 界面：目录树 Diff 审批、Trace 回放、回滚与 Eval 视图
├── packages/
│   ├── contracts/           # 跨模块共享的强类型契约（FileCard / ChangePlan / UndoLog / EvalReport）
│   ├── runtime/             # 自研轻量 Agent Runtime（执行循环、上下文裁剪、Tool Registry / MCP Client）
│   ├── executor/            # 确定性沙箱执行器（路径校验、冲突检测、WAL UndoLog、原子提交与回滚）
│   └── evals/               # 确定性沙箱 Eval Harness 与场景夹具（克隆临时目录、状态树断言与成本统计）
├── tests/                   # 单元测试、契约测试与文档路由测试（已落地 test_agent_links.py）
└── harness/                 # 本仓库的工程治理、计划、ADR 与验收依据
```

## 三、模块依赖红线

- `apps/api/routers` → `apps/api/services` → `apps/api/db` 单向依赖；路由层禁止直接操作 ORM 对象。
- `packages/runtime` 只能依赖只读工具接口和 `packages/contracts`，**严禁导入 `packages/executor`**。
- `packages/executor` 只依赖标准库、`packages/contracts` 与存储接口，**严禁导入 LLM SDK 或 `packages/runtime`**。
- `packages/evals` 同时调用 `packages/runtime`（或完整服务流）与隔离沙箱夹具，用于端到端回归评测。

## 四、已落地的仓库入口

| 要查什么 | 位置 |
| --- | --- |
| 文档路由与链接自动校验 | [test_agent_links.py](../../tests/test_agent_links.py) |
| 首份架构决策（Local-First 与读写隔离） | [ADR-0001](../decisions/0001-local-first-and-read-write-isolation.md) |
| 1.0.0 范围与验收标准 | [1.0.0 版本计划](../plan/release_1.0.0/README.md) |

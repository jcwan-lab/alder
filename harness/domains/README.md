# 业务领域

在 ALDER 里，“治理一次目录”由**只读巡检、挂起审批、原子执行、可逆回滚**四个明确阶段组成。阅读设计与代码时，使用下表统一项目术语。

| 术语 | 一句话含义 | 设计来源 |
| --- | --- | --- |
| `SandboxRoot` | 用户显式授权的本地根目录，所有读取、规划和写入路径都必须严格落在其内部（解析软链后亦然） | [ADR-0001](../decisions/0001-local-first-and-read-write-isolation.md) · [风险区](../boundaries/zones.md) |
| `Run` / `RunTrace` | 一次完整的 Agent 治理任务及其逐步骤可观测轨迹（步数、工具入出参、上下文裁剪统计、耗时与 Token） | [1.0.0 计划](../plan/release_1.0.0/README.md) · [架构蓝图](../architecture/README.md) |
| `FileCard` | Agent 抽读单个文件后沉淀的结构化工作记忆卡片（路径、哈希、识别类别、关键摘要与提取字段），用于替代原始长文本进入后续上下文 | [项目背景](../plan/release_1.0.0/background.md) · [契约地图](../contracts/README.md) |
| `ChangePlan` / `ChangeOp` | Agent 只读巡检结束后产出的结构化变更计划与单条原子操作（如 `MOVE`、`RENAME`、`SKIP`、`FLAG_DUPLICATE`、`NEEDS_REVIEW`），是规划层与执行层的唯一交接契约 | [契约地图](../contracts/README.md) · [ADR-0001](../decisions/0001-local-first-and-read-write-isolation.md) |
| `Checkpoint` / HITL | 任务生成 `ChangePlan` 后持久化状态到数据库并暂停执行的挂起点；只有经人工在界面审阅 Diff 并显式批准后，才能恢复进入执行阶段 | [1.0.0 计划](../plan/release_1.0.0/README.md) · [风险区](../boundaries/zones.md) |
| `Transaction` / `UndoLog` | 确定性沙箱执行器提交一组已批准 `ChangeOp` 的事务记录及预写撤销日志（WAL），确保中途失败或用户反悔时可一键恢复到提交前状态 | [ADR-0001](../decisions/0001-local-first-and-read-write-isolation.md) · [黄金原则](../quality/principles.md) |
| `SandboxEval` / `EvalScenario` | ALDER 自身的自动化沙箱评测套件与单个隔离目录测试场景，通过克隆脏目录并对最终文件系统状态与安全红线做确定性断言来量化 Agent 改动效果 | [项目背景](../plan/release_1.0.0/background.md) · [1.0.0 计划](../plan/release_1.0.0/README.md) |

各项能力的当前交付状态见[版本计划](../plan/README.md)。

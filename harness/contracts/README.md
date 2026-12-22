# 接口与交换格式契约地图

修改任一共享字段前，先确认生产者、消费者、历史持久化数据和评测夹具。**当前状态**：ALDER 处于 Phase 0 规划期，`1.0.0` 的详细字段定义与状态机见 [release_1.0.0/contracts.md](../plan/release_1.0.0/contracts.md)，将在首阶段落地至 `packages/contracts/`。

## 待冻结的核心契约清单

| 契约 | 作用 | 生产者 | 消费者 | 重点不变量 |
| --- | --- | --- | --- | --- |
| `FileCard` | 单个文件的结构化抽读摘要 | Agent Runtime 只读抽读工具 | Agent 上下文工作记忆、前端详情抽屉 | 必须记录源文件相对路径、内容 SHA-256、截断标记；禁止携带未截断的原始大文本 |
| `ChangePlan` / `ChangeOp` | Agent 提交给人工审批的变更提案 | Agent Runtime 规划终点 | PostgreSQL Checkpoint、Web Diff 审批页、Sandbox Executor | 每条 `ChangeOp` 必须绑定 `source_relpath`、`source_sha256`、`op_type`、`target_relpath`、`reason` 与 `risk_flags`；禁止包含绝对路径或越界相对路径 |
| `CheckpointState` | 任务在等待审批时的持久化快照 | `apps/api/services` | 重启恢复流程、审批确认接口 | 记录 `run_id`、`plan_version`、状态机当前态与乐观锁版本，防止旧页面重复提交 |
| `UndoLog` | 事务提交前落盘的预写撤销日志 | `packages/executor` | 回滚执行器、前端历史操作页 | 每条实际执行的移动/重命名必须记录提交前后的完整路径与校验哈希；仅允许逆序回滚并校验当前状态未被外部篡改 |
| `EvalReport` | 单次沙箱 Eval 的结构化指标输出 | `packages/evals` | 本地 CLI 汇总、后续 Web Eval 对比页 | 必须同时输出目录树准确率、安全零违规率、步数、失败恢复次数、裁剪前后 Token 消耗与模型/Prompt 版本标识 |

## 契约变更核对顺序

1. 先更新 `packages/contracts/`（落地后）与本页索引，再同步前后端类型定义与测试夹具。
2. 任何破坏 `ChangePlan` 或 `UndoLog` 兼容性的修改，先按[风险区清单](../boundaries/zones.md)判定是否命中 RZ-2 / RZ-3。

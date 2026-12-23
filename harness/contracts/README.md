# 接口与交换格式契约地图

修改任一共享字段前，先确认生产者、消费者、历史持久化数据和评测夹具。**当前状态**：已实现 [Pydantic 契约](../../packages/contracts/) 与 [TypeScript 类型](../../apps/web/src/core/types/organizing.ts)。字段约束见[契约说明](../plan/release_1.0.0/contracts.md)，审批与撤销示例见 [M1](../plan/release_1.0.0/m1.md)。LangChain 消息和 LangGraph 快照由适配层管理，不进入桌面 IPC 契约。

## 当前 IPC v1

React 通过 `invoke("health")` 调用 Rust，不接收程序路径、脚本或任意命令。Rust 串行写入 Python 的 stdin，每条 JSON 以换行结束，含换行上限 4096 字节。示例中第一行为请求，第二行为 stdout 响应。

```jsonl
{"protocol":1,"id":1,"command":"health"}
{"protocol":1,"id":1,"result":{"status":"ok","version":"1.0.0","database_backend":"sqlite"}}
```

[协议模型](../../apps/sidecar/protocol.py) 禁止未知字段、非法版本和非正整数 ID。输入非法时返回 `invalid_request`，不回显输入。超长时返回 `frame_too_large` 并退出。SQLite 探针失败返回 `unavailable`。[Rust](../../apps/web/src-tauri/src/sidecar.rs) 仅接收编号、版本和结果匹配的响应，30 秒超时或异常后关闭子进程，下一次显式请求才新建。仅允许协议帧写 stdout。UI 语言只保存在本机 WebView，不改变协议字段或错误码。

## M2 本机只读工具

[文件引用和返回边界](../plan/release_1.0.0/m2.md)只用于当前巡检。目录返回 `DirectoryPage`，哈希比较返回 `HashResult`，片段抽读返回 `Snippet`。模型参数经 Pydantic 拒绝额外字段。服务内部保留原始相对路径，工具只接受当前巡检已返回的文件引用。三者都未注册为桌面命令。

## 会话与任务的新增边界（M4 草案）

按[会话协议](../plan/release_1.0.0/skeleton.md)，Sidecar 会话服务向桌面提供 `ConversationSnapshot` 与有序 `Message`。任务服务提供 `DecisionPoint` 和 `RunSnapshot`。会话引用任务，任务引用发起消息，选择与审批使用不同命令和版本。普通问答无需任务记录。这些类型未进入 IPC v1 或 M1 枚举。

## 核心契约与计划中的消费者

| 契约 | 作用 | 生产者 | 消费者 | 重点不变量 |
| --- | --- | --- | --- | --- |
| `FileCard` | 单个文件的结构化抽读摘要 | Agent Runtime 只读抽读工具 | Agent 上下文工作记忆、前端详情抽屉 | 必须记录源文件相对路径、内容 SHA-256、截断标记；禁止携带未截断的原始大文本 |
| `ChangePlan` / `ChangeOp` | Agent 提交给人工审批的变更提案 | Agent Runtime 规划终点 | 本机审批存储、桌面 Diff 审批页、Sandbox Executor | 每条 `ChangeOp` 必须绑定 `source_relpath`、`source_sha256`、`op_type`、`target_relpath`、`reason` 与 `risk_flags`；禁止包含绝对路径或越界相对路径 |
| `CheckpointState` | 任务在等待审批时的持久化快照 | `apps/sidecar/services` | 重启恢复流程、审批确认接口 | 记录 `run_id`、`plan_version`、状态机当前态与乐观锁版本，防止旧页面重复提交 |
| `UndoLog` | 事务提交前落盘的预写撤销日志 | `packages/executor` | 回滚执行器、前端历史操作页 | 每条实际执行的移动/重命名必须记录提交前后的完整路径与校验哈希；仅允许逆序回滚并校验当前状态未被外部篡改 |
| `EvalReport` | 单次沙箱 Eval 的结构化指标输出 | `packages/evals` | 本地 CLI 汇总、后续桌面 Eval 对比页 | 必须同时输出目录树准确率、安全零违规率、步数、失败恢复次数、裁剪前后 Token 消耗与模型/Prompt 版本标识 |

## 后续版本的接口边界

[个人记忆](../plan/release_1.1.0/README.md)需要适用范围和确认记录。[技能与 MCP](../plan/release_1.2.0/README.md)需要来源、能力清单与调用授权。[系统集成](../plan/release_1.3.0/README.md)沿用已有任务 ID 和审批版本。[建议](../plan/release_1.4.0/README.md)与[工作续接](../plan/release_1.5.0/README.md)分别记录触发条件和证据来源。以上均为规划，不扩充首版文件任务的枚举。

## 契约变更核对顺序

1. 先更新 `packages/contracts/` 或 `apps/sidecar/protocol.py` 与本页索引，再同步前后端类型定义与测试夹具。
2. 任何破坏 `ChangePlan` 或 `UndoLog` 兼容性的修改，先按[风险区清单](../boundaries/zones.md)判定是否命中 RZ-2 / RZ-3。

# 接口与交换格式契约地图

修改任一共享字段前，先确认生产者、消费者、历史持久化数据和评测夹具。**当前状态**：已实现 [Pydantic 契约](../../src/alder/contracts/) 与 [TypeScript 类型](../../apps/web/src/core/types/organizing.ts)。字段约束见[契约说明](../plan/release_1.0.0/contracts.md)，审批与撤销示例见 [M1](../plan/release_1.0.0/m1.md)。LangChain 消息和 LangGraph 快照由适配层管理，不进入桌面 IPC 契约。

[工作空间与上下文](workspace.md)规定确认、受限引用、上下文选择、保留与失效。[项目文件契约](project-files.md)定义初始化、只读打开、受控写回和异常恢复。桌面已接入个人工作站的只读注册，项目目录写回仍在规划中。

[研究与工作空间契约草案](research.md)描述预设、引导草稿、来源、证据、报告和只读终态。当前八条只读任务命令、错误处理、事件和分页见 [M4 协议](../plan/release_1.0.0/m4-tasks.md)。[方法包与质量契约](skill-workflow.md)定义规划中的 Workflow、工具授权交集和 LLM Judge 输出。下方为当前协议。

[Sandbox 授权与恢复契约](sandbox.md)区分可信记录、活动能力和工作台视图，列出预读、撤权、重启与并发时的目标行为。

## 当前 IPC v1

React 通过 `invoke("health")` 调用 Rust，不接收程序路径、脚本或任意命令。Rust 串行写入 Python 的 stdin，按请求 ID 分发乱序响应，每条 JSON 以换行结束，含换行上限 32 KiB。示例中第一行为请求，第二行为 stdout 响应。

```jsonl
{"protocol":1,"id":1,"command":"health"}
{"protocol":1,"id":1,"result":{"status":"ok","version":"1.0.0","database_backend":"sqlite"}}
```

[协议模型](../../apps/sidecar/protocol.py) 禁止未知字段、非法版本和非正整数 ID。输入非法时返回 `invalid_request`，不回显输入。超长时返回 `frame_too_large` 并退出。SQLite 探针失败返回 `unavailable`。[Rust](../../apps/web/src-tauri/src/sidecar.rs) 仅接收编号、版本和结果匹配的响应，60 秒超时或协议异常后关闭子进程，下一次显式请求才新建。仅允许协议帧写 stdout。UI 语言与外观偏好只保存在本机 WebView，不改变协议字段或错误码。

`inspect_sample` 与 `health` 共用封闭的请求格式，不接受目标、目录或任何扩展字段。返回四项合成文件名、抽读证据、重复标记和工具调用数。Rust 逐项核对命令、ID、名称和数量。`choose_folder_label` 只在 macOS 选择并回显末级名称，不签发授权，也不进入 Python。

## M5 会话名称

[桌面端](../../apps/web/src/core/ipc/filing.ts)仅对已有保存记录的会话调用 `rename_conversation`。请求与成功回执均为 [ConversationTitle](../../src/alder/contracts/filing.py)，含 `conversation_id` 和 `title`。名称去掉首尾空白后限 1 至 80 个 Unicode 码点，拒绝控制字符和换行。Rust 校验返回的会话 ID 与名称，失败时界面保留原名称。

[历史存储](../../src/alder/storage/history.py)在打开本机数据库时补建独立的 `conversation_titles` 表，按已有会话 ID 更新名称。`list_conversations` 的摘要增加可空字段 `title`，无自定义名称时沿用原有标题。改名不新增消息，不改变最近活动顺序。项目会话和未保存的临时会话只更新窗口内状态。

## M3 文本会话与 M4 模型配置

[原生配置管理](../../apps/web/src-tauri/src/profiles.rs)独占一条按应用标识区分的 macOS 钥匙串记录。`get_model_profile` 返回空值或 `provider / endpoint / model / has_key`，`forget_model_profile` 幂等移除记录。两个命令都不经过 Python。移除配置与断开当前连接是独立动作，界面要求先断开。

桌面 `test_connection` 接收服务商、地址、模型名和可选的 `api_key`、`use_saved`、`remember`。使用已有密钥时，三项配置必须完全一致且不能另传密钥，否则拒绝。显式保存只在探针通过后执行。配置失配返回 `profile_changed`，钥匙串错误返回 `credential_unavailable`。写入失败时断开，不改用明文存储。

[会话请求](../../apps/sidecar/protocol.py)按 `command` 区分载荷，未声明字段被拒绝。[会话服务](../../apps/sidecar/services/conversations.py)按管道隔离。详细调用过程见[本机纯文本会话](../plan/release_1.0.0/m3-chat.md)。

| 命令 | 请求载荷 | 成功应答 |
| --- | --- | --- |
| `test_connection` | `endpoint`、`model` 和可选 `api_key`，只经私有管道传送，限[本机配置](../../src/alder/contracts/settings.py) | 固定探针成功后返回新 `session` |
| `send_message` | `session`、`conversation_id`、`turn`、`text`，选择保存另带 `request_id`，编辑器单次调用使用 `one_shot=true` | 原会话 ID、轮次和助手文本 |
| `disconnect_model` | 无 | `disconnected=true`，清除连接和所有聊天上下文 |

编辑器使用可选布尔字段 `one_shot`，默认关闭。开启时仅允许 `turn=1` 且没有保存请求 ID。沿用连接检查、文本长度和应答关联校验。Sidecar 不读取、不推进任何会话，不占用会话名额，也不持久化。即使复用既有会话标识，模型也只接收系统说明和本次请求。

两种 ID 均为 32 位小写十六进制字符串。新建桌面会话使用持久标识，旧示例路由在本窗口映射到独立 ID。输入 1–3000 字符，回答 1–4096 字符，均拒绝纯空白。轮次从 1 开始，最多 1,000,000。单次连接最多 64 个对话。相同会话最近一轮原文重发复用原结果，其他乱序请求或失效连接返回 `session_expired`。模型失败返回 `model_unavailable`，不回显服务错误或正文。这两种业务错误均不破坏管道。主动保存的问答按请求 ID 跨重启去重。

## M2 本机只读工具

[文件引用和返回边界](../plan/release_1.0.0/m2.md)只用于当前巡检。目录返回 `DirectoryPage`，哈希比较返回 `HashResult`，片段抽读返回 `Snippet`。模型参数经 Pydantic 拒绝额外字段。服务内部保留原始相对路径，工具只接受当前巡检已返回的文件引用。三者都未注册为桌面命令。

## 会话与任务的新增边界（M4）

按[会话协议](../plan/release_1.0.0/skeleton.md)，Sidecar 会话服务向桌面提供 `ConversationSnapshot` 与有序 `Message`。任务服务提供 `DecisionPoint` 和 `RunSnapshot`。会话引用任务，任务引用发起消息，选择与审批使用不同命令和版本。普通问答无需任务记录。当前落地类型为 [HistoryPage 和 FileSnapshot](../../src/alder/contracts/filing.py)。新增命令和恢复规则以[M4 文件分支](../plan/release_1.0.0/m4-filing.md)为准。

## 核心契约与计划中的消费者

| 契约 | 作用 | 生产者 | 消费者 | 重点不变量 |
| --- | --- | --- | --- | --- |
| `FileCard` | 单个文件的结构化抽读摘要 | Agent Runtime 只读抽读工具 | Agent 上下文工作记忆、前端详情抽屉 | 必须记录源文件相对路径、内容 SHA-256、截断标记；禁止携带未截断的原始大文本 |
| `ChangePlan` / `ChangeOp` | Agent 提交给人工审批的变更提案 | Agent Runtime 规划终点 | 本机审批存储、桌面 Diff 审批页、Sandbox Executor | 每条 `ChangeOp` 必须绑定 `source_relpath`、`source_sha256`、`op_type`、`target_relpath`、`reason` 与 `risk_flags`；禁止包含绝对路径或越界相对路径 |
| `CheckpointState` | 任务在等待审批时的持久化快照 | `apps/sidecar/services` | 重启恢复流程、审批确认接口 | 记录 `run_id`、`plan_version`、状态机当前态与乐观锁版本，防止旧页面重复提交 |
| `UndoLog` | 事务提交前落盘的预写撤销日志 | `src/alder/executor` | 回滚执行器、前端历史操作页 | 每条实际执行的移动/重命名必须记录提交前后的完整路径与校验哈希；仅允许逆序回滚并校验当前状态未被外部篡改 |
| `EvalReport` | 单次沙箱 Eval 的结构化指标输出 | `evals` | 本地 CLI 汇总、后续桌面 Eval 对比页 | 必须同时输出目录树准确率、安全零违规率、步数、失败恢复次数、裁剪前后 Token 消耗与模型/Prompt 版本标识 |

## 后续版本的接口边界

[个人记忆](../plan/release_1.1.0/README.md)需要适用范围和确认记录。[自定义技能与 MCP](../plan/release_1.2.0/README.md)需要来源、能力清单与调用授权。[系统集成](../plan/release_1.3.0/README.md)沿用已有任务 ID 和审批版本。[建议](../plan/release_1.4.0/README.md)与[工作续接](../plan/release_1.5.0/README.md)分别记录触发条件和证据来源。以上均为规划，不扩充首版文件任务的枚举。

## 契约变更核对顺序

1. 先更新 `src/alder/contracts/` 或 `apps/sidecar/protocol.py` 与本页索引，再同步前后端类型定义与测试夹具。
2. 任何破坏 `ChangePlan` 或 `UndoLog` 兼容性的修改，先按[风险区清单](../boundaries/zones.md)判定是否命中 RZ-2 / RZ-3。

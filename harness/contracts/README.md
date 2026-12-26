# 接口与交换格式

改字段前核对[Python 契约](../../src/alder/contracts/)、[桌面 IPC](../../apps/web/src/core/ipc/)、已保存数据和测试夹具。LangChain 消息和 LangGraph 快照留在适配层。

| 要查什么 | 契约与实现边界 |
| --- | --- |
| 项目与文件 | [工作站注册](workspace.md)已支持只读接入。[项目写回与恢复](project-files.md)仍在规划中 |
| 记忆与身份 | [建议、冲突和确认](memory.md) · [项目隔离与旧数据迁移](../plan/release_1.1.0/README.md) |
| 模型选择 | [目录、能力、选择版本和回执](model-gateway.md)中的目录、单轮选择与回执已接入聊天 |
| 本轮模型输入 | [资料改选与问题失效](context-guidance.md) · [窗口选择](../architecture/context-engineering.md) · [预算、缓存与续接](model-gateway.md)均为规划 |
| 研究与任务 | 当前用 [M4 任务协议](../plan/release_1.0.0/m4-tasks.md)。[证据与报告](research.md)、[方法包与质量检查](skill-workflow.md)见设计稿 |
| 文件审批与撤销 | [字段说明](../plan/release_1.0.0/contracts.md) · [桌面类型](../../apps/web/src/core/types/organizing.ts) · [审批示例](../plan/release_1.0.0/m1.md) · [Sandbox 授权与恢复](sandbox.md) |

## 当前 IPC v1

React 通过 `invoke("health")` 调用 Rust，不接收程序路径、脚本或任意命令。Rust 串行写入 Python 的 stdin，按请求 ID 分发乱序响应，每条 JSON 以换行结束，含换行上限 256 KiB。示例中第一行为请求，第二行为 stdout 响应。

```jsonl
{"protocol":1,"id":1,"command":"health"}
{"protocol":1,"id":1,"result":{"status":"ok","version":"1.1.0","database_backend":"sqlite"}}
```

[协议模型](../../apps/sidecar/protocol.py) 禁止未知字段、非法版本和非正整数 ID。输入非法时返回 `invalid_request`，不回显输入。超长时返回 `frame_too_large` 并退出。SQLite 探针失败返回 `unavailable`。[Rust](../../apps/web/src-tauri/src/sidecar.rs) 仅接收编号、版本和结果匹配的响应，60 秒超时或协议异常后关闭子进程，下一次显式请求才新建。仅允许协议帧写 stdout。UI 语言与外观偏好只保存在本机 WebView，不改变协议字段或错误码。

`inspect_sample` 与 `health` 共用封闭的请求格式，不接受目标、目录或任何扩展字段。返回四项合成文件名、抽读证据、重复标记和工具调用数。Rust 逐项核对命令、ID、名称和数量。`choose_folder_label` 只在 macOS 选择并回显末级名称，不签发授权，也不进入 Python。

## M5 会话名称与完整删除（v1.1.0）

[桌面端](../../apps/web/src/core/ipc/filing.ts)仅对已有保存记录的会话调用 `rename_conversation`。请求与成功回执均为 [ConversationTitle](../../src/alder/contracts/filing.py)，含 `conversation_id` 和 `title`。名称去掉首尾空白后限 1 至 80 个 Unicode 码点，拒绝控制字符和换行。Rust 校验返回的会话 ID 与名称，失败时界面保留原名称。

[历史存储](../../src/alder/storage/history.py)在打开本机数据库时补建独立的 `conversation_titles` 表，按已有会话 ID 更新名称。`list_conversations` 的摘要增加可空字段 `title`，无自定义名称时沿用原有标题。改名不新增消息，不改变最近活动顺序。项目会话和演示会话的名称随已保存问答恢复。纯临时会话只更新窗口内状态。

**会话与工作站删除**　桌面已接入 `delete_conversation`（[filing.ts](../../apps/web/src/core/ipc/filing.ts)）与 `delete_workspace`（[workspaces.ts](../../apps/web/src/core/ipc/workspaces.ts)），均需用户弹窗确认并校验返回 ID 一致。`delete_conversation` 拒绝删除存在活动文件任务的会话，否则清除本机 SQLite 消息与标题记录。`delete_workspace` 在同一 SQLite 事务中级联清理工作站、下属 `local_projects`、`deleted_project_requests`、`memory_confirmations`、`workspace` 与子 `project` 范围的 `preferences` 及 `workspace_search_access`，撤销内存令牌并递增 `context_epoch`。所有删除仅清理 ALDER 本机私有记录，**永不修改或删除用户磁盘文件**。详见[工作站契约](workspace.md)。

**桌面记录**　[前端](../../apps/web/src/core/ipc/desktop.ts)调用 [Tauri](../../apps/web/src-tauri/src/desktop_store.rs) 的 `load_desktop` 和 `save_desktop`，不经过模型或 Agent 工具。前者仅在无记录时返回空值。后者接收版本、上次修订号及[界面数据](../architecture/desktop-storage.md)，成功返回新修订号。固定文件上限 64 MiB。损坏、过大、版本未知或并发冲突时中止写入并显示告警，不接受路径参数。

## M3 文本会话与 M4 模型配置

M2.1 起，[原生配置管理](../../apps/web/src-tauri/src/profiles.rs)通过内部 `read_profile` 和 `write_profile` 访问 SQLite 的多条[非敏感配置](../../src/alder/contracts/settings.py)。`list_model_profiles` 返回全部公开配置。兼容命令 `get_model_profile` 仅读取首项，返回空值或 `provider / endpoint / model / has_key` 和可选的 `effort`。`set_model_effort` 核对服务商、地址和型号再更新默认值。两个操作均不访问钥匙串。`forget_model_profile(provider)` 仅清除指定服务商的配置和对应密钥，界面要求先断开。

旧版合并记录只通过用户点击 `import_model_profile` 导入。无已有配置时读取旧条目，校验后拆分，不连接服务商。钥匙串只保留密钥和接收端绑定摘要，摘要由服务商、地址及型号计算，不使用密钥。密钥操作被拒时回退配置。密钥状态只表示保存时的状态，重连时仍需复核钥匙串。

桌面 `test_connection` 接收服务商、地址、模型名和可选的 `api_key`、`use_saved`、`remember`。四家云端连接都必须有密钥并在每次连接时明确传入 `cloud_consent=true`。Rust 在转交请求前核对授权和地址，授权不写入钥匙串。使用已有密钥时，三项配置必须完全一致且不能另传密钥，否则拒绝。显式保存只在探针通过后执行。配置失配返回 `profile_changed`，钥匙串错误返回 `credential_unavailable`。写入失败时断开，不改用明文存储。

[会话请求](../../apps/sidecar/protocol.py)按 `command` 区分载荷，未声明字段被拒绝。[会话服务](../../apps/sidecar/services/conversations.py)按管道隔离。详细调用过程见[本机纯文本会话](../plan/release_1.0.0/m3-chat.md)。

| 命令 | 请求载荷 | 成功应答 |
| --- | --- | --- |
| `test_connection` | `provider`、`endpoint`、`model` 和可选 `api_key`，通过私有管道交给 Sidecar。默认限回环地址，四家云端服务各自只允许[指定 HTTPS 端点](../../src/alder/contracts/settings.py)并要求密钥 | 固定探针成功后返回新 `session` |
| `list_models` | `session`，仅限指定的已授权云端或本机连接 | `session`、`revision`、`ttl` 和文本模型列表 |
| `send_message` | `session`、`conversation_id`、`turn`、`text`，可选 `max_tokens`（256–16,384，默认 8,192）；选择保存另带 `request_id`，编辑器单次调用使用 `one_shot=true`，项目聊天可带 `memory` 绑定。普通与项目聊天可带 `selection` | 流式阶段推送 `chunk` / `thinking` / `step` 帧（经 Tauri `Channel<StreamEvent>`），结束返回原会话 ID、轮次、助手文本和可选 `receipt`、`timing` |
| `suggest_memory` | [轮次引用或规则演示](memory.md)，含请求标识、项目、父工作站和修订 | 返回同一请求和项目范围、来源引擎与 0–3 条建议 |
| `disconnect_provider` | `session`，桌面通过 `disconnect_model({payload: {session}})` 调用 | `disconnected=true`，仅清除此连接的临时上下文 |
| `disconnect_model` | 无参数的兼容命令 | `disconnected=true`，断开全部连接 |

[回复计时](../../src/alder/contracts/model_options.py)的 `completed_at_ms` 是完成时刻的 Unix 毫秒数，`elapsed_ms` 用单调时钟测量上下文组装至获得回复的耗时，同时可记录 `truncated`、`truncated_in_thought` 与本轮生效的 `max_tokens`。单次编辑器请求不计时。仅在用户选择保存问答时将时间与回答一起写入 SQLite。重试已完成的请求复用原时间，兼容缺少计时的旧消息。

**流式推送与思考隐私**　普通与项目聊天通过 Sidecar 流式 NDJSON 帧（`StreamChunk`、`StreamThinking`、`StreamStep`）与 Tauri 2 `Channel<StreamEvent>` 实时推送，并按帧重置空闲超时。流式回复与思考文本经过滑动窗口密钥防泄露检测。思考过程原文仅用于当前界面实时展示时间线，**归档（`desktop.json`）与 SQLite 均不落盘，也不回灌后续模型历史**。交互式对话不注入 ALDER 助手人设 `SystemMessage`，多轮历史以原生 user/assistant 消息对发送，参考资料用中立 `<references>` 附于当轮用户消息。

编辑器使用可选布尔字段 `one_shot`，默认关闭。开启时仅允许 `turn=1` 且没有保存请求 ID。沿用连接检查、文本长度和应答关联校验。Sidecar 不读取、不推进任何会话，不占用会话名额，也不持久化。即使复用既有会话标识，单次内部调用也只接收对应任务指令和本次请求。

两种 ID 均为 32 位小写十六进制字符串。新建桌面会话使用持久标识，旧示例路由在本窗口映射到独立 ID。输入 1–12,000 字符，回答 1–24,576 字符，均拒绝纯空白。轮次从 1 开始，最多 1,000,000。同一会话串行，最多两路聊天并行。保留最多 64 个活动会话缓存，可回收空闲项。传入 `review` 的会话从本次核验的上下文重建。相同会话最近一轮原文重发复用原结果，其他乱序请求或失效连接返回 `session_expired`。模型失败返回 `model_unavailable`，不回显服务错误或正文。这两种业务错误均不破坏管道。主动保存的问答按请求 ID 跨重启去重。

[工作站请求](workspace.md)使用 `desk_action` 和 `send_message.review`，文件选择仅由原生宿主传递。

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

[项目成果](artifacts.md)按版本引用，导出与修改原件各自审批。[自定义技能与 MCP 候选](../plan/candidate_methods/README.md)需要来源、能力清单与调用授权。[系统集成](../plan/release_1.3.0/README.md)沿用已有任务 ID 和审批版本。[建议](../plan/release_1.4.0/README.md)与[工作续接](../plan/release_1.5.0/README.md)分别记录触发条件和证据来源。以上均为规划，不扩充首版文件任务的枚举。

## 契约变更核对顺序

1. 先更新 `src/alder/contracts/` 或 `apps/sidecar/protocol.py` 与本页索引，再同步前后端类型定义与测试夹具。
2. 任何破坏 `ChangePlan` 或 `UndoLog` 兼容性的修改，先按[风险区清单](../boundaries/zones.md)判定是否命中 RZ-2 / RZ-3。

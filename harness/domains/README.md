# 业务领域

ALDER 是本地优先的个人桌面智能助手。用户从自由会话开始。首个文件场景是整理，分为只读巡检、挂起审批、受控执行与按需撤销。后续只读查询和主动提醒各有自己的生命周期。

## 会话与引导

用户先问「票据怎么放好找」，再要求检查两个目录。前一问只产生消息，后面可以在同一个会话里分别启动两个任务。见[会话设计](../architecture/guided-conversation.md)。

- **Conversation / Message** 是一段连续交流及其中的单条消息。消息可以引用任务。打开会话不会启动任务。
- **DecisionPoint** 是某次只读任务需要用户选择方向的地方。选择只改变规划输入，不能代替权限或审批。

## 研究与工作空间

以下定义用于正式研究。当前[离线预览](../architecture/research-experience.md)的工作空间只在窗口内按项目分组报告。

- **Workspace / 工作空间** 管理持续研究的背景、会话和成果。临时模式关窗清空，本地模式关联用户选定的文件夹。把报告加入项目只建立受限引用。见[初始化与六个区域](../architecture/workspace.md)。
- **ProjectRootBinding / 项目根绑定** 记录服务端项目与目录的对应关系，访问与写入需另行核准。见[本地项目文件契约](../contracts/project-files.md)。
- **ProjectProfile / 项目背景** 记录用户确认的目标和约束。**项目记忆**只提供用户明确保存的默认值。**决策**是用户采纳过的取舍，**计划项**是待办，两者都不授予执行权。
- **ContextManifest / 本次参考清单** 记录一次请求实际选入的版本与理由。生成时和使用前均要核权。详见[项目上下文契约](../contracts/workspace.md)。
- **ResearchPreset** 是从已解析的 Skill 生成的引导视图，展示适用目标、下一步选择、步骤与结果样例。见 [ADR-0010](../decisions/0010-research-skills.md)。
- **Evidence / Claim / Artifact** 分别表示能定位的证据、可以核验的结论和用户拿到的成果。例子见[研究契约](../contracts/research.md)。

## 文件任务

| 术语 | 一句话含义 | 设计来源 |
| --- | --- | --- |
| `Sandbox` | 对当前任务和步骤的资源访问实施限制。应用策略、数据出站与操作系统隔离分阶段实施 | [架构](../architecture/sandbox.md) |
| `Capability` / `Grant` | 能力描述可做的动作，授权记录限定谁能对哪些资源以何种用途使用它。运行中的受限接口随步骤结束而失效 | [授权契约](../contracts/sandbox.md) |
| `SandboxRoot` | 用户显式授权的本地根目录，所有读取、规划和写入路径都必须严格落在其内部，拒绝跟随软链接 | [ADR-0001](../decisions/0001-local-first-and-read-write-isolation.md) · [风险区](../boundaries/zones.md) |
| `Run` / `RunTrace` | 会话中一次有明确目标和范围的工作及其逐步骤可观测轨迹（步数、工具入出参、上下文裁剪统计、耗时与 Token） | [1.0.0 计划](../plan/release_1.0.0/README.md) · [架构蓝图](../architecture/README.md) |
| `FileCard` | Agent 抽读单个文件后沉淀的结构化工作记忆卡片（路径、哈希、识别类别、关键摘要与提取字段），用于替代原始长文本进入后续上下文 | [项目背景](../plan/release_1.0.0/background.md) · [契约地图](../contracts/README.md) |
| `ChangePlan` / `ChangeOp` | Agent 只读巡检结束后产出的结构化变更计划与单条原子操作（如 `MOVE`、`RENAME`、`SKIP`、`FLAG_DUPLICATE`、`NEEDS_REVIEW`），是规划层与执行层的唯一交接契约 | [契约地图](../contracts/README.md) · [ADR-0001](../decisions/0001-local-first-and-read-write-isolation.md) |
| 审批断点 `CheckpointState` / HITL | 任务生成 `ChangePlan` 后持久化状态到数据库并暂停执行的挂起点；只有经人工在界面审阅 Diff 并显式批准后，才能恢复进入执行阶段 | [1.0.0 计划](../plan/release_1.0.0/README.md) · [风险区](../boundaries/zones.md) |
| `Transaction` / `UndoLog` | 确定性沙箱执行器提交一组已批准 `ChangeOp` 的事务记录及预写撤销日志（WAL），支持逆序撤销，遇到状态不明或外部修改时停止并保留现场 | [ADR-0001](../decisions/0001-local-first-and-read-write-isolation.md) · [黄金原则](../quality/principles.md) |
| `SandboxEval` / `EvalScenario` | ALDER 自身的自动化沙箱评测套件与单个隔离目录测试场景，通过克隆脏目录并对最终文件系统状态与安全红线做确定性断言来量化 Agent 改动效果 | [项目背景](../plan/release_1.0.0/background.md) · [1.0.0 计划](../plan/release_1.0.0/README.md) |

## 跨版本概念

- **图快照**由 LangGraph 保存，用于恢复一次运行。业务审批由 ALDER 记录。两者的区别见[中断与恢复](../plan/release_1.0.0/runtime-and-safety.md)。
- **个人记忆**是用户确认且有适用范围的偏好。一次任务的文件摘要不会自动成为记忆。见[1.1.0](../plan/release_1.1.0/README.md)。
- **Skill** 是版本化的领域方法。**Workflow** 规定允许的步骤、分支与停止条件。**Tool** 执行有参数和权限约束的单项操作。见[研究方法](../architecture/skill-workflow.md)。
- **Validator** 按确定性规则复算和检查引用。**LLM Judge** 是可选的模型评审，检查结论是否超出证据。见[质量契约](../contracts/skill-workflow.md)。
- **MCP 客户端**连接已授权的外部工具服务，与自定义 Skill 分别管理。见[1.2.0](../plan/release_1.2.0/README.md)。
- **主动建议**由明确订阅触发，接受后才发起任务。见[1.4.0](../plan/release_1.4.0/README.md)。
- **工作上下文**是基于当前授权重新检索的任务与来源摘要。见[1.5.0](../plan/release_1.5.0/README.md)。

各项能力的当前交付状态见[版本计划](../plan/README.md)。

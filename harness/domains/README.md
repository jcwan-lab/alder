# 业务领域

[当前项目管家设计](../plan/README.md)中，会话由用户主动发起，常驻工作流由已授权的事件触发。两者共享项目事项与 Session，分别使用[模式默认模型](../plan/model-defaults.md)。下文记录存量实现与候选概念。

[工作站双路径](../decisions/0021-workspace-origins.md)中，目录工作站与空白工作站统一使用「项目」（Project）承载多段会话。Run 指一次可跟踪执行。工作结果保留在会话和工作流中。记忆只保留另行确认的内容。[旧版成果数据](../contracts/artifacts.md)仅用于存量保留。

**流式响应与思考时间线（StreamEvent / Thinking Timeline）**指模型回复按 `chunk`（正文）、`thinking`（思考过程）与 `step`（检索/推理步骤）三轨实时推送至界面。思考原文属于临时展示数据，不持久化到本机数据库，也不回灌后续对话历史。**输出上限（`max_tokens`）**由用户在 `[256, 16384]` 内配置，超限时区分正文截断与思考耗尽截断。

**记忆**按用途分为工作、用户画像、项目、情景、程序性五层。候选是待核对的建议，确认后才允许长期复用。作用范围说明可在哪使用，不能代替资料授权。见[五层示例](../architecture/memory.md)与[记忆契约](../contracts/memory.md)。

**语义分类**用模型判断用户原话表示目标、背景、偏好还是临时要求。**语义去重**核对不同说法是否描述同一事实。**冲突**指同一范围、对象和时期的值不兼容。职责与示例见 [Memory Service](../architecture/memory-service.md)。

**云端会话状态**使后续请求可以引用先前轮次。**前缀缓存**复用一段相同输入的计算。**压缩**用较短表示延续旧上下文。三者均不产生已确认的长期记忆。见[输入覆盖示例](../architecture/model-gateway.md)。

**上下文工程**决定模型在某一次调用中能看到什么。**滑动窗口**取最近能连续放下的完整交互，**Token 预算**限定它们与其他输入可占用的容量，**上下文清单**说明每段内容的来源与去留。见[动态窗口算例](../architecture/context-engineering.md)。

[通用个人助手](../decisions/0019-general-assistant.md)从自由会话开始。**个人工作站**组织长期背景、协作偏好和多个项目。**项目**围绕具体目标组织会话、资料与成果。文件夹可选，代码和文档可共存。**最近**按活动时间列出会话，不改变项目归属。

## 会话与引导

用户先问「票据怎么放好找」，再要求检查两个目录。前一问只产生消息，后面可以在同一个会话里分别启动两个任务。见[会话设计](../architecture/guided-conversation.md)。

- **Conversation / Message** 是一段连续交流及其中的单条消息。消息可以引用任务。打开会话不会启动任务。
- **DecisionPoint** 是某次只读任务需要用户选择方向的地方。选择只改变规划输入，不能代替权限或审批。

## 研究与工作空间

以下包含[旧研究预览](../architecture/research-experience.md)及后续研究规划。当前工作站身份与授权见[项目契约](../contracts/workspace.md)。

- **Workspace / 工作空间** 在当前注册接口中对应工作站。两种创建来源均可持久保存，临时会话独立控制。把旧报告加入项目只建立受限引用。见[工作站交互](../architecture/workspace.md)。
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
| `Run` / `RunTrace` | 会话中一次有明确目标和范围的工作及其逐步骤可观测轨迹（步数、工具入出参、上下文裁剪统计、耗时与 Token） | [存量实现与验证](../workflows/baseline/README.md) · [架构蓝图](../architecture/README.md) |
| `FileCard` | Agent 抽读单个文件后沉淀的结构化工作记忆卡片（路径、哈希、识别类别、关键摘要与提取字段），用于替代原始长文本进入后续上下文 | [项目背景](../workflows/baseline/background.md) · [契约地图](../contracts/README.md) |
| `ChangePlan` / `ChangeOp` | Agent 只读巡检结束后产出的结构化变更计划与单条原子操作（如 `MOVE`、`RENAME`、`SKIP`、`FLAG_DUPLICATE`、`NEEDS_REVIEW`），是规划层与执行层的唯一交接契约 | [契约地图](../contracts/README.md) · [ADR-0001](../decisions/0001-local-first-and-read-write-isolation.md) |
| 审批断点 `CheckpointState` / HITL | 任务生成 `ChangePlan` 后持久化状态到数据库并暂停执行的挂起点；只有经人工在界面审阅 Diff 并显式批准后，才能恢复进入执行阶段 | [存量实现与验证](../workflows/baseline/README.md) · [风险区](../boundaries/zones.md) |
| `Transaction` / `UndoLog` | 确定性沙箱执行器提交一组已批准 `ChangeOp` 的事务记录及预写撤销日志（WAL），支持逆序撤销，遇到状态不明或外部修改时停止并保留现场 | [ADR-0001](../decisions/0001-local-first-and-read-write-isolation.md) · [黄金原则](../quality/principles.md) |
| `SandboxEval` / `EvalScenario` | ALDER 自身的自动化沙箱评测套件与单个隔离目录测试场景，通过克隆脏目录并对最终文件系统状态与安全红线做确定性断言来量化 Agent 改动效果 | [项目背景](../workflows/baseline/background.md) · [存量实现与验证](../workflows/baseline/README.md) |

## 跨版本概念

- **图快照**由 LangGraph 保存，用于恢复一次运行。业务审批由 ALDER 记录。两者的区别见[中断与恢复](../workflows/baseline/runtime-and-safety.md)。
- **个人记忆**是用户确认且有适用范围的偏好。一次任务的文件摘要不会自动成为记忆。见[旧版工作站验收](../workflows/baseline/acceptance.md)。
- **Skill** 是版本化的领域方法。**Workflow** 规定允许的步骤、分支与停止条件。**Tool** 执行有参数和权限约束的单项操作。见[会话内方法选择](../architecture/skill-workflow.md)。
- **Validator** 按确定性规则复算和检查引用。**LLM Judge** 是可选的模型评审，检查结论是否超出证据。见[质量契约](../contracts/skill-workflow.md)。
- **MCP 客户端**连接已授权的外部工具服务，与自定义 Skill 分别管理。见[方法与工具参考](../architecture/skill-workflow.md)。
- **常驻工作流**可从获准的[飞书消息](../plan/guides/feishu.md)手动创建，也可按聊天开启自动创建。
- **[工作 Session](../architecture/workflow-session.md)** 记录一个项目事项的修订与依据。默认会话可展开，选定快照可用于外部交接。

各项能力的当前交付状态见[版本计划](../plan/README.md)。

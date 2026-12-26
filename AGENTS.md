# ALDER · Agent 工作指南

按当前问题选一个入口。跨模块改动，先找调用双方，再查契约和验证方法。

## 本机运行与沙箱范围

ALDER 是本地优先的个人桌面智能助手，采用 Tauri 2 承载 React，Python Sidecar 通过私有管道处理任务。处理用户文件时仅在用户显式授权的 `SandboxRoot` 目录内工作。任何 Agent 运行时工具都不允许直接执行磁盘写操作、访问 `SandboxRoot` 之外的路径，或静默上传本地文件内容到除用户明确授权的模型端点外的外部服务。核心原则见[首份架构决策](harness/decisions/0001-local-first-and-read-write-isolation.md)。

当前基线为已发布的 **`v1.1.0`（个人工作站与项目协作）**，下一步主线为 [1.2.0 项目成果与受控变更](harness/plan/release_1.2.0/README.md)。以[自由会话和个人工作站](harness/architecture/workspace.md)为主入口（按 [ADR-0020](harness/decisions/0020-workspace-first.md) / [ADR-0021](harness/decisions/0021-workspace-origins.md)，已有目录与空白共创共用 `Station → Project → Conversation` 模型，界面统一以「项目」组织会话）。日常交互对话**不注入 ALDER 助手人设 System Prompt**，保持原生模型能力；支持本机与四家云端模型（Gemini / OpenAI / DeepSeek / Claude）的端到端流式回答、实时思考时间线（思考原文不落盘、不回灌历史）、会话内动态思考档位、用户可配输出 Token 上限、分层记忆确认，以及会话/项目/工作站级联删除（不触碰用户磁盘文件）。界面默认英文，可切换简体中文，新增文案需同时提供两种语言。原 [1.0.0](harness/plan/release_1.0.0/README.md) 的只读工具、沙箱执行器与存量文件审批（[M4](harness/plan/release_1.0.0/m4-filing.md)）继续保留为安全基线与回归；展开 [Agent Runtime、Agent Loop 与工具](harness/architecture/agent-runtime.md) 查看分层。按 [ADR-0002](harness/decisions/0002-personal-desktop-assistant.md) 复用一个任务服务，按 [ADR-0003](harness/decisions/0003-langchain-langgraph.md) 使用 LangChain 与 LangGraph，按 [ADR-0004](harness/decisions/0004-desktop-sidecar.md) 维持桌面私有管道架构。记忆、Skill、MCP、桌面通知和图恢复都不能代替用户对当前文件计划的批准。

## 写 Markdown 时，先考虑读者

**文档写给接手这项工作的人，需要降低文档的信息密度**

- 开头先回答读者最关心的问题：现在能做什么、该选哪个方案，或在哪一步需要停下来。随后再展开理由和实现细节。
- 用能说明内容的小标题。一段讲清一件事，操作按先后顺序写，命令旁给出预期结果。
- 首次出现的项目术语用一句话解释。状态机、数据契约等复杂概念，先举一个能走通的例子，再列字段与边界情况。
- 表格用于查找和比较。如果每个单元格都需要一段解释，就按主题拆成小节。完整约束留在所属文档，入口只给路径。
- 交付前以接手者的身份读一遍：只看标题能找到问题吗？照着步骤知道做到哪里算成功吗？涉及风险时能找到谁来批准吗？

## 理解需求与设计

- **[Python 核心](src/alder/)**：改图执行、决策、模型适配、工具或文件事务时从这里读。导入用 `alder.*`。跨进程入口和业务编排在 [Sidecar](apps/sidecar/)。依赖方向见[目录决策](harness/decisions/0008-python-source-layout.md)。
- **[产品评测](evals/)**：改合成票据、沙箱场景或评分器时从这里读。开发助手自身的行为评测另见 [harness/evals](harness/evals/README.md)。

- **[版本计划](harness/plan/README.md)**：查版本范围与验收条件。每版的 `roadmap.md` 和 `learning.md` 按同一里程碑编号对应开发步骤与学习练习。跨会话开发时，也在这里查看或记录已完成项、关键决定和验证证据。**每完成一个用户可见的功能里程碑或阶段验收后，必须同步更新根目录 [README.md](README.md) 与 [README_zh.md](README_zh.md) 中的「Development Progress / 开发进度与当前能力」章节**，确保开源读者看到的进度与实际能力保持一致。
- **[业务领域](harness/domains/README.md)**：查 ALDER 专用术语（如 `SandboxRoot`、`FileCard`、`ChangePlan / ChangeOp`、`Checkpoint / HITL`、`Transaction / UndoLog`、`SandboxEval`）的准确含义及对应设计文档。
- **[代码地图](harness/architecture/README.md)**：查规划与已落地的模块边界、分层依赖方向，以及 Agent Runtime、MCP Client、Sandbox Executor 与 Eval Harness 之间的调用关系。
- **[接口与交换格式](harness/contracts/README.md)**：改字段或数据格式前，查会话、引导决策点、桌面 IPC 命令、Agent 工具 Schema、`ChangePlan`、Checkpoint 状态与 Eval 报告契约的定义位置及读写双方路径。
- **[架构决策](harness/decisions/README.md)**：查跨版本技术选型（ADR，如本地优先与读写隔离架构）的背景、备选方案、取舍理由与代价；需要替代既有方案时在这里新增记录。

## 实现与验证

- **[工程约定](harness/rules/engineering.md)**：写代码与评审的统一规范，涵盖 Python/TS 枚举与严格类型边界、单向分层、分模块配置，以及 ALDER 专属的 Agent 安全与上下文红线。
- **[RZ 分级](harness/boundaries/README.md)**：动手前评估改动风险等级（RZ-0 至 RZ-3）与对应人工检查点，明确哪些变更需要维护者评审（RZ-2）或事前方案与执行授权（RZ-3）。
- **[验证指南](harness/workflows/verification.md)**：按改动层（文档路由、Runtime、Sidecar、Tauri、沙箱执行器、Eval）选择本地验证命令与必走联调路径，并说明交付时需附带的验证证据。
- **[自动检查](harness/hooks/README.md)**：确认哪些检查由 CI 或本地命令自动触发（如文档路由校验与沙箱 Eval 回归），以及如何复跑和登记新的 Hook。

## 排障与维护

- **[运行手册](harness/runbooks/README.md)**：按故障现象定位问题（桌面应用启动、MCP 子进程连接、沙箱权限拦截或回滚恢复异常）。
- **[质量巡检](harness/quality/README.md)**：审查代码或文档漂移、执行巡检规程、跟进技术债记录与核对黄金原则，并查看当前自动化测试证据。
- **[Coding Agent 行为评测](harness/evals/README.md)**：调整仓库文档路由、规则或技能后，用标准复跑样例验证协作 Coding Agent 是否找对资料并遵守约束（区别于 ALDER 文件整理任务的沙箱 Eval）。

新增一级目录时，在这里补一条“什么时候读”的路由。

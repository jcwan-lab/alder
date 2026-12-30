# ALDER 架构与代码地图

**[项目管家](../plan/README.md)**　1.0.1 M1 已移除工作站入口并建立项目主会话。后续由[统一管家 Agent](../decisions/0029-project-coordinator.md)在每个项目的唯一主会话协调独立事项。先读[两种默认模型](../plan/model-defaults.md)和[工作流 Session](workflow-session.md)。迁移时参照[现有工作站实现](workspace.md)。

**先看要改的行为。** [桌面模块表](desktop-modules.md)给出从界面到 Python 的实际文件路径。[版本计划](../plan/README.md)说明已交付范围和下一步，[验证指南](../workflows/verification.md)记录实测结果。

**长会话何时压缩**　[上下文设计](context-engineering.md)说明触发与回退，[网关](model-gateway.md)区分厂商协议，[ADR-0024](../decisions/0024-context-compaction.md)记录选型和边界。

## 当前怎么运行

React 在 Tauri 窗口内运行。Rust 负责原生选择器、钥匙串和 Python 子进程。Sidecar 是随应用打包的 Python 后台，通过私有标准输入输出管道收发请求，不开放业务监听端口。

| 入口 | 职责 |
| --- | --- |
| [React](../../apps/web/src/) | 会话、工作站、项目、研究和确认界面 |
| [Tauri](../../apps/web/src-tauri/src/) | 具名命令、原生权限、进程生命周期与应答核对 |
| [Sidecar](../../apps/sidecar/) | 校验请求、核对归属、调度任务和协调存储 |
| [Python 核心](../../src/alder/) | 决策、运行保障、上下文、模型、只读工具与受控执行 |
| [产品评测](../../evals/) | 合成样本与沙箱评测，区别于[开发助手评测](../evals/README.md) |

[Python 核心包](../decisions/0008-python-source-layout.md)可以独立安装，不反向导入桌面或评测入口。构建与自检见[开发指南](../../dev/README.md)和[桌面进程决策](../decisions/0004-desktop-sidecar.md)。

## 从用户操作找设计

| 要解决的问题 | 先看交互或职责 | 再查接口与约束 |
| --- | --- | --- |
| 页面怎样定位会话、任务和待办 | [页面路由](desktop-navigation.md) | [桌面 IPC](../contracts/README.md) |
| 什么时候追问、改选或暂缓 | [引导式会话](guided-conversation.md) | [本次参考与问题版本](../contracts/context-guidance.md) |
| 工作站、项目、资料如何关联 | [工作空间](workspace.md) · [重启恢复与迁移](desktop-storage.md) | [项目上下文](../contracts/workspace.md) · [初始化与写回](../contracts/project-files.md) |
| 谁决定调用哪个工具，怎样防止误查 | [统一 Tool Calling 与 Agent Loop](tool-calling.md) · [运行边界](agent-runtime.md) | [工具注册与消息契约](../contracts/tool-calling.md) · [ADR-0023](../decisions/0023-conversation-tool-calling.md) |
| 工作流如何进入会话，旧数据如何保留 | [工作流与会话](workflow-session.md) · [模块职责](desktop-modules.md) | [旧版成果数据保留规则](../contracts/artifacts.md) |
| 如何从表格得到可核对的报告 | [研究体验](research-experience.md) · [研究执行](research-runtime.md) | [引导、数据与证据](../contracts/research.md) |
| 预置方法与评审如何扩展（暂缓） | [Skill、Workflow 与 Judge](skill-workflow.md) | [研究 MVP 验收](../workflows/baseline/evaluation.md) |
| 记忆何时提取、确认和使用 | [五层记忆](memory.md) · [提取服务](memory-service.md) | [记忆契约](../contracts/memory.md) |
| 如何发现模型、切换思考程度或启用加速 | [输入框菜单](desktop-navigation.md) · [厂商与能力](model-providers.md) | [目录与单轮配置](../contracts/model-gateway.md) |
| 如何计算输入预算、处理续接和缓存 | [上下文工程](context-engineering.md) · [模型网关](model-gateway.md) | [输入覆盖和计量](../contracts/model-gateway.md) |
| 谁执行图、恢复任务和访问文件 | [运行时与决策循环](agent-runtime.md) · [Sandbox](sandbox.md) | [授权与撤权](../contracts/sandbox.md) |

## 三条容易混淆的边界

- 普通聊天使用已连接的本机或云端模型。连接模型不会启动研究。已移除预置研究入口，历史报告可回看。公开检索和研究复核留在暂缓的[旧版研究评测](../workflows/baseline/evaluation.md)推进。
- 登记工作站与保存项目设置不会授权读取其他资料、发给模型或写回文件。项目会话按[本机保存设置](desktop-storage.md)恢复。
- 文件任务中，Agent 和工具只读。变更计划挂起后展示差异，服务核对用户批准的具体版本，图外执行器先写撤销日志再移动文件。恢复任务、选择记忆或打开通知均不授予写权限。见[读写隔离](../decisions/0001-local-first-and-read-write-isolation.md)。

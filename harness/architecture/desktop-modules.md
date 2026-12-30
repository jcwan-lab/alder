# 桌面功能对应哪些源码

改页面先看 [React 路由](../../apps/web/src/app/navigation/router.tsx)和[路径定义](../../apps/web/src/app/navigation/paths.ts)。改跨进程行为沿下表查到业务服务，再核对[协议](../contracts/README.md)。产品入口与返回行为见[导航表](desktop-navigation.md)。

## 一次请求怎么走

以启动时的健康检查为例。浏览器预览跳过原生调用，桌面由 [Workspace](../../apps/web/src/app/Workspace.tsx) 通过 [IPC 客户端](../../apps/web/src/core/ipc/client.ts) 调用 `health`。它只验证进程与内存 SQLite，不连接模型，也不验证用户目录或磁盘数据库可写。

1. [Rust 入口](../../apps/web/src-tauri/src/main.rs)注册具名命令。[业务命令](../../apps/web/src-tauri/src/commands.rs)和[模型配置](../../apps/web/src-tauri/src/profiles.rs)处理对应请求。
2. [进程管理](../../apps/web/src-tauri/src/sidecar.rs)从固定位置启动或复用一个后台。[管道传输](../../apps/web/src-tauri/src/sidecar/transport.rs)按编号关联应答，退出时回收进程。
3. [Python 入口](../../apps/sidecar/__main__.py)按[协议](../../apps/sidecar/protocol.py)校验并分发。Rust 核对应答类型、版本和标识，界面展示结果或重试入口。

打包时 [sidecar.sh](../../dev/sidecar.sh) 生成宿主架构可执行文件，由 [Tauri 配置](../../apps/web/src-tauri/tauri.conf.json)随应用分发。回归见[管道测试](../../tests/test_sidecar.py)和[架构边界测试](../../tests/test_architecture_boundaries.py)。

## 当前功能入口

| 行为 | 页面与状态 | IPC 客户端 | Python 服务 |
| --- | --- | --- | --- |
| 配置模型、发送和断开 | [模型设置](../../apps/web/src/features/settings/ModelSettings.tsx) · [会话连接](../../apps/web/src/app/useLocalModel.ts) | [chat.ts](../../apps/web/src/core/ipc/chat.ts) | [conversations.py](../../apps/sidecar/services/conversations.py) |
| 会话内模型选择 | [会话菜单](../../apps/web/src/features/workbench/ModelPicker.tsx) · [目录与选择](../../apps/web/src/app/useModelChoices.ts) | [chat.ts](../../apps/web/src/core/ipc/chat.ts) | [会话校验](../../apps/sidecar/services/conversations.py) · [能力映射](../../src/alder/models/catalog.py) |
| 选填项目目录 | [文件夹检查](../../apps/web/src/features/workspaces/FolderSetup.tsx) | [workspaces.ts](../../apps/web/src/core/ipc/workspaces.ts) | [workspaces.py](../../apps/sidecar/services/workspaces.py) |
| 创建项目、编辑设置 | [命名](../../apps/web/src/features/workspaces/NewProjectDialog.tsx) · [设置](../../apps/web/src/features/workspaces/ProjectWizard.tsx) · [编辑器](../../apps/web/src/features/workspaces/ProjectEditor.tsx) | [projects.ts](../../apps/web/src/core/ipc/projects.ts) | [任务服务](../../apps/sidecar/services/tasks.py) → [项目存储](../../src/alder/storage/projects.py) |
| 回复后提取、核对和确认记忆 | [本轮建议](../../apps/web/src/app/useMemoryHints.ts) · [确认行](../../apps/web/src/features/memory/MemoryHint.tsx) | [projects.ts](../../apps/web/src/core/ipc/projects.ts) | [建议](../../apps/sidecar/services/memory.py) · [预览与确认](../../apps/sidecar/services/projects.py) |
| 保存或撤回研究设置 | [偏好管理](../../apps/web/src/features/settings/preferences/) | [preferences.ts](../../apps/web/src/core/ipc/preferences.ts) | [preferences.py](../../apps/sidecar/services/preferences.py) |
| 恢复和查看旧研究 | [历史报告](../../apps/web/src/features/history/HistoryView.tsx) · [进度卡](../../apps/web/src/features/research/ResearchTask.tsx) | [tasks.ts](../../apps/web/src/core/ipc/tasks.ts) | [任务服务](../../apps/sidecar/services/tasks.py) → [研究图](../../src/alder/agent_loop/workflows/research.py) |
| 处理存量文件审批与撤销 | [文件任务](../../apps/web/src/features/workbench/Filing.tsx) | [filing.ts](../../apps/web/src/core/ipc/filing.ts) | [文件分支](../../apps/sidecar/services/filing.py) → [业务断点](../../src/alder/storage/history.py) |

## 看代码时注意这些区别

- **桌面状态与项目资料。** `app/Workspace.tsx` 管理窗口状态和每个运行中研究的唯一订阅。[界面记录](../../apps/web/src/core/preview/desktop.ts)筛选允许保留的记录，经[桌面存储](desktop-storage.md)恢复。用户项目目录见[工作空间](workspace.md)。界面默认英文，新增文案同时提供简体中文。[语言](../../apps/web/src/core/locale.ts)与[外观](../../apps/web/src/app/AppearanceToggle.tsx)保存在 WebView。
- **预览与执行。** 浏览器使用[前端计算](../../apps/web/src/core/preview/research.ts)和[示例状态](../../apps/web/src/core/preview/workspace.ts)。桌面研究以[后台快照和事件](../workflows/baseline/m4-tasks.md)为准。聊天使用[文本适配器](../../src/alder/models/local_chat.py)，普通问答不启动巡检。
- **审批与落盘。** 客户端不能传入任意源路径或撤销日志。[服务](../workflows/baseline/m4-filing.md)核对目录、计划版本和执行权后，[校验器](../../src/alder/executor/verifier.py)复核目标与哈希，[执行器](../../src/alder/executor/engine.py)通过[撤销存储](../../src/alder/storage/undo_store.py)预写日志。图、模型和工具不能直接调用执行器。

## 规划中的扩展放在哪里

下表只标注扩展位置。具体文件随功能创建，避免把占位文件当成入口。

| 需求 | 计划落点与设计依据 |
| --- | --- |
| 项目与会话 | [项目管家](../plan/release_1.0.1/roadmap.md) 复用现有工具和项目会话，撤掉工作站父层 |
| 方法包、来源和研究核验 | 随包 `skills/` 存资源，核心 `skills/` 解析，`research/` 组织证据，`tools/` 采集与计算，`evaluation/` 复核。见[研究分层](research-runtime.md)与[方法包](skill-workflow.md) |
| 本次参考和模型适配 | [记忆服务](memory-service.md)筛选候选，[上下文工程](context-engineering.md)组织输入，[模型网关](model-gateway.md)适配端点 |
| 外部连接 | [飞书常驻](../plan/guides/feishu.md) 产生项目预演，[会话交接](workflow-session.md) 单独核对接收端 |
| 事项与续办 | [1.0.1](../plan/release_1.0.1/roadmap.md) 由 Sidecar 维护版本、状态和待投递记录 |

## 项目会话和工作流

- [输入框](../../apps/web/src/features/workbench/MessageComposer.tsx)处理本机进展命令和工作流引用。
- [会话结果](../../apps/web/src/features/workbench/ProjectResult.tsx)展示项目档案、任务进度和操作确认。
- [项目活动](../../apps/sidecar/services/project_activity.py)只从桌面归档读取任务关联。[工作流上下文](../../apps/sidecar/services/work_context.py)核对归属、授权和证据。

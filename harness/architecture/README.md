# ALDER 桌面架构与源码入口

**工作台以六类离线研究为主，也可单独连接本机文本模型。** [启动、自检与构建](../../dev/README.md) · [桌面进程](../decisions/0004-desktop-sidecar.md) · [各版计划](../plan/README.md)

**桌面离线研究已接入 [M4 只读任务服务](../plan/release_1.0.0/m4-tasks.md)。** 仅独立示例可主动保存。工作空间已支持模板、目录预览和临时项目会话。本地项目规划见[初始化与项目会话](workspace.md)、[文件与恢复](../contracts/project-files.md)、[上下文选择与失效](../contracts/workspace.md)及 [ADR-0013](../decisions/0013-local-projects.md)。从[用户如何选到结果](research-experience.md)开始，再看[研究图与证据](research-runtime.md)、[数据边界](../contracts/research.md)和[开发顺序](../plan/release_1.0.1/roadmap.md)。现有会话、任务服务和执行分层继续复用。

## 按改动选择源码入口

| 要改什么 | 从哪里开始 |
| --- | --- |
| 桌面界面、原生命令和子进程 | [apps/web](../../apps/web/) |
| Python 管道协议、授权、任务组装 | [apps/sidecar](../../apps/sidecar/) |
| 图执行、循环、模型、工具、契约与文件事务 | [src/alder](../../src/alder/)，以 `alder.*` 导入 |
| 合成样例与产品沙箱评测 | [evals](../../evals/)，评测 CLI 留到 M6 |

核心包可独立安装，不导入桌面和评测入口。参见[包边界与构建方式](../decisions/0008-python-source-layout.md)。

## 从会话进入本机文件工作

按 [ADR-0006](../decisions/0006-conversation-first.md)，M5 的桌面默认打开自由会话。用户先说想得到什么，再决定是否让助手看文件。

```text
React 会话 → Tauri 具名命令 → Sidecar 会话服务 → 同一 Agent Runtime
   ↑                          ├─ 回答或追问 → 消息，无需目录或 Skill
   │                          └─ 提议查看文件 → 用户授权并明确开始
   │                                              ↓
   └─ 任务卡片 ← 最新快照 ← 任务服务 ← 只读巡检、必要的选择与恢复
                              ├─ 清单或无变更结论 → 结束
                              └─ 提案 → 独立审批 → 执行器 → 回执
```

会话服务维护消息顺序，任务服务管理证据和执行。模型只能推荐下一步。M4 已支持按需保存独立合成示例。研究 MVP 将由内置 Skill 提供方法，继续使用同一任务服务。

## 开发工作台时从哪里开始

当前已接通 `health`、`inspect_sample` 和[本机纯文本聊天](../plan/release_1.0.0/m3-chat.md)。普通聊天不经文件决策图。合成巡检保留原演示。另有[问答历史与文件任务](../plan/release_1.0.0/m4-filing.md)，复用任务服务、只读调度器和 M1 执行器。

**读 Python 代码先看 [Agent Runtime、决策循环与工具](agent-runtime.md)。** 从一次合成任务的调用顺序入手，再对照框架源码。

| 要解决的问题 | 阅读入口 |
| --- | --- |
| 任务能访问哪些资源，重启后权限如何核对 | [Sandbox 架构](sandbox.md) · [授权契约](../contracts/sandbox.md) · [ADR-0011](../decisions/0011-sandbox-boundaries.md) |
| 研究方法怎样组织、调用工具和核验结论 | [Skill、Workflow、Tools 与 LLM Judge](skill-workflow.md) |
| 什么时候引导、展示 Skill 或暂停让用户选择 | [从一句话到结果](guided-conversation.md) |
| 页面、具名命令、服务和存储分别放在哪里 | [目标目录和调用双方](desktop-modules.md) |
| 新建、待审批、历史和通知怎样打开同一次任务 | [页面路由与状态恢复](desktop-navigation.md) · [ADR-0005](../decisions/0005-task-navigation.md) |
| 如何展示进度、文件证据、审批和撤销 | [首版 UI 交互与验收](../plan/release_1.0.0/ui-and-eval.md) |
| 怎样恢复配置和保护密钥 | [原生配置存储](../../apps/web/src-tauri/src/profiles.rs)与[桌面命令](../contracts/README.md)。只在明确测试时连接本机模型 |
| 如何读快照、接续事件、处理重复提交 | [M4 命令与数据边界](../plan/release_1.0.0/skeleton.md) |

## 先追踪一次健康检查

```text
React WebView
  └─ invoke("health") → Tauri Rust 命令
       └─ 固定路径启动或复用 alder-sidecar
            └─ stdin → Python 校验请求 → SQLite 内存查询
       ┌─ stdout ← JSON 应答
  ┌─ 校验协议版本、请求编号、应用版本与结果
React 显示连接状态或重试按钮
```

| 读代码顺序 | 责任 |
| --- | --- |
| [Workspace](../../apps/web/src/app/Workspace.tsx) → [IPC 客户端](../../apps/web/src/core/ipc/client.ts) | 首次挂载或手动重试时请求状态，浏览器预览禁用调用 |
| [Rust 入口](../../apps/web/src-tauri/src/main.rs) → [进程管理](../../apps/web/src-tauri/src/sidecar.rs) | 注册具名命令，复用一个子进程并按编号分发应答，超时清理，应用退出时关闭管道并等待回收 |
| [Python 入口](../../apps/sidecar/__main__.py) → [协议](../../apps/sidecar/protocol.py) | 有界读取，严格校验，执行 SQLite 内存探针并返回无敏感信息的结果 |
| [打包脚本](../../dev/sidecar.sh) → [Tauri 配置](../../apps/web/src-tauri/tauri.conf.json) | 将目标架构对应的 Python 可执行文件作为 externalBin 随应用分发 |
| [Rust 测试](../../apps/web/src-tauri/src/sidecar.rs) · [Python 测试](../../tests/test_sidecar.py) | 检查多次请求、非法消息以及 EOF 退出 |

IPC 是进程间通信。WebView 与 Rust 使用 Tauri 命令，Rust 与 Python 使用独立管道。发布构建从应用包加载静态资源。开发时 Vite 在回环地址提供界面资源。没有业务监听端口。健康检查不打开用户目录，也不验证磁盘数据库是否可写。

## 窗口与语言

[桌面侧栏](../../apps/web/src/app/Sidebar.tsx) 参考 CEDAR 的折叠导航、浅灰紫背景和靛蓝选中态。[界面文案](../../apps/web/src/core/locale.ts) 默认英文，简体中文可选。右上角[外观开关](../../apps/web/src/app/AppearanceToggle.tsx)可切换浅色与深色。WebView 只持久化语言与外观偏好，未保存的研究随本次会话清空。Python 管理主动保存的独立示例、问答及本机整理任务。

## 文件整理的业务边界

[M1 执行器](../plan/release_1.0.0/m1.md)与 [M2 只读工具](../plan/release_1.0.0/m2.md)已分别在合成目录验证。[M4 文件任务](../plan/release_1.0.0/m4-filing.md)已接入授权目录、审批和撤销。合成样例仍有独立的演示路径。文件规划已接入独立的[只读 Sandbox](sandbox.md)。

```text
桌面命令 → apps/sidecar/services → src/alder/agent_loop（决策图）
                 │                 ├─ src/alder/runtime（执行图）
                 │                 └─ src/alder/tools（仅接收 Reader）
                 ├─ src/alder/sandbox → 绑定任务和步骤，收回读取权限
                 ├─ src/alder/storage → SQLite 会话、任务、决策、审批、快照 (M4)
                 └─ 核对审批和执行权 → src/alder/executor (M1)
                                      └─ UndoStore → SQLite 撤销日志
```

- [共享契约](../../src/alder/contracts/) 只依赖基础库与 Pydantic。[前端类型](../../apps/web/src/core/types/) 描述可展示内容。禁止客户端把撤销日志或任意源路径当作授权传入。
- [决策循环](../../src/alder/agent_loop/)由服务注入只读能力。运行层、循环和工具均不能导入执行器。LangChain 提供工具，LangGraph 编排有界循环。图恢复不能产生执行权。
- [计划校验](../../src/alder/executor/verifier.py) 复核目标和哈希。[共享路径策略](../../src/alder/sandbox/policy.py)限定目录，[写入侧策略](../../src/alder/executor/sandbox.py)保留移动和清理。[执行器](../../src/alder/executor/engine.py) 通过协议依赖 [SQLiteUndoStore](../../src/alder/storage/undo_store.py)，模型和 UI 均无法直接写盘。
- [评测](../../evals/) 在 M6 使用合成目录验证计划、安全、撤销和模型消耗。真实文件操作另行授权。

## 后续版本怎样复用

| 版本 | 责任与降级方式 |
| --- | --- |
| 研究 MVP | 内置 Skill、本地项目、项目上下文、共享 Workflow、工具与规则校验、可选模型复核。禁网仍能分析已有获准资料 |
| 1.1.0 | Sidecar 按目录或项目检索已确认偏好，关闭后只采用当前要求 |
| 1.2.0 | 开放自定义 Skill 管理和本机 MCP Client。工具不可用时保留内置只读能力，外部进程与桌面协议分开 |
| 1.3.0 | Tauri 负责菜单栏、快捷键和通知。权限被拒时仍可手动打开主窗口 |
| 1.4.0 | 应用存活期间按授权监听，暂停后停止监听与排队。退出后不留下常驻服务 |
| 1.5.0 | 按授权续办历史任务，组合多个方法时共享总预算。用户确认后才保存个人 Skill |

见 [Agent 编排决定](../decisions/0003-langchain-langgraph.md) 与 [IPC 契约](../contracts/README.md)。

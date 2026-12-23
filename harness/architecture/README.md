# ALDER 桌面架构与源码入口

**现在可以启动本机桌面窗口，验证 React 到 Python 的双向通信。** [启动、自检与构建](../../dev/README.md) · [架构决定](../decisions/0004-desktop-sidecar.md) · [各版计划](../plan/README.md)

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

会话服务维护消息顺序，任务服务管理证据和执行。模型只能推荐下一步。两者共用本机 SQLite 和模型适配层。后续 Skill 为同一运行时补充工作步骤。

## 开发工作台时从哪里开始

当前桌面只接通 `health`。以下为已采纳、分阶段实施的设计。

| 要解决的问题 | 阅读入口 |
| --- | --- |
| 什么时候引导、展示 Skill 或暂停让用户选择 | [从一句话到结果](guided-conversation.md) |
| 页面、具名命令、服务和存储分别放在哪里 | [目标目录和调用双方](desktop-modules.md) |
| 新建、待审批、历史和通知怎样打开同一次任务 | [页面路由与状态恢复](desktop-navigation.md) · [ADR-0005](../decisions/0005-task-navigation.md) |
| 如何展示进度、文件证据、审批和撤销 | [首版 UI 交互与验收](../plan/release_1.0.0/ui-and-eval.md) |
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
| [App](../../apps/web/src/app/App.tsx) → [IPC 客户端](../../apps/web/src/core/ipc/client.ts) | 首次挂载或手动重试时请求状态，浏览器预览禁用调用 |
| [Rust 入口](../../apps/web/src-tauri/src/main.rs) → [进程管理](../../apps/web/src-tauri/src/sidecar.rs) | 注册唯一命令，串行复用子进程，超时清理，应用退出时关闭管道并等待回收 |
| [Python 入口](../../apps/sidecar/__main__.py) → [协议](../../apps/sidecar/protocol.py) | 有界读取，严格校验，执行 SQLite 内存探针并返回无敏感信息的结果 |
| [打包脚本](../../dev/sidecar.sh) → [Tauri 配置](../../apps/web/src-tauri/tauri.conf.json) | 将目标架构对应的 Python 可执行文件作为 externalBin 随应用分发 |
| [Rust 测试](../../apps/web/src-tauri/src/sidecar.rs) · [Python 测试](../../tests/test_sidecar.py) | 检查多次请求、非法消息以及 EOF 退出 |

IPC 是进程间通信。WebView 与 Rust 使用 Tauri 命令，Rust 与 Python 使用独立管道。发布构建从应用包加载静态资源。开发时 Vite 在回环地址提供界面资源。没有业务监听端口。健康检查不打开用户目录，也不验证磁盘数据库是否可写。

## 窗口与语言

[桌面侧栏](../../apps/web/src/app/Sidebar.tsx) 参考 CEDAR 的折叠导航、浅灰紫背景和靛蓝选中态。[界面文案](../../apps/web/src/core/locale.ts) 默认英文，简体中文可选。本机 WebView 只保存语言偏好，任务状态交给 Python 管理。

## 文件整理的业务边界

[M1 执行器](../plan/release_1.0.0/m1.md)与 [M2 只读工具](../plan/release_1.0.0/m2.md)已分别在合成目录验证。当前桌面没有文件操作命令。后续开发按[首版计划](../plan/release_1.0.0/roadmap.md)逐步接入。

```text
桌面命令 → apps/sidecar/services → packages/runtime (M2/M3)
                 │                 只读工具 → ChangePlan
                 ├─ packages/storage → SQLite 会话、任务、决策、审批、快照 (M4)
                 └─ 核对审批和执行权 → packages/executor (M1)
                                      └─ UndoStore → SQLite 撤销日志
```

- [共享契约](../../packages/contracts/) 只依赖基础库与 Pydantic。[前端类型](../../apps/web/src/core/types/) 描述可展示内容。禁止客户端把撤销日志或任意源路径当作授权传入。
- [运行时](../../packages/runtime/) 通过服务注入受限的只读接口，不能导入执行器。LangChain 提供工具，LangGraph 编排有界循环。图恢复不能产生执行权。
- [计划校验](../../packages/executor/verifier.py) 复核目标和哈希。[沙箱](../../packages/executor/sandbox.py) 限定目录。[执行器](../../packages/executor/engine.py) 通过协议依赖 [SQLiteUndoStore](../../packages/storage/undo_store.py)，模型和 UI 均无法直接写盘。
- [评测](../../packages/evals/) 在 M6 使用合成目录验证计划、安全、撤销和模型消耗。真实文件操作另行授权。

## 后续版本怎样复用

| 版本 | 责任与降级方式 |
| --- | --- |
| 1.1.0 | Sidecar 按目录检索已确认偏好，关闭后只采用当前要求 |
| 1.2.0 | Python 管理 Skills 和 MCP Client。工具不可用时保留内置只读能力，外部进程与桌面协议分开 |
| 1.3.0 | Tauri 负责菜单栏、快捷键和通知。权限被拒时仍可手动打开主窗口 |
| 1.4.0 | 应用存活期间按授权监听，暂停后停止监听与排队。退出后不留下常驻服务 |
| 1.5.0 | Sidecar 从本地历史检索带来源的事实，继续任务前复核授权、计划状态与版本 |

见 [Agent 编排决定](../decisions/0003-langchain-langgraph.md) 与 [IPC 契约](../contracts/README.md)。

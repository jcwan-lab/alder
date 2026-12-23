# 桌面工作台的目录与模块职责

**按要改的行为找入口。** 调整页面显示先看 React 的功能目录，增加跨进程动作同时查 Rust 命令和 Python 服务，改变业务状态先核对契约及其持久化方式。

[已接通的健康检查](README.md) · [页面路由](desktop-navigation.md) · [首版命令与恢复设计](../plan/release_1.0.0/skeleton.md)

## 从一条消息找到调用双方

`ConversationView → core/ipc/conversations.ts → commands/conversations.rs → schemas/conversations.py → services/conversations.py`。会话服务调用同一个运行时，保存消息和任务引用。普通问答到此结束。开始巡检经 `runs.py` 验证范围和来源消息。引导选择经 `decisions.py` 验证后仅恢复对应任务的只读分支。

## 从一条审批决定找到调用双方

用户在任务 R7 修改一个目标名，点击「批准并移动 2 项」。计划中的调用顺序如下。

```text
PlanReview → decisions.ts → core/ipc/approvals.ts
  → Rust commands/approval.rs → sidecar/transport.rs
  → Python dispatch.py → services/approval.py
      ├─ 从 storage 取回计划，复核授权、版本和决定，登记唯一执行权
      └─ 图结束后再次核对，调用 executor → SQLiteUndoStore 预写日志
  → 任务快照与脱敏事件 → RunDetailView 展示实际回执
```

传输模块只处理协议、请求关联与断线。服务负责业务状态和权限，存储层负责条件更新。LangGraph 只生成观察和计划。界面不能提供任意源路径、拼装撤销日志或直接恢复图线程。

下图中 **现** 表示已有实现，**骨** 表示有占位文件或部分骨架，**拟** 表示在对应里程碑才新增或拆分。目录树描述目标分工，省略的现有文件继续保留。

## React 与 Tauri

```text
apps/web/
├── src/
│   ├── main.tsx                         现  StrictMode，不从挂载发起业务写入
│   ├── app/
│   │   ├── App.tsx                      现  语言与健康检查，M5 接路由容器
│   │   ├── Sidebar.tsx                  现  概览与运行环境，M5 增加待审批和最近会话
│   │   ├── AppLayout.tsx                拟  侧栏、主区、连接横幅和宽度策略
│   │   └── navigation/
│   │       ├── router.tsx               拟  页面注册、默认入口、错误页
│   │       ├── paths.ts                 拟  路径构造、状态参数解析与白名单
│   │       └── desktopIntent.ts         拟  1.3 菜单、快捷键、通知统一定位
│   ├── core/
│   │   ├── ipc/
│   │   │   ├── client.ts                现  checkHealth，M4 扩展具名命令
│   │   │   ├── conversations.ts         拟  发消息、会话历史、查询与选择
│   │   │   ├── runs.ts                  拟  创建、列表、快照、订阅和解除订阅
│   │   │   ├── approvals.ts             拟  approvePlan、rollbackRun
│   │   │   ├── settings.ts              拟  模型、测试连接与目录授权
│   │   │   └── evals.ts                 拟  评测启动和报告
│   │   ├── types/organizing.ts          现  保留领域契约
│   │   ├── types/desktop.ts             拟  会话、消息、选择、任务快照与事件
│   │   ├── enums/index.ts               现  与 Python 同步的有限枚举
│   │   ├── locale.ts                    现  保留语言偏好 API，文案多后按功能拆
│   │   └── styles/index.css             现  继续复用颜色、字号和焦点规则
│   ├── components/                      骨  跨功能的 Drawer、EmptyState、StatusBadge
│   └── features/
│       ├── onboarding/OnboardingView.tsx 骨  复用模型表单与示例目录选择
│       ├── workbench/
│       │   ├── WorkbenchView.tsx        骨  新会话草稿、示例与最近会话
│       │   ├── ConversationView.tsx     拟  消息、任务卡片与最新状态
│       │   ├── MessageComposer.tsx      拟  自由输入、可选目录与示例
│       │   ├── DecisionCard.tsx         拟  方案、依据、自由补充与稍后处理
│       │   ├── RunDetailView.tsx        拟  根据可信状态切换内容
│       │   ├── run/
│       │   │   ├── useRunSnapshot.ts    拟  按 run_id 读快照、订阅和重连
│       │   │   ├── runEvents.ts         拟  纯函数处理乱序、重复和缺口
│       │   │   ├── InspectionView.tsx   拟  目录树、步骤和统计
│       │   │   ├── FileEvidence.tsx     拟  文件卡片、依据和脱敏展示
│       │   │   └── ReceiptView.tsx      拟  执行回执和撤销确认
│       │   └── review/
│       │       ├── PlanReview.tsx       拟  审批页和明确提交入口
│       │       ├── ChangeTree.tsx       拟  分组、筛选、选中和目标编辑
│       │       └── decisions.ts         拟  可写项选择转 ApprovalRequest，纯函数
│       ├── history/HistoryView.tsx      骨  只管列表、筛选和返回位置
│       ├── settings/SettingsView.tsx    骨  组合 models、privacy、runtime 分区
│       └── evals/
│           ├── EvalLabView.tsx          骨  M6 合成评测
│           └── EvalReportView.tsx       拟  M6 报告与场景回放
└── src-tauri/src/
    ├── main.rs                          现  注册具名命令、状态与退出入口
    ├── sidecar.rs                       现  保留生命周期和 v1 health 校验
    ├── commands/                        拟  conversations.rs、runs.rs、approval.rs、settings.rs、evals.rs
    ├── sidecar/
    │   ├── protocol.rs                  拟  帧类型、上限、版本和失败应答
    │   └── transport.rs                 拟  持续读、串行写、请求关联与订阅分发
    └── desktop/                         拟  1.3 单实例、菜单、通知和退出策略
```

视图统一从 `core/ipc/` 调用具名命令。侧栏与历史共用内存中的会话和待办摘要查询，编辑状态留在任务页。首版无需额外引入全局状态库。

保留 [sidecar.rs](../../apps/web/src-tauri/src/sidecar.rs) 作为父模块，子模块放在 `sidecar/` 下，不再创建同名的 `sidecar/mod.rs`。

## Python、存储与测试

```text
apps/sidecar/
├── __main__.py               现  标准流边界、唯一输出通道，日志避开 stdout
├── protocol.py               现  保留 health 及协议封装
├── schemas/                  拟  conversations.py、runs.py、events.py、approval.py、settings.py、evals.py
├── dispatch.py               拟  校验命令与载荷组合，显式分发
├── services/
│   ├── conversations.py      拟  会话、消息顺序和任务关联
│   ├── decisions.py          拟  选择校验与只读恢复
│   ├── runs.py               骨  创建任务、调度巡检、快照与恢复
│   ├── approval.py           骨  版本核对、逐项决定、执行权、撤销
│   ├── settings.py           骨  配置、凭据掩码和端点测试
│   ├── sandboxes.py          现  M2 巡检授权与撤权，M4 接目录选择和持久化
│   ├── evals.py              骨  隔离评测入口
│   └── events.py             拟  已持久化事件回放与有界订阅
├── settings.py               现  进程配置
└── secrets.py                现  目前仅掩码，M4 补本机凭据适配

packages/
├── contracts/                现  领域契约，plan.py、trace.py、execution.py 等
├── runtime/                  骨  M3 接入图和上下文
│   ├── redactor.py           现  每次巡检独立的占位符和计数
│   └── tools/                现  registry.py 绑定目录、哈希、片段三项只读工具
├── storage/
│   ├── undo_store.py         现  撤销日志、未完成保护和目录互斥
│   ├── migrations/           拟  业务库版本、备份与迁移
│   ├── conversations.py      拟  消息、任务引用、请求去重
│   ├── decisions.py          拟  当前问题、选项和版本条件更新
│   ├── runs.py               拟  任务摘要、快照与状态条件更新
│   ├── approvals.py          拟  提案版本、决定、唯一执行权
│   ├── events.py             拟  每任务递增序号与脱敏事件
│   └── checkpoints.py        拟  图快照适配，与业务审批分开
├── executor/                 现  复用预检、执行和逆序补偿
└── evals/                    骨  M6 接隔离场景、评分和对照实验
    └── demo_seed.py          现  新建 20 文件合成目录，不进入工具注册表

tests/
├── test_sidecar.py           现  保留协议和真实管道回归
├── runtime/                  现  测试工具权限、文件引用与脱敏
├── executor/                 现  保留换位、中断、沙箱与回滚回归
└── sidecar/                  拟  事件、审批、恢复、撤权和版本冲突
```

Web 组件和纯函数的测试就近放在对应功能下，Rust 的传输测试跟随模块。[当前 Python 测试](../../tests/test_sidecar.py) 检查只注册 `health`。M4 扩展时改为校验获准的具名命令集合，仍须拒绝任意透传。

## 后续版本在哪一层扩展

下表以 `apps/web/src/`、`apps/sidecar/` 和 `packages/` 为相对起点。各版按需创建模块，功能未接通前不展示空入口。

| 版本 | 界面 | 服务与持久化 |
| --- | --- | --- |
| [1.1.0](../plan/release_1.1.0/roadmap.md) | `features/settings/preferences/` 与历史来源链接 | `services/preferences.py`、`storage/preferences.py` 按授权目录和规则版本隔离 |
| [1.2.0](../plan/release_1.2.0/roadmap.md) | `features/settings/skills/`、`features/settings/connections/` | `services/connections.py` 管 MCP 连接，`runtime/skills/` 加载说明，`runtime/tools/registry.py` 筛选工具 |
| [1.3.0](../plan/release_1.3.0/roadmap.md) | `app/navigation/desktopIntent.ts` 收到查看请求 | `apps/web/src-tauri/src/desktop/` 聚焦原窗口，复用现有任务服务 |
| [1.4.0](../plan/release_1.4.0/roadmap.md) | `features/suggestions/`、`features/settings/subscriptions/` | `services/subscriptions.py` 处理订阅、候选合并和接受防重 |
| [1.5.0](../plan/release_1.5.0/roadmap.md) | `features/context/` 展示来源和续办选择 | `services/context.py` 与 `storage/source_index.py` 复核可见范围，复用技能设置 |

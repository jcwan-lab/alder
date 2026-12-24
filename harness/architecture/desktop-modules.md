# 桌面工作台的目录与模块职责

**按要改的行为找入口。** 调整页面显示先看 React 的功能目录，增加跨进程动作同时查 Rust 命令和 Python 服务，改变业务状态先核对契约及其持久化方式。

[已接通的健康检查](README.md) · [页面路由](desktop-navigation.md) · [首版命令与恢复设计](../plan/release_1.0.0/skeleton.md)

## 从一条消息找到调用双方

当前文本对话从 [useLocalModel](../../apps/web/src/app/useLocalModel.ts) 经 [chat.ts](../../apps/web/src/core/ipc/chat.ts) 和 Rust 桥进入 [会话服务](../../apps/sidecar/services/conversations.py)。普通消息不会发起巡检。下列是 M4 任务接入后的调用目标。

`ConversationView → core/ipc/conversations.ts → commands/conversations.rs → schemas/conversations.py → services/conversations.py`。会话服务调用同一个运行时，保存消息和任务引用。普通问答到此结束。开始巡检经 `runs.py` 验证范围和来源消息。引导选择经 `decisions.py` 验证后仅恢复对应任务的只读分支。

## 从一条审批决定找到调用双方

**M5 当前入口**　[研究场景](../../apps/web/src/features/research/ResearchChoices.tsx)与[引导](../../apps/web/src/features/research/StudyButton.tsx)共用预设。[会话状态](../../apps/web/src/app/Workspace.tsx)维护每个研究任务的唯一订阅。[步骤与状态](../../apps/web/src/core/preview/taskView.ts)供卡片、进度和历史复用。[访问范围](../../apps/web/src/features/research/ResearchScope.tsx)使用已有元数据。

**M4 存量任务**　[整理文档](../../apps/web/src/features/workbench/Filing.tsx)通过 [Rust 命令](../../apps/web/src-tauri/src/commands.rs)调用[文件任务分支](../../apps/sidecar/services/filing.py)。业务断点在 [history.py](../../src/alder/storage/history.py) 更新，执行与撤销复用 M1。见[M4 现行接口](../plan/release_1.0.0/m4-filing.md)。下方为后续拆分目标。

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
│   │   ├── App.tsx                      现  路由容器与工作台上下文
│   │   ├── Workspace.tsx                现  语言、健康、内存会话与样例巡检
│   │   ├── AppearanceToggle.tsx         现  切换浅色与深色，记录外观偏好
│   │   ├── Sidebar.tsx                  现  新会话、历史、待审批、最近会话与设置
│   │   ├── AppLayout.tsx                现  侧栏、主区、连接状态和宽度策略
│   │   └── navigation/
│   │       ├── router.tsx               现  页面注册与默认入口
│   │       ├── paths.ts                 现  路径构造、状态参数解析与白名单
│   │       └── desktopIntent.ts         拟  1.3 菜单、快捷键、通知统一定位
│   ├── core/
│   │   ├── preview/workspace.ts         现  示例记录、模拟审批、目标校验与撤销
│   │   ├── ipc/
│   │   │   ├── sample.ts                现  合成文件巡检和文件夹名称选择
│   │   │   ├── client.ts                现  checkHealth，M4 扩展具名命令
│   │   │   ├── chat.ts                  现  读写配置、测试模型、发送消息和断开
│   │   │   ├── conversations.ts         拟  会话历史、查询与选择
│   │   │   ├── runs.ts                  拟  创建、列表、快照、订阅和解除订阅
│   │   │   ├── approvals.ts             拟  approvePlan、rollbackRun
│   │   │   └── evals.ts                 拟  评测启动和报告
│   │   ├── preview/fileOrganization.ts  现  双语场景、演示匹配与结果排序
│   │   ├── types/organizing.ts          现  保留领域契约
│   │   ├── types/desktop.ts             拟  会话、消息、选择、任务快照与事件
│   │   ├── enums/index.ts               现  与 Python 同步的有限枚举
│   │   ├── locale.ts                    现  保留语言偏好 API，文案多后按功能拆
│   │   └── styles/                      现  palette.css 主题色、shell.css 导航、workbench.css 输入区、index.css 通用规则
│   ├── components/                      骨  跨功能的 Drawer、EmptyState、StatusBadge
│   └── features/
│       ├── onboarding/OnboardingView.tsx 骨  复用模型表单与示例目录选择
│       ├── capabilities/                现  能力页、工作台场景入口和图标
│       ├── workbench/
│       │   ├── WorkbenchView.tsx        现  新会话草稿和快捷示例
│       │   ├── ConversationView.tsx     现  模型回复、演示消息与任务卡片
│       │   ├── MessageComposer.tsx      现  自由输入、目录名称和示例
│       │   ├── InspectionGuide.tsx      现  示例范围、优先查看项与明确开始
│       │   ├── DecisionCard.tsx         拟  方案、依据、自由补充与稍后处理
│       │   ├── RunDetailView.tsx        现  巡检结果和模拟回执
│       │   ├── run/
│       │   │   ├── useRunSnapshot.ts    拟  按 run_id 读快照、订阅和重连
│       │   │   ├── runEvents.ts         拟  纯函数处理乱序、重复和缺口
│       │   │   ├── InspectionView.tsx   拟  目录树、步骤和统计
│       │   │   ├── FileEvidence.tsx     现  样例文件证据抽屉
│       │   │   └── ReceiptView.tsx      拟  执行回执和撤销确认
│       │   └── review/
│       │       ├── PlanReview.tsx       现  勾选、改名、模拟批准与撤销
│       │       ├── ChangeTree.tsx       拟  分组、筛选、选中和目标编辑
│       │       └── decisions.ts         拟  可写项选择转 ApprovalRequest，纯函数
│       ├── history/HistoryView.tsx      现  会话与任务列表、筛选和返回位置
│       ├── settings/SettingsView.tsx    现  本机模型连接、隐私与运行环境
│       └── evals/
│           ├── EvalLabView.tsx          骨  M6 合成评测
│           └── EvalReportView.tsx       拟  M6 报告与场景回放
└── src-tauri/src/
    ├── main.rs                          现  注册具名命令、状态与退出入口
    ├── profiles.rs                      现  测试连接、绑定端点和读写 macOS 钥匙串
    ├── sidecar.rs                       现  生命周期及健康、巡检、对话应答校验
    ├── commands/                        拟  conversations.rs、runs.rs、approval.rs、settings.rs、evals.rs
    ├── sidecar/
    │   ├── protocol.rs                  拟  帧类型、上限、版本和失败应答
    │   └── transport.rs                 拟  持续读、串行写、请求关联与订阅分发
    └── desktop/                         拟  1.3 单实例、菜单、通知和退出策略
```

视图统一从 `core/ipc/` 调用具名命令。侧栏与历史共用内存中的会话和待办摘要查询，编辑状态留在任务页。首版无需额外引入全局状态库。

保留 [sidecar.rs](../../apps/web/src-tauri/src/sidecar.rs) 作为父模块，子模块放在 `sidecar/` 下，不再创建同名的 `sidecar/mod.rs`。

## Python、存储与测试

在 [src/](../../src/) 下与 `alder/` 并列预留六个目录。它们目前只包含职责说明，不参与 Python 打包。下文的目标模块路径仍表示后续实现规划。

```text
src/
├── alder/        已安装的 Python 核心包
├── compaction/   对话摘要与证据压缩
├── providers/    模型供应商与远端会话适配
├── memory/       用户确认的偏好
├── workspace/    项目背景与上下文隔离
├── skills/       技能说明与匹配
└── mcp/          只读工具协议适配
```

先看 [Sidecar 服务](../../apps/sidecar/services/runs.py)如何组装一轮巡检，再进 [Python 核心](../../src/alder/)。核心通过 `alder.*` 导入。根目录 [evals](../../evals/) 与 [harness/evals](../evals/README.md) 分别用于评估产品能力和开发助手行为。

M4 的 `contracts/sandbox.py`、`sandbox/` 与 `executor/` 之间的依赖见 [Sandbox 目录](sandbox.md)。M5 的访问范围页签复用任务详情和 `core/ipc/`，设置页只管理隐私默认值和授权入口。

```text
apps/sidecar/
├── __main__.py               现  标准流边界、唯一输出通道，日志避开 stdout
├── protocol.py               现  保留 health 及协议封装
├── schemas/conversations.py  现  模型会话、消息和应答
├── dispatch.py               拟  校验命令与载荷组合，显式分发
├── services/
│   ├── conversations.py      现  内存对话、消息顺序和重发检查，M4 关联任务
│   ├── decisions.py          拟  选择校验与只读恢复
│   ├── runs.py               现  合成任务入口，M4 接真实任务与恢复
│   ├── approval.py           骨  版本核对、逐项决定、执行权、撤销
│   ├── settings.py           骨  配置、凭据掩码和端点测试
│   ├── tasks.py              现  统一任务服务与调度
│   ├── filing.py             现  文件任务、授权目录、审批和回执
│   ├── sandboxes.py          现  组装文件规划范围和合成巡检授权
│   ├── permissions.py        拟  任务授权管理和访问范围视图
│   ├── evals.py              骨  隔离评测入口
│   └── events.py             拟  已持久化事件回放与有界订阅
├── settings.py               现  进程配置
└── secrets.py                现  仅辅助掩码，凭据由 Rust 管理

src/alder/
├── contracts/                现  领域契约，plan.py、trace.py、execution.py 等
├── runtime/                  现  运行层，不依赖 agent_loop 或 tools
│   ├── runner.py                 图执行、线程绑定、暂停与恢复
│   └── checkpoints.py            独立的内存检查点，未接持久化
├── agent_loop/               现  决策循环，当前使用固定的样例策略
│   ├── engine.py                 组合运行层、决策图和只读工具
│   ├── graph.py                  条件边与结束路径
│   ├── nodes.py                  选择下一步、调用工具和验证观察
│   ├── state.py                  决策、工具请求、观察与结果
│   ├── guards.py                 预算、重复调用保护
│   ├── planner.py            现  Planner 协议，由服务注入具体策略
│   └── plan_submit.py        骨  提交提案给服务校验
├── models/                   现  sample.py 固定巡检策略，local_chat.py 本机纯文本模型
├── context/                  现  conversation.py 控制轮次与字符预算，文件压缩待接入
├── sandbox/                  现  M4 路径策略、步骤授权和只读访问，后续扩展出站与进程隔离
├── tools/                    现  只读工具集，不依赖循环或运行层
│   ├── registry.py               按本次任务的能力构造白名单
│   ├── fs_read.py                目录快照和临时引用
│   ├── hash_tools.py             哈希与精确去重
│   ├── doc_inspect.py            PDF 和文本抽读
│   └── redactor.py               每次巡检独立的占位符与计数
├── storage/
│   ├── undo_store.py         现  撤销日志、未完成保护和目录互斥
│   ├── migrations/           拟  业务库版本、备份与迁移
│   ├── conversations.py      拟  消息、任务引用、请求去重
│   ├── decisions.py          拟  当前问题、选项和版本条件更新
│   ├── runs.py               拟  任务摘要、快照与状态条件更新
│   ├── approvals.py          拟  提案版本、决定、唯一执行权
│   ├── events.py             拟  每任务递增序号与脱敏事件
│   └── checkpoints.py        拟  图快照适配，与业务审批分开
└── executor/                 现  复用预检、执行和逆序补偿

evals/
├── demo_seed.py              现  四份桌面票据与 20 文件合成目录，不进入工具注册表
├── scenarios/                骨  M6 隔离场景
└── runner.py、scorer.py      骨  M6 执行、评分和对照实验

tests/
├── test_sidecar.py           现  保留协议和真实管道回归
├── runtime/                  现  中断、恢复、线程隔离与防重放
├── agent_loop/               现  工具选择和预算保护
├── tools/                    现  测试工具权限、文件引用与脱敏
├── executor/                 现  保留换位、中断、沙箱与回滚回归
└── sidecar/                  拟  事件、审批、恢复、撤权和版本冲突
```

Web 组件和纯函数的测试就近放在对应功能下，Rust 的传输测试跟随模块。[管道测试](../../tests/test_sidecar.py)校验具名命令，[聊天测试](../../tests/models/test_chat.py)覆盖本机模型连接、会话隔离和失败处理。普通选择仅展示名称。整理任务通过原生选择器签发一次性引用，用户确认授权后才将路径交给 Sidecar。

## 深度研究与工作空间的目标目录

已接通的 [M4 任务链](../plan/release_1.0.0/m4-tasks.md)涵盖桌面命令、管道、调度器、工作流、只读计算与存储。浏览器预览由 [StudyButton](../../apps/web/src/features/research/StudyButton.tsx) 收集选择，[research.ts](../../apps/web/src/core/preview/research.ts) 校验并计算，[workspace.ts](../../apps/web/src/core/preview/workspace.ts) 维护项目、会话和报告关联。页面见[导航](desktop-navigation.md)。项目详情直接列出报告。暂不拆出独立的来源、设置和报告列表页。

以下为[研究 MVP](../plan/release_1.0.1/roadmap.md)的计划落点。按里程碑建立。现有 `app/Workspace.tsx` 承担桌面全局状态，接入业务工作空间时再改名为 `DesktopProvider.tsx`。工作空间引用授权根，无权自行扩大读取范围。

```text
apps/web/src/
├── app/navigation/           paths.ts、router.tsx 共用原有内存路由
├── core/ipc/、core/types/    workspaces.ts、research.ts、runs.ts、artifacts.ts
├── components/               charts/、tables/、markdown/、citations/ 按复用需要拆分
└── features/
    ├── workbench/            沿用输入、会话和 RunDetailView，按任务类型选内容
    ├── capabilities/         目标选择、合成样例和「换成我的数据」
    ├── workspaces/           WorkspaceListView、WorkspaceView、WorkspaceSourcesView、
    │                         ProjectWizard、TemplatePreview、WorkspaceChatsView、WorkspaceIdeasView
    │                         WorkspaceResearchView、WorkspacePlanView、WorkspaceSettingsView
    │                         WorkspaceDraftCard、ContextPreview、WorkspaceMemoryView（1.1.0）
    └── research/             ResearchPlanCard、ResearchPanel、ResearchProgress
                              SourceExplorer、EvidenceDrawer、DataExplorer、ReportViewer

apps/web/src-tauri/src/commands/   workspaces.rs、runs.rs、research.rs 核对具名请求
apps/sidecar/
├── schemas/                  workspaces.py、runs.py、research.py 校验输入与应答
└── services/                 workspaces.py 核权，research.py 组织草稿，复用 tasks.py 统一调度

skills/                       随包方法资源，按场景维护引导、流程、模板与量表

src/alder/
├── contracts/                workspace.py、research.py、evidence.py、artifacts.py
├── skills/                   manifest.py、loader.py、registry.py、resolver.py
├── evaluation/               validators/、rubrics/、judges/ 执行质量检查
├── agent_loop/workflows/     research.py 组织研究图，文件图先保留在 graph.py
├── runtime/                  runner.py、checkpoints.py、budget.py、retry.py、
│                             cancellation.py、recovery.py 只管运行保障
├── tools/
│   ├── web/                  search.py、fetch.py、extract.py
│   ├── documents/            pdf.py、spreadsheet.py、markdown.py 复用现有读取与脱敏
│   └── analytics/            aggregate.py、compare.py、timeseries.py 只做受限计算
├── research/
│   ├── planning.py           已知字段、缺口、下一问和交付结构
│   ├── evidence.py           快照定位与来源去重
│   ├── metrics.py            统计口径和可比条件
│   └── synthesis.py          报告结构、图表与行动卡
├── workspace/
│   ├── models.py             项目、模式与背景领域对象
│   ├── registry.py           已注册根的身份、重连与冲突规则
│   ├── initializer.py        只生成计划和差异，不访问磁盘
│   ├── templates.py          双语问题、最小目录和可选草稿
│   ├── manifest.py           逻辑角色与相对文件的版本映射
│   └── profile.py            已确认背景。来源、决定和计划按功能逐步拆分
├── context/
│   ├── builder.py            合并本次参考并解释取舍
│   ├── project.py            项目范围、文件版本与候选过滤
│   ├── conversation.py       本会话消息裁剪与隔离
│   └── budget.py             项数、字节和模型输入预算
├── sandbox/                  逐次核准项目读取和文件身份
├── executor/                 可信计划执行、写前日志、撤销与恢复
├── memory/                   1.1.0 起只匹配用户已确认的默认值
└── storage/                  workspaces.py、research.py、artifacts.py 管版本与引用

evals/research/               合成样本、授权回放、数值与引用金标准
tests/                        research/、workspace/ 及现有分层回归
```

首次改动按「引导卡 → IPC → 研究服务 → Skill 解析 → planning → 计划卡」追踪，检查[引导契约](../contracts/research.md)。执行时由任务服务注入授权范围，领域规则只消费结构化数据。详见[依赖与调用](research-runtime.md)和[方法包目录](skill-workflow.md)。

### 从项目向导到会话（目标）

[用户目录](workspace.md)和上面的源码目录分开维护。M5 复用现有 ProjectsView、ProjectDialog、ReportWorkspace 和会话输入框，先用内存草稿演练。M6 用临时文件树和模拟回执验证计划。1.0.1 再接入以下链路。

1. 项目向导 → 具名 IPC → Sidecar 工作空间服务。原生选择、受限预读和项目注册各有独立职责。`workspace/manifest.py` 使用应用私有映射，不强制用户额外维护清单文件。
2. `initializer.py` 根据受限快照和模板生成计划。任务服务保存审批版本，可信写入侧按[文件契约](../contracts/project-files.md)调用执行器并登记回执。只读接入直接登记，无写入计划。
3. 会话服务核对项目与消息，`workspace/` 和 `context/` 消费结构化输入。鉴权、数据库和文件访问由服务注入。收集参考、调用聊天模型、开始研究和写回文件分别核准。

### 从报告保存到下一次使用

1. 1.0.0 先在 `features/workspaces/` 和 `core/preview/` 验证临时草稿。研究 MVP 由 `features/research/` 的报告调用项目预览卡，经 `core/ipc/workspaces.ts` 和 Rust 具名命令进入 Sidecar。
2. `services/workspaces.py` 校验身份与确认范围，调用 `alder.workspace` 的领域规则和 `storage/workspaces.py` 的事务。与任务相关的决定和待办保留依据引用，手工记录无需先创建研究任务。研究成果由 `storage/artifacts.py` 管理。工作空间服务核对项目范围，底层能力复用 `sandbox/`。
3. `services/research.py` 准备研究草稿，`services/tasks.py` 开始和恢复任务时复核。[Context Builder](research-runtime.md)消费有界候选。1.5.0 由 `services/context.py` 与 `storage/source_index.py` 扩充历史候选。索引支持重建，早期无需单独索引服务。
4. 在 `tests/workspace/` 验证保存、版本与撤权，`tests/research/` 复查结论来源，`apps/web/tests/` 检查草稿、路由与切换。上述为计划中的源码职责。用户可通过向导生成自己的项目文件。

## 后续版本在哪一层扩展

下表以 `apps/web/src/`、`apps/sidecar/` 和 `src/alder/` 为相对起点。各版按需创建模块，功能未接通前不展示空入口。

| 版本 | 界面 | 服务与持久化 |
| --- | --- | --- |
| [1.1.0](../plan/release_1.1.0/roadmap.md) | `features/settings/preferences/`、项目范围提示与历史来源链接 | `services/preferences.py` 核权，`storage/preferences.py` 保存版本，`memory/` 匹配规则 |
| [1.2.0](../plan/release_1.2.0/roadmap.md) | `features/settings/skills/`、扩展 `features/settings/connections/` | `services/connections.py` 管连接，`mcp/` 适配协议，`skills/` 校验自定义包与启停状态，`tools/registry.py` 筛选工具 |
| [1.3.0](../plan/release_1.3.0/roadmap.md) | `app/navigation/desktopIntent.ts` 收到查看请求 | `apps/web/src-tauri/src/desktop/` 聚焦原窗口，复用现有任务服务 |
| [1.4.0](../plan/release_1.4.0/roadmap.md) | `features/suggestions/`、`features/settings/subscriptions/` | `services/subscriptions.py` 处理订阅、候选合并和接受防重 |
| [1.5.0](../plan/release_1.5.0/roadmap.md) | `features/context/` 展示来源和续办选择 | `services/context.py` 与 `storage/source_index.py` 复核可见范围，复用技能设置 |

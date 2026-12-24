# 工作台页面路由与状态恢复

**默认进入新会话，历史按会话恢复。** `/conversations/:conversationId` 承载讨论和任务卡片，每个任务仍只有一个详情地址 `/runs/:runId`。工作台、历史、菜单和通知都按 ID 打开同一份记录。打开页面只查询状态。批准、驳回和撤销分别需要用户明确操作。

这是[会话设计](../decisions/0006-conversation-first.md)与[任务定位规则](../decisions/0005-task-navigation.md)。[内存路由](../../apps/web/src/app/navigation/router.tsx)已接通工作台、能力、会话、历史、任务和设置。新窗口不再注入示例会话。桌面可以[启用本机模型](../plan/release_1.0.0/m3-chat.md)。M5 以研究为主，暂停新建文件任务。已有[本机文件任务](../plan/release_1.0.0/m4-filing.md)仍能经历史恢复。

[目录与组件](desktop-modules.md) · [首版交互走查](../plan/release_1.0.0/ui-and-eval.md) · [命令与快照](../plan/release_1.0.0/skeleton.md)

## 存量任务如何从历史恢复

以早期整理设计为例，用户发起「按月整理票据」，得到任务 R7，计划 P3 第 2 版。用户勾选两项后关窗，没有提交。

```text
/workbench → 首次发送 → /conversations/C1 → 授权并开始 → R7 卡片 → /runs/R7
                                                   ↓
                                   只读巡检 → 等待审批 → 退出
重启 → 历史 → 待审批 → 选择 R7 → get_run(R7) → 核对当前计划和授权
                                                   ├─ 仍待审 → 展示原计划，重新选择
                                                   ├─ 已提交 → 查看回执
                                                   └─ 状态不明 → 停止写入，提示核对
```

回到 R7 时既不重跑巡检，也不从上次的勾选恢复授权。审批成功后地址仍是 `/runs/R7`。再次打开旧通知看到最新回执。

## 首版页面与操作

侧栏顶部提供新建会话、个人工作站、能力和有待审批任务时的快捷入口。下方先列「项目」，可展开项目会话，再列「最近」，按最后活动倒序显示最多 5 条会话，包含独立会话。两处共用会话 ID。「最近」默认展开，点击标题或箭头只切换会话列表的可见性，不改变路由或项目分组状态。点击会话才打开会话页。侧栏、项目会话列表和搜索结果中的[会话链接](../../apps/web/src/app/ChatLink.tsx)支持右键或 Shift + F10 重命名，操作不会切换会话。按 Enter 保存，按 Esc 取消。界面文案随语言切换，自定义名称保持原文。顶栏放大镜打开「搜索记录」`/history`，窄窗和侧栏折叠时也能使用。评测实验室在 M6 接通隔离数据后显示。

当前「能力」页与工作台共用[研究预设](../../apps/web/src/features/research/ResearchChoices.tsx)。选目标后进入资料选择。演示会话中的文字可以推荐预设，识别出的表格会进入资料核对。只有明确点击「开始研究」才创建任务。侧栏仅在有真实待审任务时显示审批入口。

| 内部地址 | 视图 | 进入后的行为 |
| --- | --- | --- |
| `/` | 启动分流 | 无明确目标时进入研究工作台。浏览器预览禁用桌面调用 |
| `/workbench` | WorkbenchView、OnboardingView | 自由输入或填入示例。首次发送创建会话，普通聊天无需目录 |
| `/capabilities` | CapabilitiesView | 展示六种研究场景、交付物与离线限制，点选后直接选择资料 |
| `/conversations/:conversationId` | ConversationView | `get_conversation` 恢复消息，按 ID 刷新任务卡片。研究卡片可进入报告或访问范围 |
| `/history` | HistoryView | 按标题搜索、按状态筛选。默认 `list_conversations`，切换任务筛选用 `list_runs`，按最近更新分页 |
| `/history?view=runs` | 同一 HistoryView | 查看全部任务。清空状态筛选回到此处，切回会话时移除任务参数 |
| `/history?status=waiting_approval` | 同一 HistoryView | 合法 `status` 隐含任务列表，优先于 `view`。与侧栏徽标共用过滤规则。空列表可返回工作台，不自动打开第一条 |
| `/runs/:runId` | RunDetailView | `get_run` 读取快照，再用 `subscribe_run` 订阅后续事件 |
| `/runs/:runId?view=permissions` | RunDetailView → 访问范围 | 研究页使用已有输入与快照展示资料、用途、保留方式、访问限制，不授权或发起额外资料读取 |
| `/settings`、`/settings/models` | SettingsView → 模型 | 设置根地址替换为模型页。测试并启用本机模型，可选存入钥匙串。重启仅回填配置。断开后可确认移除配置和密钥 |
| `/settings/privacy` | 设置 → 隐私与授权 | 展示研究限制与独立聊天端点，从研究页进入时可返回原任务 |
| `/settings/runtime` | 设置 → 运行环境 | 保留 `health` 和重新检查。区分本机进程连接、模型可用性、目录授权 |
| `/evals`、`/evals/:evalRunId` | EvalLabView、EvalReportView | M6 接入合成评测、报告与场景回放，不提供真实文件操作入口 |

## 谁保存哪一种状态

- **窗口**启动时用 React Router 的 `createMemoryRouter` 创建一个内存路由实例。由 `app/navigation/paths.ts` 集中构造路径、校验 ID 和筛选枚举。地址不含磁盘路径、用户指令、密钥、审批值或任意透传参数。
- **列表**打开详情或设置时新增一条导航记录。进入详情前保留来源筛选、游标、滚动位置和行 ID。返回后刷新计数，原行已移出筛选集合时聚焦邻近行。默认跳转、修正非法筛选与切换过滤条件使用替换导航。
- **恢复目标**先校验地址与 ID。会话不存在时提示并返回会话历史，任务不存在时返回任务列表。断线时保留原地址，撤权时清除相关消息引用和证据。不会自动切到邻近任务。
- **会话页**保留输入框。点击任务卡片可查看详情，返回定位原消息。直接从通知进详情可按服务返回的会话 ID 回到讨论。切换会话清空旧证据，迟到消息按会话与序号隔离。重开待选择卡片只恢复问题，不提交默认答案。
- **任务页**根据服务快照渲染。打开计划、轨迹、文件依据或切换语言不新增历史项。返回和 Esc 优先关闭抽屉，焦点回到触发行。离开页面只清理订阅，不取消后台任务。
- **审批草稿**只驻留内存，按 `run_id + plan_id + plan_version` 隔离。主动离开时提示「留在此处 / 放弃草稿」。任务、版本或授权变化时清空失效选择和证据，旧请求返回不得覆盖新页面。
- **Sidecar**持有可信记录和可用操作。重连先读快照，按事件序号续接。批准超时只查询结果，不重发。WebView 只持久化语言与外观偏好。

## 同一任务页如何变化

| [RunStatus](../../src/alder/contracts/enums.py) | 页面内容与允许的操作 |
| --- | --- |
| `pending` | 已接收，可返回列表，不重复创建 |
| `inspecting` | 只读巡检、目录摘要、实际步骤、脱敏计数。存在待选问题时展示「等你选择」并暂停相关规划。未实现协作取消前不显示停止按钮 |
| `waiting_approval` | 核对来源与目标，逐项选择、修改目标、确认或驳回 |
| `committing` | 锁定编辑，展示提交或核对进度，禁止重复批准和并发撤销 |
| `committed` | 展示真实回执，服务确认可撤销时才提供整批撤销 |
| `rejected` | 已驳回，未写入。可另建草稿，不沿用决定 |
| `rolled_back` | 只读展示恢复结果与历史回执，禁止重复撤销 |
| `failed` | 按实际记录区分巡检失败、已补偿、需要人工核对，不自动重试写入 |

加载、离线、计划过期与恢复待核对属于页面条件。离线保留目标和重连入口，撤权立即隐藏受影响内容。出现无法解释的 `PREPARING` 或日志与现场矛盾时，禁用写入并提示保留现场。无变更或纯查询的成功状态在 [M4 契约评审](../plan/release_1.0.0/skeleton.md) 定稿。

## 研究 MVP 的入口与返回路径

**目前已开放**　[项目列表](../../apps/web/src/features/workspaces/ProjectsView.tsx)和[项目概览、会话列表](../../apps/web/src/features/workspaces/ProjectHome.tsx)对应下表前三行的临时项目路径。新建项目后进入概览，目录仅预览，不读取文件夹。[报告](../../apps/web/src/features/research/ResearchReport.tsx)可从项目、会话或 `/history?view=reports` 进入。报告、数据、来源三个页签共享同一任务，执行中在详情页显示进度和控制操作。已保存的独立示例由 [M4 服务](../plan/release_1.0.0/m4-tasks.md)恢复，文件待审批独立筛选。当前没有独立的项目来源、项目报告、项目设置、网络连接或独立进度页面。

从 `/workbench`、`/capabilities` 或资料选择进入[逐步引导](research-experience.md)。同一个会话可先讨论，再核对计划和权限。点「开始研究」才创建任务。会话与研究面板共享任务快照。内置 [Skill](skill-workflow.md) 的选择与改选都在会话内完成。Workflow、工具和评审无需独立页面。下表给出完整规划，组件名表示页面职责。[项目向导](workspace.md)在列表、临时项目或原报告上打开，不另设向导地址。取消保留位置和焦点。加入已有项目时留在报告页提供项目链接，从报告新建则进入项目概览。本地项目注册完成进入概览，返回可见原报告。重开或深链先按项目与任务 ID 核权，非法或已移除项目回列表。

| 内部地址 | 视图 | 用户操作与返回 |
| --- | --- | --- |
| `/workspaces` | ProjectsView | 创建个人工作站或回看单次研究。向导内可选本地文件夹，经共创、预览和确认后打开工作站详情 |
| `/workspaces/stations/:stationId` | StationHome | 修改长期偏好，选择推荐项目或自建项目，无会话输入框 |
| `/workspaces/:projectId` | WorkspaceView | 概览。推荐问题点击后只填入草稿。可编辑背景、预览目录、发起会话、查看近期讨论和关联研究。切换时清除旧面板，后台任务保持独立 |
| `/workspaces/:projectId/editor` | ProjectEditor | 编辑项目介绍、指南、背景并预览。采纳建议只改草稿，确认应用才更新本窗口项目 |
| `/workspaces/:projectId/conversations` | WorkspaceChatsView | 本项目会话列表。打开或首次发送后进入 `/conversations/:conversationId`，按原归属返回，空草稿不建会话 |
| `/workspaces/:projectId/sources` | WorkspaceSourcesView | 资料。预读、解除关联和撤权分开，返回原草稿时复核有效性 |
| `/workspaces/:projectId/research` | WorkspaceResearchView | 研究。按关联会话、任务状态或报告筛选，点选后进入原会话或任务详情 |
| `/workspaces/:projectId/reports` | 研究区的报告筛选 | 沿用原规划地址，复用研究列表和任务 ID，不建第二份报告 |
| `/workspaces/:projectId/ideas` | WorkspaceIdeasView | 查看灵感和依据。选中后带回项目讨论，写回需审批 |
| `/workspaces/:projectId/memory` | WorkspaceMemoryView | 1.1.0 从项目管理菜单进入。管理项目偏好，与全局偏好设置共用同一记录 |
| `/workspaces/:projectId/plan` | WorkspacePlanView | 计划。采纳行动、完成或暂缓，点「开始研究」先打开草稿。1.4.0 再提供提醒 |
| `/workspaces/:projectId/settings` | WorkspaceSettingsView | 从概览进入，修改背景、核对目录、重新关联、归档或从 ALDER 移除。保留用户文件 |
| `/history?view=reports` | HistoryView | 含一次性研究，打开已有报告。与任务状态筛选互斥 |
| `/settings/connections` | ConnectionsView | 先管理公开搜索服务，1.2.0 在此补充 MCP。返回计划后仍待用户开始 |
| `/runs/:runId?view=progress` | ResearchProgress | 看计划步骤、工具进度、补查原因和剩余预算。从待答状态回原会话问题 |
| `/runs/:runId?view=sources` | SourceExplorer | 看出处、缺口与覆盖，Esc 收起证据抽屉并还原焦点 |
| `/runs/:runId?view=data` | DataExplorer | 查看原始行、口径、计算和筛选。私有条件仅存内存 |
| `/runs/:runId?view=report` | ReportViewer | 查看规则与模型复核状态，从问题定位结论和证据，回会话追问。更新需确认新任务 |

项目路由只携带稳定 ID。切换项目前保护未发送内容，禁止将 A 的草稿带到 B。目录离线时可提示重新选择，不按路径自动绑定。菜单、通知和历史链接都不发起初始化、联网或写入。

M5 已在研究卡片和报告开放「访问范围」。每个活动研究由 Workspace 维护一个订阅，跨路由继续跟进。任务、会话、消息、数据来源、目标或版本不匹配时拒绝更新。只在报告页面加载结果。文件授权扩展暂缓。

四个研究视图共用 `/runs/:runId`。查询参数只选择可见页签，切换使用替换导航。未指定或非法时，运行中回进度，已交付回报告，文件任务回原详情。仅为存在的内容开放页签。同步完成的报告不显示进度页，未产出时显示待生成状态。来源撤权隐藏相关内容，非法项目 ID 返回列表。历史筛选中合法任务状态优先。URL 不带提示、原文、凭据、路径或授权。

## 后续入口怎样汇入同一任务

| 版本 | 新增或扩展的入口 | 允许的后续动作 |
| --- | --- | --- |
| [1.1.0](../plan/release_1.1.0/roadmap.md) | `/settings/preferences` | 从报告或回执确认项目或目录偏好，回到来源任务。规则变更后复核待审版本 |
| [1.2.0](../plan/release_1.2.0/roadmap.md) | `/settings/skills`、`/settings/connections` | 查看内置方法、安装与管理自定义 Skill、单独管理 MCP 授权，返回会话或任务查看带来源的结果 |
| [1.3.0](../plan/release_1.3.0/roadmap.md) | 菜单栏、快捷键、通知 | 聚焦原窗口，显式目标优先。研究通知按任务 ID 回到进度或报告。只接受工作台、待审批列表、项目 ID 或任务 ID 等白名单查看请求 |
| [1.4.0](../plan/release_1.4.0/roadmap.md) | `/settings/subscriptions`、`/suggestions/:suggestionId` | 打开建议只看候选。文件巡检须主动接受。研究复盘先看基线，确认更新后创建唯一关联任务 |
| [1.5.0](../plan/release_1.5.0/roadmap.md) | `/context` | 按引用核对来源。待选问题回原会话定位任务卡片，有效待审任务回原地址，终态或依据变化时由用户选择是否新建草稿 |

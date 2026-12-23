# 工作台页面路由与状态恢复

**默认进入新会话，历史按会话恢复。** `/conversations/:conversationId` 承载讨论和任务卡片，每个任务仍只有一个详情地址 `/runs/:runId`。工作台、历史、菜单和通知都按 ID 打开同一份记录。打开页面只查询状态。批准、驳回和撤销分别需要用户明确操作。

这是[会话设计](../decisions/0006-conversation-first.md)与[任务定位规则](../decisions/0005-task-navigation.md)。当前 [App.tsx](../../apps/web/src/app/App.tsx) 仍以本地状态切换概览和运行环境，只有健康检查接通。首版由 M4 提供任务服务，M5 接入桌面，M6 验证评测与应用包。

[目录与组件](desktop-modules.md) · [首版交互走查](../plan/release_1.0.0/ui-and-eval.md) · [命令与快照](../plan/release_1.0.0/skeleton.md)

## 先看一次从历史恢复的过程

用户发起「按月整理票据」，得到任务 R7，计划 P3 第 2 版。用户勾选两项后关窗，没有提交。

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

侧栏提供 Workbench（工作台）、History（历史记录）、Eval Lab（评测实验室）、Settings（设置）。新建回到空白工作台，待审批是历史的筛选入口。最近会话最多显示 5 条，窄窗从历史访问。M5 先交付工作台、历史和设置，评测接通隔离数据后在 M6 显示。

| 内部地址 | 视图 | 进入后的行为 |
| --- | --- | --- |
| `/` | 启动分流 | 无明确目标时替换为工作台并突出待审批。浏览器预览禁用桌面调用 |
| `/workbench` | WorkbenchView、OnboardingView | 自由输入或填入示例。首次发送创建会话，普通聊天无需目录 |
| `/conversations/:conversationId` | ConversationView | `get_conversation` 恢复消息，按 ID 刷新任务卡片。授权并点「开始只读巡检」才调用 `start_run` |
| `/history` | HistoryView | 按标题搜索、按状态筛选。默认 `list_conversations`，切换任务筛选用 `list_runs`，按最近更新分页 |
| `/history?view=runs` | 同一 HistoryView | 查看全部任务。清空状态筛选回到此处，切回会话时移除任务参数 |
| `/history?status=waiting_approval` | 同一 HistoryView | 合法 `status` 隐含任务列表，优先于 `view`。与侧栏徽标共用过滤规则。空列表可返回工作台，不自动打开第一条 |
| `/runs/:runId` | RunDetailView | `get_run` 读取快照，再用 `subscribe_run` 订阅后续事件 |
| `/settings`、`/settings/models` | SettingsView → 模型 | 设置根地址替换为模型页。配置端点、测试连接、保存后只回显密钥掩码 |
| `/settings/privacy` | 设置 → 隐私与授权 | 目录授权与撤销、脱敏、抽读限制、示例管理 |
| `/settings/runtime` | 设置 → 运行环境 | 保留 `health` 和重新检查。区分本机进程连接、模型可用性、目录授权 |
| `/evals`、`/evals/:evalRunId` | EvalLabView、EvalReportView | M6 接入合成评测、报告与场景回放，不提供真实文件操作入口 |

## 谁保存哪一种状态

- **窗口**启动时用 React Router 的 `createMemoryRouter` 创建一个内存路由实例。由 `app/navigation/paths.ts` 集中构造路径、校验 ID 和筛选枚举。地址不含磁盘路径、用户指令、密钥、审批值或任意透传参数。
- **列表**打开详情或设置时新增一条导航记录。进入详情前保留来源筛选、游标、滚动位置和行 ID。返回后刷新计数，原行已移出筛选集合时聚焦邻近行。默认跳转、修正非法筛选与切换过滤条件使用替换导航。
- **恢复目标**先校验地址与 ID。会话不存在时提示并返回会话历史，任务不存在时返回任务列表。断线时保留原地址，撤权时清除相关消息引用和证据。不会自动切到邻近任务。
- **会话页**保留输入框。点击任务卡片可查看详情，返回定位原消息。直接从通知进详情可按服务返回的会话 ID 回到讨论。切换会话清空旧证据，迟到消息按会话与序号隔离。重开待选择卡片只恢复问题，不提交默认答案。
- **任务页**根据服务快照渲染。打开计划、轨迹、文件依据或切换语言不新增历史项。返回和 Esc 优先关闭抽屉，焦点回到触发行。离开页面只清理订阅，不取消后台任务。
- **审批草稿**只驻留内存，按 `run_id + plan_id + plan_version` 隔离。主动离开时提示「留在此处 / 放弃草稿」。任务、版本或授权变化时清空失效选择和证据，旧请求返回不得覆盖新页面。
- **Sidecar**持有可信记录和可用操作。重连先读快照，按事件序号续接。批准超时只查询结果，不重发。WebView 只持久化语言偏好。

## 同一任务页如何变化

| [RunStatus](../../packages/contracts/enums.py) | 页面内容与允许的操作 |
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

## 后续入口怎样汇入同一任务

| 版本 | 新入口 | 允许的后续动作 |
| --- | --- | --- |
| [1.1.0](../plan/release_1.1.0/roadmap.md) | `/settings/preferences` | 从回执确认偏好，回到来源任务。规则变更后复核待审版本 |
| [1.2.0](../plan/release_1.2.0/roadmap.md) | `/settings/skills`、`/settings/connections` | 查看与停用技能、管理 MCP 授权，返回会话或任务查看带来源的结果 |
| [1.3.0](../plan/release_1.3.0/roadmap.md) | 菜单栏、快捷键、通知 | 聚焦原窗口，显式目标优先。只接受工作台、待审批列表或任务 ID 等白名单查看请求 |
| [1.4.0](../plan/release_1.4.0/roadmap.md) | `/settings/subscriptions`、`/suggestions/:suggestionId` | 打开建议只看候选。主动接受并复核授权后创建或定位唯一会话、来源消息和任务 |
| [1.5.0](../plan/release_1.5.0/roadmap.md) | `/context` | 按引用核对来源。待选问题回原会话定位任务卡片，有效待审任务回原地址，终态或依据变化时由用户选择是否新建草稿 |

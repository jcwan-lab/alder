# 1.0.1 · 已实现能力与回归范围

[版本范围](README.md) · [计划总览](../README.md)

下面六项均已在开发分支实现。M1–M4 记录会话与工作流的共用能力，M5–M6 记录飞书如何使用这些能力。验收时按实际入口走查。

## M1 · 独立会话与项目会话树

在 `/workbench` 或 `/workspaces` 选择项目，也可以从 `/conversations/new` 开独立会话。侧栏点项目展开会话树，按最近活动排序。项目可只填名称，多个项目可以关联同一目录。会话、草稿与检索权限按项目 ID 隔离。

**回归**　在 `/workspaces/:projectId` 下创建两个会话，切回 `/conversations/:conversationId` 核对草稿。旧主会话有消息时保留为普通会话。核对旧库备份、迁移失败回滚及同名项目隔离。见[导航](../guides/navigation.md)和[存储](../../architecture/desktop-storage.md)。

## M2 · 双模型与任务派发

在 `/settings/models` 分别配置会话模型与常驻模型。会话内改选只影响当前会话。切换默认和常驻视图不改变接收授权。常驻调用先核对来源、项目、端点与预算，超额或断连不能改用会话模型。

**回归**　普通问答直接回复。在开启本机保存、模型支持工具调用的项目会话提出多目标任务，先核对计划，再确认派发。查看进展不应重复派发。见[设置与预算](../model-defaults.md)。

## M3 · 工作 Session 与任务调度

工作 Session 是单个目标的执行记录。一个计划最多六个目标，最多两个同时执行。依赖未满足时只阻塞相关任务。用户可单独取消，重启后中断任务暂停，核对后再续办。

**回归**　同时派发两项独立工作和一项依赖任务。取消其中一项，检查无关任务仍能完成，迟到结果不能覆盖取消决定。重启不重复发起模型调用。见[调度测试](../../../tests/test_work_sessions.py)。

## M4 · 工作流接续与上下文复制

常驻列表 `/workspaces/:projectId/workflows` 显示任务摘要和状态，点击原地展开。将已完成的工作流带入同项目新会话或已有会话，发送前可移除，只随下一条消息带入。其他会话不会自动收到内容。要采用哪些建议直接在对话中说明。

**回归**　查看和复制均不触发推理。核对精简摘要中的目标、有效事实、引文和待确认项。撤权、过期或跨项目时拦截无效引用。删除会话保留原工作流。复制后由用户自行粘贴，不启动外部任务。见[本机引用与复制](../../architecture/workflow-session.md)。

## M5 · 飞书个人账号与关注范围

在 `/settings/connections` 使用[个人账号](../guides/personal.md)登录并关注私聊或群聊。项目范围默认包含全部已授权项目，手选一个可固定归属，多选限制模型候选。每群独立配置触发策略，默认「@ 我或点名」，称呼默认取飞书名。本次接收可单独允许本人消息。

**回归**　登录、关注和开启接收分别核验。未授权聊天不读取。检查群规则未命中时不调用模型，停用接收后清空临时消息。使用已保存的连接可[自动恢复上次的接收状态](../guides/personal.md#重启后恢复和补拉)。个人账号路径不依赖 Bot。

## M6 · 消息判断与工作流触发

「常驻 → 消息」`/messages` 展示关注聊天的原文、触发状态和依据。区分本机过滤、模型判断与调用失败。模型根据语义判断任务、责任人和项目，依据引句须能匹配脱敏正文。中文消息使用中文判断和草稿。

每个聊天默认关闭自动创建。开启后只为后续符合条件的新消息自动创建工作流。闲聊、责任人或项目不明时不自动创建。用户也可选择单条有效消息，核对项目后手动创建。

ALDER 按排查、调研、规划、起草、评审或通用任务准备本机草稿，不代发消息、不写项目文件。消息页通过 `/workspaces/:projectId/workflows/:flowId/sessions/:sessionId` 定位对应工作流。

**回归**　用[消息样例](../guides/replay.md)检查开关隔离、改期、取消、去重、过期和越界拒绝。核对[触发规则](../guides/feishu.md)，把模拟回放和真实账号验证分开记录。

## 兼容入口回归

旧地址用于检查兼容跳转，不作为新的产品入口。`/history`、`/history?status=waiting_approval` 和 `/runs/:runId` 继续核对历史运行和授权边界。

| 地址组 | 预期 |
| --- | --- |
| `/capabilities`、`/workspaces/stations/:stationId`、`/workspaces/stations/:stationId/new`、`/workspaces/stations/:stationId/editor` | 回到可访问的项目选择，不复建站点 |
| `/workspaces/:projectId/overview`、`/workspaces/:projectId/conversations`、`/workspaces/:projectId/conversations/new`、`/workspaces/:projectId/editor` | 保留原项目归属，核对编辑草稿 |
| `/settings/preferences`、`/settings/privacy`、`/settings/runtime` | 保存偏好不改变模型授权 |
| `/history?view=runs`、`/history?view=reports`、`/runs/:runId?view=permissions`、`/runs/:runId?view=report`、`/runs/:runId?view=sources`、`/runs/:runId?view=data` | 已有任务按权限恢复，未知视图退回详情 |

[模拟对照记录](../../workflows/steward-101.md) · [后续验收](../release_1.0.2/roadmap.md)

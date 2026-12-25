# ADR-0018 · 让用户按本次参考决定下一步

**设计已采纳，待实施。** 延续 [ADR-0006 的自由会话](0006-conversation-first.md)、[ADR-0009 的研究引导](0009-guided-research.md)与 [ADR-0017 的逐次组装](0017-context-engineering.md)。先在本机完成可核对的参考选择和引导，再接入云端优化。

## 为什么一起设计

用户问「下周拍什么」，又排除了上月报告。如果旧摘要还包含上月结论，模型会继续据此推荐。如果侧栏还提示回答旧问题，用户可能为已经放弃的方案做决定。参考资料、引导问题和任务都需要知道自己依据哪一版输入。

## 决定

1. 会话服务先核权，由 Context Manager 生成带版本的输入清单。会话展示「本次参考」，解释用什么、没用什么和原因。用户只调整意图，服务重算。对话历史、这次送模的内容、长期记忆分别处理。
2. 引导服务根据当前目标、可用证据和缺口选择下一步。能回答就回答。只有会改变结果且无法从已获准信息判断的问题才打断用户。可选项允许跳过，必要项可暂缓或缩小目标。
3. 草稿问题、运行中决策、文件审批各有责任方。侧栏「等你处理」只汇总仍有效的待办，回到原会话或审批页。用户的选择只对所见版本有效。
4. 上下文清单、引导、任务共享引用，禁止将审批、授权能力或远端会话句柄写入摘要。界面只展示可核对的来源和取舍，不展示模型内部推理。

## 借鉴与取舍

对照 [Alma 0ce2c61](https://github.com/yetone/alma/tree/0ce2c61bf70928e66ef3a58d89cb51d035fc4d2a) 的实现和本机合成测试，采用下列交互与验证思路。ALDER 保留 Tauri、Python Sidecar 和项目权限模型。

| 参考实现 | 在 ALDER 的取舍 |
| --- | --- |
| [图片取舍](https://github.com/yetone/alma/blob/0ce2c61bf70928e66ef3a58d89cb51d035fc4d2a/desktop-native/internal/app/e2e_cv_ctximgs_test.go)与[会话窗口复盘](https://github.com/yetone/alma/blob/0ce2c61bf70928e66ef3a58d89cb51d035fc4d2a/postmortem/488-a-window-picked-for-one-chat-was-every-chats.md) | 先支持表格、报告和项目背景，调整只作用于当前请求或明确选定的会话 |
| [容量观测](https://github.com/yetone/alma/blob/0ce2c61bf70928e66ef3a58d89cb51d035fc4d2a/electron/contextLimits.ts)与[结构化摘要](https://github.com/yetone/alma/blob/0ce2c61bf70928e66ef3a58d89cb51d035fc4d2a/electron/compaction-checkpoint.ts) | 按端点隔离计量，复核约束和证据。临时对话不默认归档全文 |
| [待办分类](https://github.com/yetone/alma/blob/0ce2c61bf70928e66ef3a58d89cb51d035fc4d2a/desktop-native/internal/app/lead_unread.go)、[问题卡](https://github.com/yetone/alma/blob/0ce2c61bf70928e66ef3a58d89cb51d035fc4d2a/electron/tools/askUserQuestion.ts)与[草稿找回](https://github.com/yetone/alma/blob/0ce2c61bf70928e66ef3a58d89cb51d035fc4d2a/desktop-native/internal/app/ux_qreturn.go) | 推荐项用稳定 ID。过期后可找回仍允许保留的手写内容，不自动提交 |
| [技能筛选](https://github.com/yetone/alma/blob/0ce2c61bf70928e66ef3a58d89cb51d035fc4d2a/electron/turn-skill-gate.ts) | 展示、检索、加载和实际调用共用本轮范围，调用前重新核权 |

只展示 Token 仪表会让人难以解释资料缺口。固定问卷又会重复询问已知条件。选择按缺口引导的代价是需要追踪派生来源、处理迟到事件，并为同一问题提供离线分支。见[交互样例](../architecture/guided-conversation.md)、[版本契约](../contracts/context-guidance.md)与[交付次序](../plan/README.md)。

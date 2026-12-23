# 质量巡检与已知问题

要做一次质量巡检，从[巡检规程](audit.md)开始。要跟进登记过的缺口或技术债，看[质量债务记录](debt.md)。判断依据在[黄金原则](principles.md)。

## 2026-12-23 · 首版实现前后的交叉检查

按[巡检规程](audit.md)对照 1.0.0 至 1.5.0 的开发步骤、学习清单、目录与导航。以下是本轮需要在后续验收中保留的约束。

| 问题 | 处理与复查入口 |
| --- | --- |
| 会话与任务共用历史，清空过滤后无法区分两者 | [导航表](../architecture/desktop-navigation.md)区分默认会话、全部任务和待审批。会话可以没有任务 |
| 打开旧记录可能触发重算 | [偏好失效](../plan/release_1.1.0/roadmap.md)只标记不可审批，重算需主动发起。通知和建议都按可信引用定位 |
| 未接通功能先出现空页面，首版协议提前考虑分块 | 评测视图随 M6 数据开放。大计划先分页查看，超限审批整份拒绝，见[命令草案](../plan/release_1.0.0/skeleton.md) |
| 目录树将组件挂在文件下，抽读状态与枚举不符 | [组件树](../architecture/desktop-modules.md)按实际目录重排。跟踪 [M2](../plan/release_1.0.0/m2.md) 的损坏 PDF 用例到 `FileReadStatus.CORRUPTED` |

`./dev/test.sh` 覆盖计划路由模板与阶段编号，也验证工具读写隔离。它不能证明 M5 尚未实现的页面跳转行为。

[桌面验证记录](../workflows/verification.md)涵盖应用包自检、双语切换与 IPC 进程生命周期。

**目前有什么证据？** [路由测试](../../tests/test_agent_links.py)覆盖 `AGENTS.md` 与 `harness/` 链接有效性，[架构边界测试](../../tests/test_architecture_boundaries.py)通过 AST 锁死读写隔离与分层依赖，[枚举同步测试](../../tests/test_enum_sync.py)保证前后端 8 组规范枚举完全一致。业务能力的完成条件见[版本计划](../plan/README.md)；实际运行并留下证据后，再标记完成。

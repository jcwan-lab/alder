# 1.1.0 · 由用户确认的个人记忆

**[工作空间计划](../../architecture/workspace.md)**　在已确认的项目背景之上增加可暂停的项目偏好和背景更新建议。用户可单独同意记住规则或查看 Markdown 修改差异。目录整理偏好保留兼容回归。

[开发方案](roadmap.md) · [学习与实践](learning.md) · [版本总览](../README.md)

**[Sandbox 验收目标](../../architecture/sandbox.md)**　偏好只能调整允许的默认值。项目转换、撤权和遗忘后须重新检查来源可见性。

**已实现 M1–M3 核心闭环并完成本机自动化验证。** 目标是让用户在同一工作站/项目做研究或整理同一已授权目录时少回答一次重复问题，仍能随时查看、编辑、暂停或忘记该规则。

### 当前进度（1.1.0）

- **M1（契约与持久化）**：已落地 [preferences.py](../../../src/alder/contracts/preferences.py) 与 [storage/preferences.py](../../../src/alder/storage/preferences.py)，在应用 `tasks.sqlite3` 中幂等建表，保留旧任务且零自动推断，支持幂等确认与乐观锁版本控制。
- **M2（隔离匹配与协议）**：已落地纯函数匹配模块 [src/alder/memory/](../../../src/alder/memory/)、[services/preferences.py](../../../apps/sidecar/services/preferences.py)、5 条 Sidecar/Tauri 具名命令与 [Rust 协议校验](../../../apps/web/src-tauri/src/sidecar/preferences.rs)；文件任务 `approve` 强制校验待审偏好版本与状态。
- **M3（管理、遗忘与端到端联动）**：已落地 `/settings/preferences` 管理页（全局暂停、逐条暂停/编辑/忘记、来源任务追溯）、报告页工作站/项目级「下次也这样看」确认与默认视图/冲突提示、文件任务提问命中与回执保存闭环及历史页命中标注。详见[验证记录](../../workflows/verification.md)。

> 「下次也比较发布满七天的作品。」助手展示适用项目、方法和样例。用户确认后，下次计划注明采用了哪条偏好。

**研究目标**　承接[研究 MVP](../release_1.0.1/README.md)。用户可在报告上确认「这个项目以后比较同体量账号，先看一页简报」。只记[内置方法](../../architecture/skill-workflow.md)允许覆盖的输入默认值和展示偏好。不能改写 Workflow、工具白名单、核验规则或 Judge 阈值。项目切换或用户拒绝时不沿用，绝不保存联网许可。

## 开发顺序

1. **保存偏好。** 在 `src/alder/contracts` 定义偏好内容、目录范围、来源任务、确认时间和版本。`apps/sidecar/services` 通过 IPC 接收确认、修改和删除，SQLite 迁移由 `src/alder/storage` 管理。旧任务默认不产生偏好。
2. **按需读取。** 在 LangGraph 构建上下文前，按当前目录权限筛选已确认偏好。安全策略优先，当前指令可覆盖默认偏好。冲突无法消解时提示用户。单次覆盖不改写长期规则。
3. **让用户核对。** 在 `apps/web` 的历史与设置页展示来源和命中理由。删除偏好时清理检索缓存，恢复待审任务时重新检查适用性，有影响的旧计划须重新确认。

## 验收

- 在目录 A 确认规则，重启后 A 可复用，目录 B 不命中。拒绝保存后，下一次整理不出现候选记录。
- 删除、禁用记忆或撤销目录授权后，新任务不再引用相关偏好。已保存的审计记录与可检索记忆分开管理。
- 关闭记忆后可按 1.0.0 完成一次独立整理和撤销。历史文件片段不批量写入长期记忆。

本版只保存明确确认的偏好。跨任务知识检索留给 [1.5.0](../release_1.5.0/README.md)。下一步是[自定义技能和工具接入](../release_1.2.0/README.md)。返回[路线图](../README.md)。

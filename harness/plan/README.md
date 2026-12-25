# ALDER 开发与学习计划

**当前只推进 [1.1.0 个人工作站](release_1.1.0/README.md)。** 自由会话仍可直接用。已注册仓库、空白创作和办公资料共享项目模型。背景编辑是可选工具，工作站不要求用户再学一套 IDE。详见[双路径决策](../decisions/0021-workspace-origins.md)和[场景](../architecture/workspace.md)。

[M3 整体验收](release_1.1.0/acceptance.md)已开放本机走查。双路径入口已接入。目录站「新建任务」直达首问，空白站「新建项目」承接共创背景。两者共用项目、会话和授权服务。

## 四阶段交付顺序

| 顺序 | 对应里程碑 | 用户能完成什么 |
| --- | --- | --- |
| 1 · 入口和会话稳定性 | M2.1 | 登记目录或从空白共创，直接建项目聊天，遇到长回答或请求失败仍能继续 |
| 2 · 项目连续性 | M2.2–M2.3 | 确认本次参考，在正确项目找回背景、已确认偏好和获准保留的历史 |
| 3 · 授权只读协作 | M2.4 | 授权后询问仓库或办公资料，打开回答依据，随时停止 |
| 4 · 背景共创与整体验收 | M2.5、M3 | 按需采纳背景修改，跨会话继续，撤回授权或忘记后旧资料不再进入请求 |

[开发与通过条件](release_1.1.0/roadmap.md) · [配套练习](release_1.1.0/learning.md) · [验证记录](../workflows/verification.md)。阶段是交付顺序，原 M 编号继续用于追溯。研究 MVP、预置 Skill、自定义方法、云端续接和高级缓存转入候选，不阻塞工作站验收。

## 按版本找任务与练习

1.0.1 是暂缓的研究 MVP 内部编号。各版按同一组 M 编号对应开发和学习。1.2.0 起均为规划。

| 版本与范围 | 开发步骤 | 学习与验收重点 |
| --- | --- | --- |
| [1.0.0 首版基线](release_1.0.0/README.md) | [M1–M6](release_1.0.0/roadmap.md) | [工具隔离、审批、恢复与打包](release_1.0.0/learning.md) |
| [研究 MVP（暂缓）](release_1.0.1/README.md) | [M1–M6](release_1.0.1/roadmap.md) | [引导、来源、复算与报告核验](release_1.0.1/learning.md) |
| [1.1.0 个人工作站](release_1.1.0/README.md) | [M1–M3](release_1.1.0/roadmap.md) | [双路径、记忆、只读检索与遗忘](release_1.1.0/learning.md) |
| [1.2.0 项目成果与受控变更](release_1.2.0/README.md) | [M1–M4](release_1.2.0/roadmap.md) | [版本管理、引用、导出与补丁](release_1.2.0/learning.md) |
| [1.3.0 macOS 集成](release_1.3.0/README.md) | [M1–M4](release_1.3.0/roadmap.md) | [成果定位、单实例与回执恢复](release_1.3.0/learning.md) |
| [1.4.0 主动提醒](release_1.4.0/README.md) | [M1–M4](release_1.4.0/roadmap.md) | [成果复盘订阅、去重和可控时钟](release_1.4.0/learning.md) |
| [1.5.0 工作续办](release_1.5.0/README.md) | [M1–M4](release_1.5.0/roadmap.md) | [跨版本证据、续办与预算](release_1.5.0/learning.md) |

**暂不排期**　原 1.2.0 的[自定义方法与 MCP](candidate_methods/README.md)保留[八阶段设计](candidate_methods/roadmap.md)和[配套练习](candidate_methods/learning.md)。受控命令与实际测试需另行设计隔离与授权，研究 Skill 和自动交付也不随文件写入开放。

暂停新建预置研究，保留旧报告、任务恢复和权限复核。文件整理暂停新增入口，保留[存量任务恢复和安全回归](release_1.0.0/m4-filing.md)。首轮范围不含多人云服务、通用桌面操控、自动上传私人资料或免审批改文件。

## 更新计划时改哪里

- 版本页记录范围、依赖、当前进度和缺口。`roadmap.md` 写实施顺序和完成条件，`learning.md` 写练习。只勾选实际完成项。
- 实现前查[代码地图](../architecture/README.md)、[接口契约](../contracts/README.md)和[风险分级](../boundaries/README.md)。跨版本取舍写入[决策记录](../decisions/README.md)。
- 验收用合成样本和临时目录。将阶段、命令、预期与实测差异、证据和下一步记在[验证指南](../workflows/verification.md)，版本页链接到记录。用户可见的阶段完成后同步[英文](../../README.md)与[中文](../../README_zh.md)进度。

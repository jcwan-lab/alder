# ADR-0010 · 用内置 Skill 封装研究方法

下文原定的 1.2.0 自定义方法和 MCP 已归入[候选计划](../plan/candidate_methods/README.md)，排期见 [ADR-0021](0021-workspace-origins.md)。

后续演进见 [ADR-0019](0019-general-assistant.md)。研究是通用会话中的专业场景，工作站可以承载代码、文档或混合项目。

**设计已采纳，待实施。** 延续 [ADR-0009](0009-guided-research.md) 的引导体验和 [ADR-0007](0007-agent-execution-layers.md) 的运行边界。研究 MVP 随包提供方法，用户无需安装扩展、写提示词或编排流程。

## 为什么需要这层

比较模型要对齐测试划分，比较博主要对齐观察窗。两者都要核对来源、复算并说明局限。如果分别在 React、图节点与评测里维护这套知识，用户看到的承诺容易与实际核验脱节。

## 决策

- 一个版本化 Skill 集中定义适用目标、引导、步骤、所需能力、交付模板和评价标准。既有 ResearchPreset 作为面向界面的投影，多个入口可以共用一份方法。
- Workflow 声明允许的步骤与分支。Agent Loop 组装受控研究图，Tools 提供获准的原子能力。Agent Runtime 只负责执行保障。任务服务掌握授权与业务状态。
- 先做确定性校验，再按授权调用 LLM Judge 复核语义。模型无权放宽校验或直接驱动工具。没有模型仍可交付可复算的局部结果。
- [研究 MVP](../plan/release_1.0.1/roadmap.md) 先验证单一内置方法，再扩至五类。原定 1.2.0 的[方法管理和 MCP](../plan/candidate_methods/roadmap.md) 暂缓。[1.5.0](../plan/release_1.5.0/roadmap.md) 才组合方法、从历史提炼个人 Skill。

## 备选方案与代价

只写一段提示词容易试验，难以复现中断步骤和数字。按场景各写一套图会重复实现预算、恢复和取证。通用脚本插件会扩大本地执行权限。首轮采用有限的声明式步骤，新增算子仍需代码评审。

因此要维护包格式、版本兼容、证据引用和人工标注集。升级后无法复现原版本时保留可见快照，提示重新规划。具体影响见[模块与执行流程](../architecture/skill-workflow.md)和[数据契约](../contracts/skill-workflow.md)。

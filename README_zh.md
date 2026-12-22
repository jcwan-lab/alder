<h1 align="center">ALDER</h1>

<p align="center">
  <strong>A</strong>gentic <strong>L</strong>ocal <strong>D</strong>ocument <strong>E</strong>xecution &amp; <strong>R</strong>ollback
</p>

<p align="center">
  <a href="README.md">English</a> | 简体中文
</p>

---

**ALDER** 是一个本地优先（Local-First）的垂域 Agent 工作台，专注于安全治理个人电脑中杂乱无章的本地文件——如 `Downloads/`、电子发票、合同、扫描件、技术 PDF 与截图。ALDER 不允许大模型直接修改磁盘，而是将**只读 Agent 巡检规划**与**人工审批后的确定性事务执行及一键回滚**彻底解耦。

| 字母 | 含义 | 对应的核心能力 |
| --- | --- | --- |
| **A** | **Agentic · 受控执行循环** | 自研轻量 Agent Runtime：有限步规划、工具调用、死循环检测、失败恢复与全链路 Trace 回放 |
| **L** | **Local · 本地优先与隐私脱敏** | 原始文件留在本地；调用云端 API 前先做最小片段裁剪与本地 PII 脱敏，或切换本机 Ollama/vLLM 实现物理零外发 |
| **D** | **Document · 渐进式文档抽读** | 面向大目录与长文档的上下文工程：按需读取元数据与片段，提炼结构化 `FileCard` 并裁剪原始文本 |
| **E** | **Execution · 事务化 HITL 执行** | 读写严格隔离：Agent 仅产出结构化 `ChangePlan`，经断点挂起与前端 Diff 审批后由确定性执行器原子提交 |
| **R** | **Rollback · 一键回滚与沙箱评测** | 写入前落盘 `UndoLog` 支持一键回滚；配套类 SWE-bench 的确定性沙箱 Eval 基准量化每次改动收益 |

> **当前阶段**　背景定义与 Harness 建制中 · [1.0.0 版本计划](harness/plan/release_1.0.0/README.md) · [项目背景说明](harness/plan/release_1.0.0/background.md) · [Agent 工作指南](AGENTS.md)
>
> **使用提示**　ALDER 目前处于初始立项与架构文档阶段，业务代码尚未开始实现。所有设计以 `harness/` 下文档为准。

---

## 开发进度与当前能力

| 阶段 | 范围 | 状态 |
| --- | --- | --- |
| **Phase 0 · 立项与 Harness 基建** | 项目背景、核心术语、架构蓝图、首份 ADR、`AGENTS.md`、风险分级与文档路由校验测试 | 进行中 |
| **Release 1.0.0 · 本地 MVP 闭环** | 本地 FastAPI + SQLite/PostgreSQL + React 工作台、带本地 PII 脱敏的只读巡检 Runtime、Checkpoint HITL Diff 审批、原子执行与一键回滚、基础沙箱 Eval | 规划中 |
| **Release 1.1.0 · 进阶 Agent 工程** | 多本地 MCP Server 编排、长期归档规则记忆、上下文裁剪消融对比、间接提示词注入安全 Eval 套件 | 规划中 |

---

## 为什么做 ALDER？

几乎每个人电脑里都有失控的下载目录、电子发票、合同扫描件和未命名 PDF：

1. **固定脚本解决不了**：按后缀名或日期归档毫无语义，脚本分不清一份 PDF 是“高铁报销发票”“租房合同”还是“技术论文”，也无法结合已有目录习惯和文件内容冲突动态调整方案。
2. **裸奔调大模型太危险**：直接把大目录和不可信 PDF 塞进上下文，既会引发上下文膨胀（Context Rot）和 Token 浪费，又可能因幻觉或文档内藏的间接提示词注入导致误删、错移文件。
3. **ALDER 的工程解法**：
   - **本地优先、最小外发**：原始文件与目录不托管到任何第三方 SaaS；连云端模型 API 时仅发送经截断与本地 PII 脱敏的最小片段，且 Trace 全程透明可审计；切换至本机 Ollama/vLLM 端点即可实现物理零外发。
   - **架构级读写隔离**：Agent 运行时仅持只读工具，产出结构化 `ChangePlan` 后持久化状态并挂起；只有经你在本地 Web 界面逐条审阅 Diff 并批准的操作，才会交由确定性事务引擎原子落地并记录 `UndoLog`。
   - **确定性沙箱 Eval 驱动迭代**：每次优化 Prompt、上下文策略或工具链路，都在隔离沙箱目录上跑自动化状态树断言与安全测试，用客观指标证明改动确实变好。

更完整的立项背景、非目标边界与分阶段验收标准，见 [项目背景与问题边界](harness/plan/release_1.0.0/background.md) 和 [1.0.0 版本计划](harness/plan/release_1.0.0/README.md)。

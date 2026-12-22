# 0001 · 本地优先形态与读写硬隔离架构

**状态**：已采纳 · 2026-12-22  
**影响范围**：整体运行形态、Agent Runtime 权限边界、HITL 审批流与执行器拆分

## 结论先行

1. **运行形态采用 Local-First Web App**：后端与数据全部运行在用户本机，用户自填 LLM API Key，浏览器访问 `localhost` 完成交互、Diff 审批与 Trace 回放；不做公网多租户 SaaS。
2. **权限模型采用架构级读写硬隔离**：Agent Runtime 仅持有只读工具，只能产出结构化 `ChangePlan`；一切磁盘写操作必须经由 `Checkpoint` 挂起与人工审批后，交由不含 LLM 调用的确定性 `Sandbox Executor` 预写 `UndoLog` 并原子提交。

## 背景

ALDER 要治理的是用户个人电脑上高敏感的发票、合同、扫描件与下载目录，同时需要抵御两类核心 Agent 风险：

- **模型不可靠性**：幻觉误判文件类别、重名覆盖或中途失败导致目录处于半损坏状态。
- **间接提示词注入（Indirect Prompt Injection）**：外部下载的 PDF/文本内容本身可能嵌入恶意指令，诱导模型执行越权读写或破坏性操作。

此外，ALDER 也是面向 Agent 工程师能力的独立实战项目，需要将精力集中在 Agent Runtime、上下文工程、MCP Client、HITL 与确定性 Eval 上，避免陷入公网 SaaS 的多租户、计费与云端 OAuth 审核泥潭。

## 考虑过的备选方案

| 方案 | 优点 | 未采用原因 |
| --- | --- | --- |
| **A. 公网多用户 Web SaaS** | 分享演示门槛低 | 个人敏感发票/合同用户不敢上传；引入大量与 Agent 核心无关的多租户、鉴权与公网成本控制负担 |
| **B. 纯本地 CLI 工具** | 启动最轻、零前端开发 | 目录树 Diff 审批、逐条微调路径、Trace 可视化回放与 Eval 对比在纯终端里体验极差 |
| **C. 给 Agent 开放直接写盘工具，仅靠 Prompt 约束“写前问人类”** | 实现最省事 | 软约束无法防御间接提示词注入与模型越权调用，也难以提供事务级原子提交与可靠回滚 |

## 最终选择理由

- **Local-First Web App** 兼顾数据隐私、零外部账号摩擦、天然适配本地 `stdio` MCP Server，同时用本地 Web 界面把 HITL Diff 审批与 Trace 可观测性做到生产级体验。
- **读写硬隔离 + Plan-as-Data** 把安全边界从“提示词祈祷”下沉到“代码与类型边界”：即便 Agent 被恶意 PDF 完全注入，它最多生成一份荒谬的 `ChangePlan` 并在审批界面被人工与路径校验器当场拦截，永远无法静默动磁盘。
- **确定性执行器 + `UndoLog`** 让每次提交可预演、可校验哈希、可一键回滚，也为确定性沙箱 Eval 提供了清晰的状态边界。

## 代价与约束

- 增加了 `ChangePlan` 序列化、PostgreSQL `Checkpoint` 状态机与 `UndoLog` 回滚逻辑的开发量。
- 要求前后端严格共享强类型契约，禁止在 Runtime 与 Executor 之间打通隐式写通道。见[架构蓝图](../architecture/README.md)与[风险区清单](../boundaries/zones.md)。

# 0003 · 用 LangChain 适配模型与工具，用 LangGraph 编排任务

**状态** 已采纳，2026-12-23。计划从 [1.0.0 M2 至 M4](../plan/release_1.0.0/roadmap.md) 分步接入。M2 已引入 `langchain-core` 的工具接口，合成票据已通过 LangGraph 验证循环。真实模型适配留待 M3。

## 背景与决定

首版要让助手按文件内容选择不同工具，在等待人工审批时可退出，随后从原任务继续。模型可以换，文件处理规则和审批记录要保持稳定。

- **LangChain** 适配模型、消息和工具。沿用 [Planner](../../src/alder/agent_loop/planner.py) 边界，将 Pydantic 参数模型暴露给已选定的工具。工具调用落地前再由 ALDER 校验名称、参数、目录范围和预算。
- **LangGraph** 提供显式状态图、条件路由、快照和中断恢复。用 `run_id` 作为Sidecar 指定的 `thread_id`。在审批节点等待，恢复后只返回决定和对应计划标识。
- **ALDER** 掌握任务、权限、上下文裁剪、审批记录、执行和撤销。只有 Sidecar 业务层可发起恢复与执行。前端、数据库业务表和执行器不依赖 SDK 消息类型。

## 为什么选这条路径

纯手写循环便于试验，但还要自行实现暂停、持久化和恢复。仅使用预置 Agent 循环能快速集成工具，难以直接展示每次校验失败、预算耗尽和审批挂起的分支。选择 LangChain 组件配合一张显式 LangGraph 图，避免同时维护两个循环、两份会话状态。

## 代价与约束

- **两类持久化记录需要核对。** 图快照负责从哪里继续。任务表和审批记录决定用户允许做什么。两边不一致时停止执行，按[恢复设计](../plan/release_1.0.0/runtime-and-safety.md)核对。
- **恢复会重跑中断节点。** 中断前不移动文件、不创建新审批、不发送通知。文件执行器在图外，由服务校验审批版本并取得唯一执行权后调用。
- **调试数据同样涉及隐私。** 模型密钥、服务连接、大段原文不进快照。默认关闭外部追踪，沿用本机 `RunTraceStep` 与沙箱评测。
- **依赖按里程碑引入。** M2 接入 LangChain 工具。M3 引入 LangGraph 与匹配模型的适配包。M4 配置持久化快照后端。实现时用 `uv` 锁定兼容版本，保留模拟模型与隔离存储测试。M1 的执行器保持零模型依赖。

## 参考

[LangChain 模型](https://docs.langchain.com/oss/python/langchain/models) · [工具](https://docs.langchain.com/oss/python/langchain/tools) · [LangGraph Graph API](https://docs.langchain.com/oss/python/langgraph/graph-api) · [持久化](https://docs.langchain.com/oss/python/langgraph/persistence) · [中断与节点重放](https://docs.langchain.com/oss/python/langgraph/interrupts)

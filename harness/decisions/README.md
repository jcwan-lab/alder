# 架构决策记录（ADR）

- [0001 · 本地优先形态与读写硬隔离架构](0001-local-first-and-read-write-isolation.md) — 读写隔离继续有效，入口由 0004 更新
- [0002 · 个人桌面助手共用一个本机任务服务](0002-personal-desktop-assistant.md) — 共用任务状态继续有效，进程架构由 0004 更新
- [0003 · LangChain 适配模型与工具，LangGraph 编排任务](0003-langchain-langgraph.md) — 已采纳，计划于 1.0.0 实施
- [0004 · Tauri、Python Sidecar 与私有 IPC](0004-desktop-sidecar.md) — 已采纳，从首版起使用桌面入口和本机 SQLite
- [0005 · 用任务 ID 统一桌面导航](0005-task-navigation.md) — 已采纳，保留任务详情地址，默认入口由 0006 调整
- [0006 · 自由会话承载工作，任务记录具体操作](0006-conversation-first.md) — 已采纳，首版引入会话、引导和独立文件审批

当一个技术或架构决定会跨版本生效、约束安全边界，或替代既有方案时，在本目录新增 ADR：

1. 一份记录只回答一个核心决策，文件名采用 `NNNN-short-title.md`。
2. 写清背景、考虑过的备选方案、最终取舍理由、代价以及受影响模块，并在这里登记入口和状态。
3. 后续推翻或演进旧决定时，保留旧文件并链接到新记录，让接手者能还原当时的上下文。

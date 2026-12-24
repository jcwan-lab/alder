# 0007 · 分离图执行、决策循环与工具

**已采纳。** 延续 [ADR-0003](0003-langchain-langgraph.md) 的 LangGraph 和 LangChain 选型。运行层、决策循环和工具同级，Python 包的组织方式见 [ADR-0008](0008-python-source-layout.md)。

## 决定

- `src/alder/runtime` 驱动传入的图，按任务隔离运行上下文，管理暂停和恢复。当前实现支持进程内检查点。M4 再接入持久化。
- `src/alder/agent_loop` 负责决策、条件边、工具预算和终止。它定义算法，使用运行层执行算法。
- `src/alder/tools` 接受已授权的读取接口。参数和返回建模在工具旁边，单项能力可脱离循环独立测试。
- Sidecar 服务持有业务授权、审批和任务状态。Rust 管理窗口和子进程，文件执行器独立负责真实的变更和补偿。

## 代价

统一放入 runtime 包能减少导入路径，但容易混淆任务恢复和策略决策。拆分之后要保留清晰的组装入口和[静态依赖检查](../../tests/test_architecture_boundaries.py)。首版继续共用一个进程，不增加网络服务。参见[源码对照和恢复示例](../architecture/agent-runtime.md)。

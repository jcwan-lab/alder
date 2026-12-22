# 质量巡检与已知问题

要做一次质量巡检，从[巡检规程](audit.md)开始。要跟进登记过的缺口或技术债，看[质量债务记录](debt.md)。判断依据在[黄金原则](principles.md)。

**目前有什么证据？** [路由测试](../../tests/test_agent_links.py)覆盖 `AGENTS.md` 与 `harness/` 链接有效性，[架构边界测试](../../tests/test_architecture_boundaries.py)通过 AST 锁死读写隔离与分层依赖，[枚举同步测试](../../tests/test_enum_sync.py)保证前后端 8 组规范枚举完全一致。业务能力的完成条件见[版本计划](../plan/README.md)；实际运行并留下证据后，再标记完成。

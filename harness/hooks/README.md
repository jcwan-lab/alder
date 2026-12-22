# 哪些检查会自动运行？

当前 Phase 0 已具备机械可验证的文档路由与死链检查，位于 [test_agent_links.py](../../tests/test_agent_links.py)。本地复跑方式和巡检节奏见[巡检规程](../quality/audit.md)。

| 检查项 | 触发位置 | 命令 | 失败含义 |
| --- | --- | --- | --- |
| 文档路由与相对链接校验 | 本地手动（后续接入 GitHub Actions） | `pytest -v tests/test_agent_links.py` | `AGENTS.md` 漏登记 `harness/` 一级目录，或存在断链 |
| AST 架构依赖红线校验 | 本地手动（后续接入 GitHub Actions） | `pytest -v tests/test_architecture_boundaries.py` | `runtime` 导入 `executor.engine`、`executor` 导入 LLM/runtime 或 `routers` 直连 ORM |
| Python / TS 枚举同步校验 | 本地手动（后续接入 GitHub Actions） | `pytest -v tests/test_enum_sync.py` | `packages/contracts/enums.py` 与 `apps/web/src/core/enums/index.ts` 不一致 |

## 登记新的 Hook

后续每新增一项自动检查（如类型检查、枚举同步校验、沙箱路径安全测试、GitHub Actions 定时巡检或 PR 门禁），须在此登记：

1. 触发事件与适用路径；
2. 配置位置与本地复跑命令；
3. 失败时的阻断行为与排查入口。

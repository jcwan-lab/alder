# 哪些检查会自动运行？

当前已具备文档路由与死链检查，位于 [test_agent_links.py](../../tests/test_agent_links.py)。本地复跑方式和巡检节奏见[巡检规程](../quality/audit.md)。

| 检查项 | 触发位置 | 命令 | 失败含义 |
| --- | --- | --- | --- |
| 文档路由与相对链接校验 | 本地手动（后续接入 GitHub Actions） | `pytest -v tests/test_agent_links.py` | `AGENTS.md` 漏登记 `harness/` 一级目录，或存在断链 |
| AST 架构依赖红线校验 | 本地手动（后续接入 GitHub Actions） | `pytest -v tests/test_architecture_boundaries.py` | `runtime` 导入 `executor`、`executor` 导入 LLM/runtime 或 IPC 直接依赖执行器 |
| Python / TS 枚举同步校验 | 本地手动（后续接入 GitHub Actions） | `pytest -v tests/test_enum_sync.py` | `packages/contracts/enums.py` 与 `apps/web/src/core/enums/index.ts` 不一致 |
| M1 契约与沙箱安全 | 本地开发和阶段验收 | `./dev/test.sh tests/test_contracts.py tests/executor` | 拒绝条件、日志或恢复路径异常，按 [M1](../plan/release_1.0.0/m1.md) 排查 |
| M2 只读工具与脱敏 | 本地开发和阶段验收 | `./dev/test.sh tests/runtime` | 权限、引用、解析或脱敏回归，按 [M2](../plan/release_1.0.0/m2.md) 排查 |
| 路由与版本计划 | 修改架构表、路线图和学习清单时 | `./dev/test.sh tests/test_agent_links.py` | 路由模板缺失、阶段跳号或学习清单漏项，核对[导航表](../architecture/desktop-navigation.md) |
| 桌面 IPC 与打包 | 本地开发与打包 | [验证步骤](../workflows/verification.md) | 协议、进程回收或应用包不完整 |

## 登记新的 Hook

后续每新增一项自动检查（如类型检查、枚举同步校验、沙箱路径安全测试、GitHub Actions 定时巡检或 PR 门禁），须在此登记：

1. 触发事件与适用路径；
2. 配置位置与本地复跑命令；
3. 失败时的阻断行为与排查入口。

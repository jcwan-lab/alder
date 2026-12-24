# 哪些检查会自动运行？

当前已具备文档路由与死链检查，位于 [test_agent_links.py](../../tests/test_agent_links.py)。本地复跑方式和巡检节奏见[巡检规程](../quality/audit.md)。

| 检查项 | 触发位置 | 命令 | 失败含义 |
| --- | --- | --- | --- |
| 文档路由与相对链接校验 | 本地手动（后续接入 GitHub Actions） | `./dev/test.sh tests/test_agent_links.py` | `AGENTS.md` 漏登记 `harness/` 一级目录，或存在断链 |
| AST 架构依赖红线校验 | 本地手动（后续接入 GitHub Actions） | `./dev/test.sh tests/test_architecture_boundaries.py` | 模块目录缺失、核心反向导入应用或评测、执行层或 IPC 越过读写边界 |
| Python / TS 枚举同步校验 | 本地手动（后续接入 GitHub Actions） | `./dev/test.sh tests/test_enum_sync.py` | `src/alder/contracts/enums.py` 与 `apps/web/src/core/enums/index.ts` 不一致 |
| M1 契约与沙箱安全 | 本地开发和阶段验收 | `./dev/test.sh tests/test_contracts.py tests/executor` | 拒绝条件、日志或恢复路径异常，按 [M1](../plan/release_1.0.0/m1.md) 排查 |
| M2 只读工具与脱敏 | 本地开发和阶段验收 | `./dev/test.sh tests/tools` | 权限、引用、解析或脱敏回归，按 [M2](../plan/release_1.0.0/m2.md) 排查 |
| 路由与版本计划 | 修改架构表、路线图和学习清单时 | `./dev/test.sh tests/test_agent_links.py` | 路由模板缺失、阶段跳号或学习清单漏项，核对[导航表](../architecture/desktop-navigation.md) |
| 本机文本对话 | 调整上下文、模型或会话 IPC 时 | `./dev/test.sh tests/models tests/test_sidecar.py` | 地址、轮次、会话隔离、错误恢复或返回校验回归 |
| 运行层与决策循环 | 本地开发与打包 | `./dev/test.sh tests/runtime tests/agent_loop` | 中断隔离、重放保护或调用预算异常，检查[分层](../architecture/agent-runtime.md) |
| 桌面 IPC 与打包 | 本地开发与打包 | [验证步骤](../workflows/verification.md) | 协议、进程回收或应用包不完整 |

## 登记新的 Hook

后续每新增一项自动检查（如类型检查、枚举同步校验、沙箱路径安全测试、GitHub Actions 定时巡检或 PR 门禁），须在此登记：

1. 触发事件与适用路径；
2. 配置位置与本地复跑命令；
3. 失败时的阻断行为与排查入口。

# 哪些检查会自动运行？

当前已具备文档路由与死链检查，位于 [test_agent_links.py](../../tests/test_agent_links.py)。本地复跑方式和巡检节奏见[巡检规程](../quality/audit.md)。

| 检查项 | 触发位置 | 命令 | 失败含义 |
| --- | --- | --- | --- |
| 文档路由与相对链接校验 | 本地手动（后续接入 GitHub Actions） | `./dev/test.sh tests/test_agent_links.py` | `AGENTS.md` 漏登记 `harness/` 一级目录，存在断链，或路线图路由与导航表不一致 |
| AST 架构依赖红线校验 | 本地手动（后续接入 GitHub Actions） | `./dev/test.sh tests/test_architecture_boundaries.py` | 模块目录缺失、核心反向导入应用或评测、执行层或 IPC 越过读写边界 |
| Python / TS 枚举同步校验 | 本地手动（后续接入 GitHub Actions） | `./dev/test.sh tests/test_enum_sync.py` | `src/alder/contracts/enums.py` 与 `apps/web/src/core/enums/index.ts` 不一致 |
| Python 静态检查（Ruff） | 本地开发与发布前 | `.venv/bin/ruff check apps src evals tests` | Python 语法、导入顺序或代码风格回归 |
| Python 全量测试 | 本地开发与发布前 | `.venv/bin/python -m pytest -q` | 契约、沙箱、工具、记忆、上下文、模型流式/思考过滤或 Sidecar 删除逻辑回归 |
| Web 单元测试与构建 | 修改前端核心或组件后 | `npm --prefix apps/web run test && npm --prefix apps/web run build` | 前端状态、token 上限、删除/迁移逻辑或 TypeScript/Vite 构建失败 |
| Rust 桥与打包 Sidecar 集成测试 | 修改 Tauri / Sidecar 协议或发布前 | `cargo test --locked --manifest-path apps/web/src-tauri/Cargo.toml -- --test-threads=1` | 协议校验、流式通道、删除回执、钥匙串元数据或打包子进程交互异常 |
| 桌面应用打包与自检 | 发布与真机联调前 | `npm --prefix apps/web run tauri -- build --bundles app` 后运行 `ALDER.app/Contents/MacOS/alder --check-sidecar` | 应用包不完整或内置 `alder-sidecar` 健康检查失败 |
| M1 契约与沙箱安全 | 本地开发和阶段验收 | `./dev/test.sh tests/test_contracts.py tests/executor` | 拒绝条件、日志或恢复路径异常，按 [M1](../plan/release_1.0.0/m1.md) 排查 |
| M2 只读工具与脱敏 | 本地开发和阶段验收 | `./dev/test.sh tests/tools` | 权限、引用、解析或脱敏回归，按 [M2](../plan/release_1.0.0/m2.md) 排查 |
| 运行层与决策循环 | 本地开发与打包 | `./dev/test.sh tests/runtime tests/agent_loop` | 中断隔离、重放保护或调用预算异常，检查[分层](../architecture/agent-runtime.md) |

## 登记新的 Hook

后续每新增一项自动检查（如类型检查、枚举同步校验、沙箱路径安全测试、GitHub Actions 定时巡检或 PR 门禁），须在此登记：

1. 触发事件与适用路径；
2. 配置位置与本地复跑命令；
3. 失败时的阻断行为与排查入口。

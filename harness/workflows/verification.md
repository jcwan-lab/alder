# 改完后，怎样验证？

从仓库根目录执行。先检查改动涉及的那一层，再沿受影响的调用方验证。项目当前处于 Phase 0（文档与 Harness 建制），随着 `1.0.0` 代码模块落地，按表同步启用对应层验证命令。背景说明见[中文 README](../../README_zh.md)。

| 改了哪里 | 先运行 | 当前状态 |
| --- | --- | --- |
| `AGENTS.md`、`harness/` 路由与文档链接 | `uv run pytest tests/test_agent_links.py`（或本地 `pytest tests/test_agent_links.py`） | 已启用 |
| `packages/contracts`、`packages/runtime`、`packages/executor` | 单元测试、路径穿越负向测试与事务回滚测试 | `1.0.0` 落地后启用 |
| `apps/api` | 隔离 PostgreSQL 回归测试（含 Checkpoint 重启恢复） | `1.0.0` 落地后启用 |
| `apps/web` | `npm --prefix apps/web run build` 与类型检查 | `1.0.0` 落地后启用 |
| `packages/evals` | 本地沙箱 Eval 基线复跑（对比准确率、安全零违规率、步数与 Token） | `1.0.0` 落地后启用 |

## 还要实际走哪条路径？

- **文档改动**：从根入口 `AGENTS.md` 走一次目标路径，确认接手者知道现在能做什么、下一步做什么、哪里算成功。
- **Runtime 与执行器改动**：必须同时覆盖正向归档路径与负向异常路径（损坏文件、重名冲突、路径越界、间接提示词注入与提交后一键回滚）。
- **跨端改动**：按[版本计划](../plan/README.md)中的验收条件，用真实本地 PostgreSQL 与隔离临时目录走完一次“巡检 → 挂起 → Diff 审批 → 原子提交 → 一键回滚”。

交付时列出实际执行命令、结果与未验证项。命中[人工检查点](../boundaries/README.md)时，附上 RZ 等级、影响范围、验证证据与确认状态。

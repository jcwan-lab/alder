# 运行手册与排障入口

**当前状态**：ALDER 处于 Phase 0 规划与文档建制期，服务进程与本地 MCP 子进程尚未实现。后续每交付一个可运行子系统，在此补充“按现象定位”的最小排查步骤。

## 预留排障主题（随 1.0.0 落地补充）

1. **本地 Web 无法连接 FastAPI 后端**：核对本机端口、代理目标与 `/api/health` 响应。
2. **LLM API Key 鉴权失败或超时**：核对本地 `.env` 配置、模型端点连通性与 Runtime 单步超时/重试日志（严禁打印明文 Key）。
3. **沙箱路径拦截误报或软链拒绝**：核对 `SandboxRoot` 规范化路径与目标文件符号链接指向，参见[ADR-0001](../decisions/0001-local-first-and-read-write-isolation.md)。
4. **事务提交中断与 `UndoLog` 恢复**：检查数据库 `undo_logs` 状态与磁盘当前文件哈希，确认外部未篡改后再执行回滚。

当前系统分层与边界见[架构蓝图](../architecture/README.md)。

# 风险区怎么判

**先找受影响的模块，再看改动会改变什么安全或数据不变量。** RZ-2 在合并前审查；RZ-3 在改写保护逻辑或操作真实用户目录前确认。各级允许推进的范围见[风险分级](README.md)。

例如，调整桌面界面的 Diff 高亮样式且不改动审批提交载荷，属于 RZ-1；若前端在未勾选确认时自动发起提交，则破坏 HITL 边界，属于 RZ-3。

## 沙箱路径与文件访问边界

- **RZ-2**：新增只读文件解析器（如补充新的图片/文档元数据读取），保留 `SandboxRoot` 路径校验与截断上限。
- **RZ-3**：修改路径规范化/软链拦截逻辑、放宽 `SandboxRoot` 范围、允许跟随指向沙箱外的符号链接。
- **复核时看**：`..` 路径穿越、绝对路径注入、软链逃逸三类负向测试必须全部拒绝。[ADR-0001](../decisions/0001-local-first-and-read-write-isolation.md)

## Agent Runtime、工具权限与间接提示词注入防护

- **RZ-2**：调整步数上限、循环检测阈值、上下文压缩策略或新增只读 MCP 工具。
- **RZ-3**：向 Agent Runtime 暴露任何磁盘写/删工具、允许跳过 `Checkpoint` 直接调用执行器、取消工具输出长度截断。
- **复核时看**：Runtime 依赖检查（禁止导入执行器）以及间接提示词注入沙箱用例。[架构蓝图](../architecture/README.md)

## ChangePlan、Checkpoint 状态机与 HITL 审批

- **RZ-2**：为 `ChangePlan` 或 `CheckpointState` 扩展兼容字段、调整前端 Diff 交互。
- **RZ-3**：移除计划版本/乐观锁校验、允许旧审批页覆盖已执行计划、允许执行未批准的 `ChangeOp`。
- **复核时看**：重启恢复、重复提交防重放、部分批准与驳回场景。[契约地图](../contracts/README.md)

## Sandbox Executor、事务提交与 UndoLog 回滚

- **RZ-2**：优化重名冲突提示或补充非破坏性元数据索引更新。
- **RZ-3**：修改原子提交顺序（如先写盘后写 `UndoLog`）、跳过目标冲突/源文件哈希校验、引入不可逆删除操作。
- **复核时看**：中途注入异常的回滚测试，以及提交前→提交后→一键回滚后的全目录哈希对比。[契约地图](../contracts/README.md)

## 云端模型出站、凭据绑定与思考隐私（v1.1.0+）

- **RZ-2**：新增已核验模型目录映射、调整流式事件字段或默认 `max_tokens` 区间（保持上下界与截断提示）。
- **RZ-3**：绕过云端 `cloud_consent` 显式同意、放宽四家云端固定 HTTPS 端点白名单、将密钥写入明文存储/日志、削弱流式密钥防泄露检测，或把思考原文写入 SQLite/归档并回灌模型历史。
- **复核时看**：[profiles/tests.rs](../../apps/web/src-tauri/src/profiles/tests.rs)、[test_chat.py](../../tests/models/test_chat.py) 与 [desktop.ts](../../apps/web/src/core/preview/desktop.ts) 归档脱敏测试。

## 工作站/项目/会话删除与项目成果变更（v1.1.0 / 1.2.0）

- **RZ-2**：扩展删除确认预览字段、新增工作站或项目元数据的级联清理项（仅限本机 SQLite 私有库）。
- **RZ-3**：允许 `delete_workspace` / `delete_project` / `delete_conversation` 删除或修改用户磁盘目录中的任何文件、允许删除含活动文件任务的会话，或在 1.2.0 中绕过独立 Diff 审批与基线校验直接导出/打补丁到用户目录。
- **复核时看**：[test_project_memory.py](../../tests/test_project_memory.py)、[sidecar.rs](../../apps/web/src-tauri/src/sidecar.rs) 删除回执校验与 [成果契约](../contracts/artifacts.md)。

## Sandbox Eval 与 Harness 验收依据

- **RZ-2**：新增评测场景、补充效率/成本统计维度或调整自动检查触发范围。
- **RZ-3**：删除或弱化间接提示词注入用例、放宽零误删/零越界硬门禁，或修改金样以放行回归失败。
- **复核时看**：改动理由、修改前后的 Eval 完整报告对比与独立复跑结果。[验证指南](../workflows/verification.md)

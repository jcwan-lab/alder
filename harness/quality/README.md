# 质量巡检与已知问题

要做一次质量巡检，从[巡检规程](audit.md)开始。要跟进登记过的缺口或技术债，看[质量债务记录](debt.md)。判断依据在[黄金原则](principles.md)。

## 2026-12-26 · v1.1.0 发布收口巡检

完成 `release/1.1.0` 合入 `main` 并发布 `v1.1.0` 标签前的全链路代码与文档核验，范围涵盖个人工作站双路径、无 ALDER 人设原生对话、端到端 SSE 流式输出与 Thinking Timeline、会话内动态思考切换、用户可配 `max_tokens`（256–16,384）、会话/项目/工作站级联删除以及单色浅紫 UI 收口。

- **自动化验证基线**：Python **372 passed**、Ruff **0 告警**、Web **94 passed**、Rust 与打包 Sidecar 集成测试 **20 passed / 1 ignored**（Keychain 交互项）、`ALDER.app/Contents/MacOS/alder --check-sidecar` 返回 `{"status":"ok","version":"1.1.0","database_backend":"sqlite"}`。完整明细见[验证指南](../workflows/verification.md)。
- **文档收口**：已同步更新 `AGENTS.md`、版本规划、流式/思考/删除契约、项目术语、风控区、排障手册与自动检查登记，并通过 [test_agent_links.py](../../tests/test_agent_links.py) 路由与链接检查。
- **已知待续项**：OpenAI / DeepSeek / Claude / 本机 Ollama 实机账号档位、原生多窗口并发失效，以及[项目迁移和工作流 Session](../architecture/workflow-session.md)的隔离、恢复与回执验证。

## 2026-12-24 · M4 只读分支复查

[任务服务](../workflows/baseline/m4-tasks.md)已解决下表中的研究只读终态、长任务阻塞与示例恢复问题。研究方法现覆盖五类目标，四类数值比较复用同一输入和计算规则。真实授权、撤权、可执行文件计划及完整会话恢复仍未验收。详见[验证记录](../workflows/verification.md)。

变更属于 RZ-2。合并前维护者需核对 Python 生产的任务快照、Rust 和 TypeScript 消费方、独立 SQLite v1 数据库与旧管道的兼容性。未改变文件审批状态、沙箱授权或撤销日志。

## 2026-12-24 · 深度研究与工作空间

对照交互、路由、契约、Agent 分层、1.0.0 至 1.5.0 开发和学习计划。结论是先用离线同行表验证用户能否独立核对结果。真实研究仍需 1.0.0 M4 任务能力。以下为审查发现，已修订规划，未把后端缺口计入交付。

| 优先级 | 发现及影响 | 决定与复查位置 |
| --- | --- | --- |
| 高 | 抽读几行无法证明全表覆盖，点赞也无法证明播放和增长 | [交互设计](../architecture/research-experience.md)区分预读样本和全表统计。只比较同平台、同观察窗的已有指标 |
| 高 | 改选对象和新增来源共用恢复动作可能扩大权限 | [任务边界](../architecture/research-runtime.md)区分草稿修订、范围内调整与重新授权。旧报告保留原引用，撤权优先 |
| 高 | 按文件状态表示研究成功会产生虚假待审或提交 | [契约](../contracts/research.md)分开任务类型、状态和阶段。当前报告与文件任务分开，后续统一由任务服务受理 |
| 高 | [现有桥](../../apps/web/src-tauri/src/sidecar.rs)串行等待、32 KiB 帧和 60 秒超时不适合长研究 | [M4](../workflows/baseline/skeleton.md)先验收快速受理、分页、事件与恢复。暂缓真实联网和持久化 |
| 中 | 同时做四个预设、独立项目子页和索引，缺乏可验证的首条路径 | [旧版研究评测](../workflows/baseline/evaluation.md)先做同行。项目详情直接列报告，检索按需求扩展 |
| 中 | 容易把项目偏好、提醒、重开报告理解成后续采集授权 | [版本计划](../plan/README.md)分开偏好、连接、桌面常驻、复盘提醒与跨任务复用。更新仍须确认 |

**复查路径**　[样例](../architecture/research-experience.md) → [表格校验与计算](../../apps/web/src/core/preview/research.ts) → [报告](../../apps/web/src/features/research/ResearchReport.tsx) → [边界测试](../../apps/web/tests/research.test.mjs)。复跑命令和人工步骤见[验证指南](../workflows/verification.md)。本轮 127 项 Python 测试与 17 项前端测试通过，macOS 应用构建与包内健康检查通过。真实来源撤权与恢复见[质量债务](debt.md)。

## 2026-12-23 · 首版实现前后的交叉检查

按[巡检规程](audit.md)对照 1.0.0 至 1.5.0 的开发步骤、学习清单、目录与导航。以下是本轮需要在后续验收中保留的约束。

| 问题 | 处理与复查入口 |
| --- | --- |
| 会话与任务共用历史，清空过滤后无法区分两者 | [导航表](../architecture/desktop-navigation.md)区分默认会话、全部任务和待审批。会话可以没有任务 |
| 打开旧记录可能触发重算 | [旧版工作站验收](../workflows/baseline/acceptance.md)只标记不可审批，重算需主动发起。通知和建议都按可信引用定位 |
| 未接通功能先出现空页面，首版协议提前考虑分块 | 评测视图随 M6 数据开放。大计划先分页查看，超限审批整份拒绝，见[命令草案](../workflows/baseline/skeleton.md) |
| 目录树将组件挂在文件下，抽读状态与枚举不符 | [组件树](../architecture/desktop-modules.md)按实际目录重排。跟踪 [M2](../workflows/baseline/m2.md) 的损坏 PDF 用例到 `FileReadStatus.CORRUPTED` |

`./dev/test.sh` 覆盖计划路由模板与阶段编号，也验证工具读写隔离。它不能证明 M5 尚未实现的页面跳转行为。

[桌面验证记录](../workflows/verification.md)涵盖应用包自检、双语切换与 IPC 进程生命周期。

**目前有什么证据？** [路由测试](../../tests/test_agent_links.py)覆盖 `AGENTS.md` 与 `harness/` 链接有效性，[架构边界测试](../../tests/test_architecture_boundaries.py)通过 AST 锁死读写隔离与分层依赖，[枚举同步测试](../../tests/test_enum_sync.py)保证前后端规范枚举完全一致。业务能力的完成条件见[版本计划](../plan/README.md)；实际运行并留下证据后，再标记完成。

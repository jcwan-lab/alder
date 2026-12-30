# 旧版项目成果数据保留规则

项目成果页面、保存操作和模型工具已移除。用户在项目会话里继续讨论，也可以将工作流上下文带入新会话或已有会话。

## 已有数据

本机 `tasks.sqlite3` 中的 `project_artifacts`、`artifact_versions` 和 `artifact_receipts` 原样保留。新库不再创建这些表。[打开旧库](../../src/alder/storage/task_store.py)时停用 `erase_project_artifacts` 触发器，避免删除项目时级联删除旧数据。旧库中已保留的资料没有查阅、编辑或写回入口。

桌面会话中的历史本机查询标记仍可恢复。这些查询不作为证据发给模型。原有任务、研究记录和工作流由各自的存储服务管理。

## 验证

[临时数据库测试](../../tests/test_legacy_project_data.py)模拟旧库重新打开和删除所属项目，逐条比对原文、版本和回执。[会话测试](../../apps/web/tests/projectProgress.test.mjs)验证历史查询的恢复与隔离。

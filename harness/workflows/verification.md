# 本地验证指南

先按[开发指南](../../dev/README.md)准备工具链。只在合成目录和临时 SQLite 库上运行文件测试。

| 变更 | 命令或动作 | 预期 |
| --- | --- | --- |
| 文档、架构、共享类型、执行器 | `./dev/test.sh` | 链接、导入边界、枚举、预检、日志与回滚通过 |
| Sidecar | `./dev/test.sh tests/test_sidecar.py` | 非法消息被拒，连续请求可关联，EOF 后退出 |
| 桌面界面 | `npm --prefix apps/web run build` | TypeScript 和 Vite 构建通过 |
| Rust 桥 | `npm --prefix apps/web run sidecar` 后执行 `cargo test --locked --manifest-path apps/web/src-tauri/Cargo.toml` | 拒绝错号或过长回复，真实子进程处理两次请求后退出 |
| 应用包 | 按[构建与自检](../../dev/README.md)运行 `--check-sidecar` 后打开应用 | 无需开发服务器，显示 Connected，手动检查刷新时间 |

## 桌面迁移验收

2026-12-23 在 Apple Silicon Mac 上使用隔离构建目录，Python 3.12、Node 22、Tauri 2。Python 71 项、Rust 2 项、Ruff、TypeScript、Vite 和 macOS 应用构建通过。

实际打开 Release 应用，核对概览、运行环境、侧栏收起、重新检查时间刷新。首次显示英文，切换中文并退出，重开后保留中文，最后恢复英文。健康检查查询内存 SQLite，不接触个人文件。未做签名公证、其他平台测试或无开发环境的新机安装验证。

## 只读工具与首版构建

2026-12-23 复跑 `./dev/test.sh`、`uv run --locked ruff check apps packages tests`、前端构建、Rust 两项测试和 macOS 应用构建。包内 `--check-sidecar` 返回 `ok`、`1.0.0`、`sqlite`。本次自检只覆盖健康检查。三个文件工具另按 [M2](../plan/release_1.0.0/m2.md) 在 Python 层验证。

## 后续阶段

M3 先验证无目录、无 Skill 的多轮回答不创建任务，再验证模型只读、脱敏、工具选择和上下文预算。M4/M5 需用隔离目录验证跨会话隔离、选择恢复、改案与审批竞争、过期审批、冲突和整树恢复。M6 按[引导走查](../plan/release_1.0.0/ui-and-eval.md)记录独立完成情况，另跑基线评测并核验安装与升级。后续门槛见[开发方案](../plan/release_1.0.0/roadmap.md)。

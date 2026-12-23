# 1.3.0 · 学习与实践

[开发方案](roadmap.md) · [版本验收](README.md) · [学习路线](../README.md)

核心问题是怎样让多个系统入口回到一个任务，同时保持唯一执行权。

## M1 · 窗口与系统能力

- [ ] 读 [Tauri 系统托盘](https://v2.tauri.app/learn/system-tray/) 和 [全局快捷键](https://v2.tauri.app/plugin/global-shortcut/)。沿 [Rust 入口](../../../apps/web/src-tauri/src/main.rs) 画出唤起、聚焦、查询任务的顺序，列出每一步所需权限。

## M2 · 生命周期

- [ ] 对照[进程管理](../../../apps/web/src-tauri/src/sidecar.rs)，记录隐藏、重复启动、退出、子进程异常时窗口与进程数量。解释何时关闭标准输入、何时强制回收。

## M3 · 重连与防重放

- [ ] 从旧通知回到原会话。确认只恢复仍有效的任务和问题，未自动提交选择。

- [ ] 分别用菜单、快捷键和任务通知唤起窗口，记录 `/workbench`、待审筛选和 `/runs/:runId` 的首个 IPC 调用。确认没有创建或提交动作。
- [ ] 模拟旧通知、重复审批和断线后恢复。保存任务版本、事件序号、SQLite 决定和撤销日志，验证模型与文件移动没有重复触发。

## M4 · 通知与权限降级

- [ ] 读 [Tauri 通知](https://v2.tauri.app/plugin/notification/)，测试拒绝通知、切换语言及重启。检查通知中没有敏感文件名，普通主窗口仍能使用。

交付进程生命周期矩阵、权限表和一次恢复演示。下一阶段见[主动建议](../release_1.4.0/learning.md)。

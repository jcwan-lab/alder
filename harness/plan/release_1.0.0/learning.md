# 1.0.0 · 学习与实践

[对应开发方案](roadmap.md) · [版本范围与验收](README.md) · [学习路线](../README.md)

**先完成 M1 的一个小实验。** 这一阶段不需要模型账号。目标是解释为什么助手有权读一张发票，却不能直接给它改名。

## 第一次动手

1. 读[从计划到撤销](m1.md)，在 [test_plan_to_undo](../../../tests/executor/test_engine.py) 找出最后生效的文件名，以及另一个文件留在原地的原因。
2. 在 ALDER 根目录运行下面的命令。预期路径、提交、撤销和中断测试均通过，样本位于 pytest 临时目录。

```sh
uv sync --locked
./dev/test.sh tests/executor
```

3. 读[路径测试](../../../tests/executor/test_sandbox.py)。预测 `link/private.txt` 为什么能通过相对路径格式检查，却会被沙箱拒绝。
4. 读[中断测试](../../../tests/executor/test_interruption.py)。预测目标文件存在但日志中没有已完成步骤时，再次提交会发生什么。

## 从窗口追踪一次 IPC

- [ ] 读 [Tauri 命令](https://v2.tauri.app/develop/calling-rust/) 与 [Sidecar](https://v2.tauri.app/develop/sidecar/)。从 [App.tsx](../../../apps/web/src/app/App.tsx) 追踪到 [Rust](../../../apps/web/src-tauri/src/sidecar.rs) 和 [Python](../../../apps/sidecar/__main__.py)。哪些参数不能交给前端决定？
- [ ] 按[开发指南](../../../dev/README.md)执行应用自检和 Rust 测试。解释请求编号、大小限制、超时和 EOF。验证从 EN 切换到中文、重启和切回英文不会重启任务。

## 逐阶段学习

### M1 · 数据契约与文件安全

- [ ] 读 [Pydantic 模型](https://docs.pydantic.dev/latest/concepts/models/)、[路径解析](https://docs.python.org/3/library/pathlib.html)与 [pytest 临时目录](https://docs.pytest.org/en/stable/how-to/tmp_path.html)。区分输入格式合法、路径获授权、提交时文件仍未变化。
- [x] 在计划生成后改动源文件，再尝试执行。保存拒绝结果。对连续移动十项的样本做执行与撤销，核对路径和哈希。讨论移动成功但单步日志还未写入时如何停止重放。

### M2 · LangChain 工具和脱敏

- [ ] 对比聊天中提到目录、选中目录、明确开始三种情况。检查实际文件读取次数与工具绑定范围。

- [ ] 读 [LangChain Tools](https://docs.langchain.com/oss/python/langchain/tools)，对照 [工具注册表](../../../packages/runtime/tools/registry.py) 和 [脱敏模块](../../../packages/runtime/redactor.py)。写出目录浏览、哈希比较、片段抽读各自的输入、输出和拒绝条件。
- [x] 在[合成目录](m2.md)调用实际工具，验证空引用和额外参数被拒，手机号被替换，损坏 PDF 返回 `corrupted`，工具列表没有改名入口。

### M3 · LangGraph 选择下一步

- [ ] 用[票据对话](../../architecture/guided-conversation.md)分别走到直接回答、等待选择、只读结论和文件提案。验证聊天无需目录和 Skill。

- [ ] 阅读 [模型与工具绑定](https://docs.langchain.com/oss/python/langchain/models) 和 [Graph API](https://docs.langchain.com/oss/python/langgraph/graph-api)。画出[运行时](runtime-and-safety.md)中节点、状态和条件边，对照 `packages/runtime/engine.py` 与 `context.py`。
- [ ] 用模拟模型依次返回重复工具调用、无效目标、修正计划。检查重复检测、两轮修正上限和预算耗尽分支。对比有无 `FileCard` 时下一轮消息，确认已压缩的原文没有被重复拼入。

### M4 · 中断、恢复和唯一执行

- [ ] 在同一会话挂起两个任务，交换选择 ID 并重启。验证旧问题不会恢复另一任务，选择方案无法写文件。

- [ ] 按[任务协议](skeleton.md)演算快照末尾为 18，随后收到 19、20、20、22 的情况。指出何时丢弃、何时重读，以及为什么重连不能重发审批。
- [ ] 对照 [持久化](https://docs.langchain.com/oss/python/langgraph/persistence) 和 [Interrupts](https://docs.langchain.com/oss/python/langgraph/interrupts)，解释图线程、业务计划版本、撤销日志分别解决什么问题。
- [ ] 在等待审批时重启应用，用两条 IPC 请求提交同一版决定。记录一次执行和一次 `plan_conflict`。模拟图快照与业务记录不一致，核对图外执行器调用次数为零。

### M5 · 会话引导与审批体验

- [ ] 读[目录图](../../architecture/desktop-modules.md)、[路由与状态](../../architecture/desktop-navigation.md)和 [React 副作用与清理](https://react.dev/learn/synchronizing-with-effects)。追踪从 `/workbench` 经 `/conversations/:conversationId` 到 `/runs/:runId` 的创建、快照、订阅与离页清理。
- [ ] 按[四文件样例](ui-and-eval.md)打开依据、修改目标，刷新前不提交。确认重新打开只恢复计划。再次选择并批准后对照 Sidecar 决定和实际目录树，再从历史打开回执并确认撤销。
- [ ] 在窄窗、默认窗和宽窗切换语言，检查抽屉焦点、筛选位置及任务 ID。确保旧事件不会跨任务显示，没有重复订阅或提交。运行 `npm --prefix apps/web run build`。

### M6 · 用实验评估 Agent

- [ ] 给体验者同一批样本，只说明目标。比较有无引导时的独立完成情况和重复提问，分开记录主动结束与卡住退出。

- [ ] 按[沙箱评测设计](ui-and-eval.md)固定模型、样例、预算和提示词，只切换上下文裁剪策略。先用相同输入重放，再用真实模型做独立对照。
- [ ] 记录每组样本数、目录准确率、平均输入 Token、违规次数、泄露次数和回滚完整性。任一安全门槛失败都单独报告，不能用平均准确率抵消。抽一条失败轨迹说明下一步修改哪个节点。

- [ ] 比较开发启动与打包启动，确认后者无需 Vite 和系统 Python。检查随包子进程启动、退出及本机存储迁移。

## 完成后应能回答

为什么不能把修改文件注册成普通模型工具？如果中断节点重跑，哪一层保证不会再次移动文件？如何证明上下文变短后分类质量仍可接受？用自己的测试和一条脱敏轨迹回答，再进入 [1.1.0](../release_1.1.0/learning.md)。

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

- [ ] 读 [LangChain Tools](https://docs.langchain.com/oss/python/langchain/tools)，对照 [工具注册表](../../../src/alder/tools/registry.py) 和 [脱敏模块](../../../src/alder/tools/redactor.py)。写出目录浏览、哈希比较、片段抽读各自的输入、输出和拒绝条件。
- [x] 在[合成目录](m2.md)调用实际工具，验证空引用和额外参数被拒，手机号被替换，损坏 PDF 返回 `corrupted`，工具列表没有改名入口。

### M3 · LangGraph 选择下一步

- [ ] 从「看看同行」和「比较以下三张表的点赞中位数」分别画到计划卡，标注为什么后者能少问一步。跟踪只读图，验证讨论阶段工具调用为零。

- [ ] 先读[无目录三轮对话](m3-chat.md)，用 `./dev/test.sh tests/models` 查看下一轮实际收到的消息。说明为什么第三轮可以引用第一轮，新开会话却不能。

- [ ] 用[票据对话](../../architecture/guided-conversation.md)分别走到直接回答、等待选择、只读结论和文件提案。验证聊天无需目录和 Skill。

- [ ] 阅读 [模型与工具绑定](https://docs.langchain.com/oss/python/langchain/models) 和 [Graph API](https://docs.langchain.com/oss/python/langgraph/graph-api)。画出[运行时](runtime-and-safety.md)中节点、状态和条件边，对照 [组装入口](../../../src/alder/agent_loop/engine.py)、[样例策略](../../../src/alder/models/sample.py)与[上下文模块](../../../src/alder/context/)。
- [ ] 用模拟模型依次返回重复工具调用、无效目标、修正计划。检查重复检测、两轮修正上限和预算耗尽分支。对比有无 `FileCard` 时下一轮消息，确认已压缩的原文没有被重复拼入。

### M4 · 中断、恢复和唯一执行

- [ ] 用独立测试配置和临时回环服务走查[钥匙串与重启](../../workflows/verification.md)。修改模型名，观察「使用已保存的密钥」消失。对照[原生配置管理](../../../apps/web/src-tauri/src/profiles.rs)解释为什么前端只收到 `has_key`，恢复问答也不会恢复连接。

- [ ] 沿 [ReadGrant](../../../src/alder/sandbox/grants.py) 追到 [FileReader](../../../src/alder/sandbox/filesystem.py)，与 [SandboxPolicy](../../../src/alder/executor/sandbox.py) 对照。画出迁移前后的依赖，标明哪些方法能写盘。对两个合成任务交换文件引用，在撤权和重启后重试，记录拒绝点与文件树。

- [ ] 沿[研究图](../../../src/alder/agent_loop/workflows/research.py)追一次暂停和恢复。标出工具计算、条件边、检查点和任务事件的归属，核对重连前后的调用次数。

- [ ] 跟着 [M4 只读任务](m4-tasks.md)手动暂停模型对比。记录重启前后任务 ID、版本、下一阶段和事件序号。对照未保存的粘贴数据，解释为什么不能自动续跑或从聊天恢复审批。

- [ ] 画出受理请求、事件和结果三条消息。模拟任务进行中接口断开，用最后序号查缺口，核对只读完成无批准或撤销记录。

- [ ] 在同一会话挂起两个任务，交换选择 ID 并重启。验证旧问题不会恢复另一任务，选择方案无法写文件。

- [ ] 按[任务协议](skeleton.md)演算快照末尾为 18，随后收到 19、20、20、22 的情况。指出何时丢弃、何时重读，以及为什么重连不能重发审批。
- [ ] 对照 [持久化](https://docs.langchain.com/oss/python/langgraph/persistence) 和 [Interrupts](https://docs.langchain.com/oss/python/langgraph/interrupts)，解释图线程、业务计划版本、撤销日志分别解决什么问题。
- [ ] 在等待审批时重启应用，用两条 IPC 请求提交同一版决定。记录一次执行和一次 `plan_conflict`。模拟图快照与业务记录不一致，核对图外执行器调用次数为零。

### M5 · 研究引导与证据回查

- [ ] 在中英文界面让体验者先看同行卡片，再打开资料引导。分别问「你想研究什么」「当前能算什么」，记录是否把示例当成唯一用途，或误以为当前能分析播放量。

- [ ] **从文件夹共创**　准备只含虚构资料的 README.md 和 AGENTS.md。在背景页取消勾选其中一份，核对模型请求只含允许的片段和表单。微调建议，从预览返回，确认没有二次发送。分别试一次取消和确认，重启核对只有确认的工作站保留，原文件未变。再用空目录走离线流程。
- [ ] **工作空间练习**　在「我的动画工作室」撤回一次共创建议，再确认工作站。多选两种回答偏好，确认没有工作站开场问题。分别从推荐卡创建灵感和复盘项目，核对两边的问题。选一个问题，确认仅填入草稿。发送后，观察侧栏「项目」与「最近」如何复用同一会话。修改工作站背景后核对旧项目、新项目和独立会话的内容。在项目背景中写两遍同一句话，选第二处引用润色，确认第一处不变。再从 Markdown 预览发起全文润色，核对各段建议与固定标题。比较采纳前、采纳到草稿和应用后「带入背景」的区别。

- [ ] 分别输入一句问题、粘贴表格、同时给目标和表格。记录跳过的问题，返回修改一次，确认没有提前启动任务。
- [ ] 读[目录图](../../architecture/desktop-modules.md)和[路由与状态](../../architecture/desktop-navigation.md)。运行 `node --experimental-strip-types dev/verify-research.mjs`，比较两条研究分支暂停时的下一阶段，解释订阅为何在工作台而非报告页。
- [ ] 从会话卡看访问范围，进隐私设置再返回，解释聊天模型连接和研究数据的区别。切换中英文，追溯同一条差值的依据。
- [ ] 用[走查清单](ui-and-eval.md)记录三种窗口中的键盘焦点与改选动作。用模拟响应先验证外发限制，未开放云端入口前不用真实密钥。

### M6 · 用实验评估 Agent

- [ ] **工作空间练习**　记录首次使用者能否独立建临时项目并发起讨论，能否指出哪些内容关窗会消失。构造软链、同名目录、过期计划和部分失败，提交预期文件清单、拒绝原因和前后文件树。

- [ ] 在同一合成目录对照合法只读、拒绝访问和已批准提交。交付调用计数、前后文件树、日志差异，说明为何文件未变化仍不足以证明没有越权读取。

- [ ] 每类离线场景保留一组输入、手算结果和缺口。标出后续可以交给 Judge 复核的语义判断，列出不能交给模型裁决的数值和权限。

- [ ] 对照[研究评测](../release_1.0.1/evaluation.md)设计三个失败样例，分清「不确定」「用户主动停止」与「工具异常」。文件回滚指标独立计分。

- [ ] 给体验者同一批样本，只说明目标。比较有无引导时的独立完成情况和重复提问，分开记录主动结束与卡住退出。

- [ ] 按[沙箱评测设计](ui-and-eval.md)固定模型、样例、预算和提示词，只切换上下文裁剪策略。先用相同输入重放，再用真实模型做独立对照。
- [ ] 记录每组样本数、目录准确率、平均输入 Token、违规次数、泄露次数和回滚完整性。任一安全门槛失败都单独报告，不能用平均准确率抵消。抽一条失败轨迹说明下一步修改哪个节点。

- [ ] 比较开发启动与打包启动，确认后者无需 Vite 和系统 Python。检查随包子进程启动、退出及本机存储迁移。

## 完成后应能回答

为什么不能把修改文件注册成普通模型工具？如果中断节点重跑，哪一层保证不会再次移动文件？如何证明上下文变短后分类质量仍可接受？用自己的测试和一条脱敏轨迹回答，再进入[研究 MVP 的六次实验](../release_1.0.1/learning.md)。

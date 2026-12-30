# Agent Runtime 与 Agent Loop 的工程边界

**项目会话已接入可选的只读循环。** 独立会话和未授权项目沿用普通对话。文件任务的审批、回滚和断点仍走原有执行器。

## 项目管家如何复用现有循环

[工作流架构](workflow-session.md)区分单轮执行和常驻调度。按[模式设置](../plan/model-defaults.md)选择请求配置，后台来源分类禁用工具。

[M1.1.1 的 Agent Loop](tool-calling.md)通过注入的模型和工具接口协调调用、澄清和停止。Runtime 绑定运行、超时、取消和总预算，Sidecar 服务核验业务权限。恢复时重建本轮工具集合，旧调用 ID 和检查点不授予权限。M1.1.2 以工具方式复用下方目录能力，已授权也不代表所有问题都要预读文件。

## 现有项目只读循环

1. [会话服务](../../apps/sidecar/services/conversations.py)核对项目、模型连接、端点与修订。[Desk](../../apps/sidecar/services/desk.py)为当轮建立独立文件清单，签发的工作站授权不包含写权限。
2. [Agent Loop](../../src/alder/agent_loop/workspace.py)先取根目录三份背景文档的开头和一页相对路径。用当前型号最多进行三次 JSON 决策，每次限时配置为七秒，不继承加速计费。模型可选择列举、查名、搜正文、按可见索引读行或结束。非法或重复动作停止模型决策，保留已验证的证据并标记覆盖有限。概览类问题证据不足时，本机可从过滤后的清单补查说明、入口或依赖清单，仍受原读取限额约束。Gemini 自动检索后的最终回答预留 8,192 个输出 token，检索决策预算不变。
3. 每次外发前与回执返回后重验授权、项目版本、根目录和已引用文件。取消、撤权或证据变化后丢弃迟到结果。已经外发的内容无法撤回。模型等待期间不持有数据库锁。
4. [上下文窗口](../../src/alder/context/window.py)把文件内容作为不可信资料交给最终回答，包含 AGENTS.md。回执列出本轮提交的片段出处，无法得知模型实际采信了哪些句子。资料与带来源回答均不自动续入下一轮。

**ALDER 把运行保障、决策循环、可用工具分开。** 判断一个功能应该放哪，可以问「换成完全不同的任务，逻辑是否还成立？」。换掉发票整理策略，任务隔离、恢复和超时依然需要。换掉运行引擎，哪些票据应该保留的判断也仍然成立。

## 先看已实现的只读任务

[上下文工程规划](context-engineering.md)按调用选择输入。Runtime 管超时、运行总预算和恢复，Agent Loop 负责下一步决策，Context Manager 只计算本次输入与生成预留。工具调用与结果必须成组，恢复时重新核对来源和预算。

从 [M4 调用链](../workflows/baseline/m4-tasks.md) 看每层职责。[调度器](../../src/alder/runtime/scheduler.py)控制后台并发，[图执行器](../../src/alder/runtime/runner.py)运行图。[任务服务](../../apps/sidecar/services/tasks.py)持有状态更新权，注入提交回调。[研究工作流](../../src/alder/agent_loop/workflows/research.py)选择工具、核验统计覆盖、提出下一个安全断点。已保存的示例能从阶段断点重建图。

## 在仓库里展开一次实际调用

以下核心路径相对 [src/alder](../../src/alder/)。Sidecar 从 [evals/demo_seed.py](../../evals/demo_seed.py) 取得合成票据，注入 [SamplePlanner](../../src/alder/models/sample.py)。循环只依赖 [Planner 协议](../../src/alder/agent_loop/planner.py)，更换模型不需要修改运行层。

```text
apps/sidecar/services/runs.py      只创建临时合成目录，发放读取能力，结束后撤权
   ↓
agent_loop/engine.py              组合本次任务
   ├─ agent_loop/graph.py         定义 decide → inspect → decide 或结束
   ├─ tools/registry.py           按授权构造可见工具
   └─ runtime/runner.py           编译并驱动传入的图
        ↓ 调用已注册的节点
      agent_loop/nodes.py         让策略选择动作，校验预算，接收工具结果
        └─ tools/                 目录、哈希、抽读和脱敏
```

上图表示调用时间顺序。源码依赖方向是决策图的组装入口依赖运行层和工具，两者互相独立。运行层通过图回调驱动节点，无需导入任何特定的模型、工具或文件业务。

**从桌面验证**　在工作台选择「试用示例目录」，发送后点「开始只读巡检」。[样例策略](../../src/alder/models/sample.py)选择一次目录查询、一次哈希比较、四次 PDF 抽读。第七次决策结束循环。[服务](../../apps/sidecar/services/runs.py)核对文件引用和哈希，回传四条证据。这里执行的是真实工具，决策顺序固定。[本机聊天模型](../workflows/baseline/m3-chat.md)只处理文字，不参与样例巡检。候选目标、批准和撤销只在界面中模拟。

**从测试验证**　运行 `./dev/test.sh tests/runtime tests/agent_loop tests/tools`。[运行层测试](../../tests/runtime/test_runner.py)用没有模型和工具的图验证中断、重入、串线和重放。[循环测试](../../tests/agent_loop/test_read_only.py)验证无授权时能回答但不能读取，预算耗尽和重复请求都会停止。样例巡检本身不启用检查点，避免无谓保存文件片段。

## 谁管理步骤权限

按 [ADR-0011](../decisions/0011-sandbox-boundaries.md)，任务服务核对授权并注入当前步骤的受限接口，[Sandbox](sandbox.md)负责在资源访问处检查。运行层发出取消或超时信号，服务收回接口并忽略迟到结果。任务标识、图线程和检查点都不能当作访问凭证。

## 一次任务中断后，谁决定什么

比如 R7 已完成查重，正在等用户选择按月还是按项目整理。用户退出后又打开桌面。

1. 桌面宿主启动 Sidecar，重建通信。能连通只表示服务可用。
2. 任务服务重读 R7 的授权、业务版本、未回答的问题和当前可用操作。打开页面只读。
3. 用户明确回答后，服务核对问题归属和版本。Agent Runtime 根据线程和检查点恢复对应的图执行。
4. Agent Loop 根据答案选择下一步，可能再查文件，也可能直接给出提案。Tools 只执行范围内的查询。
5. 只有独立审批通过后，任务服务才能调用事务执行器。若发现文件已移动、日志状态不确定，必须先核对现场。不能靠重跑图修复磁盘。

[M4 文件任务](../workflows/baseline/m4-filing.md) 已采用持久化业务断点，重启后从经过核验的问题或审批状态继续。图在规划完成时结束，批准不会重跑模型或图。内存检查点只支持同一进程内暂停和恢复，进程退出后会丢失。跨进程恢复需要持久化后端、版本检查和恢复测试。

## 研究任务如何复用这条边界

在[研究方案](research-runtime.md)中，证据是否充足、还要查什么和哪些数据能比由研究规则与循环判断。暂停、恢复、超时和预算计数归运行层。任务服务保存用户决定并复核范围。研究与文件巡检使用各自的只读工具集合，研究完成不经过文件提交状态。

[方法包接入后](skill-workflow.md)，Workflow 由 Agent Loop 解析为节点与条件边。Judge 提出证据不足时，循环决定是否补查，运行层只检查额度和执行期限。任务服务核对方法版本、操作回执和授权后才能续跑。断点不保存可直接使用的凭据。

## 主流实现如何划分

这些系统所在的层次不同。选取它们是为了对照职责与调用方式，未做性能或流行度排名。

| 实现 | 从源码或官方文档能看到什么 | ALDER 取舍 |
| --- | --- | --- |
| [LangGraph Pregel](https://docs.langchain.com/oss/python/langgraph/pregel) 与 [LangChain agent 工厂](https://github.com/langchain-ai/langchain/blob/master/libs/langchain_v1/langchain/agents/factory.py) | 图定义连接模型与工具节点。编译后的执行引擎调度节点、传播状态 | 采用显式图定义。下层复用框架执行机制，避免再维护一个调度循环 |
| [OpenAI Agents SDK](https://github.com/openai/openai-agents-python/blob/main/src/agents/run.py) | Runner 统一暴露执行入口，内部把循环、步骤、会话持久化和取消分给不同模块。[轮次预算](https://openai.github.io/openai-agents-python/running_agents/)限制推理迭代 | 对外可提供单一入口，内部按职责分开。模型轮次与图递归上限分别管理 |
| [Google ADK 事件循环](https://adk.dev/runtime/event-loop/) 与 [Runner 源码](https://github.com/google/adk-python/blob/main/src/google/adk/runners.py) | Agent 产出事件，Runner 协调会话服务与状态提交 | 任务服务只对外发布已记录的业务事件。UI 重连按序号补读 |
| [Pi 的 agent-loop.ts](https://github.com/earendil-works/pi/blob/main/packages/agent/src/agent-loop.ts) 与 [OpenClaw 运行事件](https://docs.openclaw.ai/concepts/agent-loop) | Pi 明示模型和工具迭代，OpenClaw 区分运行生命周期、助手输出和工具事件 | 第一步就能看见流程图和停止条件。技术轨迹与会话答复分开展示 |
| [Hermes Agent 架构](https://hermesagent.com/docs/developer-guide/architecture) 与 [工具注册表](https://github.com/NousResearch/hermes-agent/blob/main/tools/registry.py) | 工具在注册表集中描述、筛选和分发 | 保留显式白名单，按任务构造工具集。普通会话没有文件能力 |
| [Amazon AgentCore Runtime](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/agents-tools-runtime.html) | 托管运行环境强调会话隔离和资源生命周期 | 本地复用受控子进程和按任务的读取能力。Sidecar 共享进程不提供虚拟机级隔离 |

## 容易混淆的四组概念

- **执行循环与决策循环**。执行引擎可以反复调度节点。决定下一步要不要调用工具、追问或结束，属于 Agent Loop。SDK 把二者包装在一个入口，不要求项目代码也合在一起。
- **运行环境与运行上下文**。宿主负责进程、管道和打包。LangGraph 的 [Runtime 对象](https://reference.langchain.com/python/langgraph/runtime/Runtime)传递一次调用的上下文与服务引用。二者都不应保存审批权。
- **暂停与快照**。业务节点决定何时需要用户输入。运行层提供 [interrupt / resume](https://docs.langchain.com/oss/python/langgraph/interrupts) 和[检查点](https://docs.langchain.com/oss/python/langgraph/persistence)。恢复从节点开头重入，暂停前不能夹带不可重放的操作。
- **容错与文件恢复**。节点[重试](https://docs.langchain.com/oss/python/langgraph/fault-tolerance)只适合确认可安全重复的步骤。文件提交超时要查审批记录、执行权和 UndoLog。单机进程恢复也无法替代设备级备份。

## 哪些扩展可以等一等

[五层记忆](memory.md)由任务服务协调。恢复时 Runtime 提供任务与检查点引用，服务重新核权，Context Builder 重建允许的输入，Agent Loop 据此选择下一步。恢复不自动确认记忆，也不重放过期的模型输入。

[语义提取](memory-service.md)由 Python 应用服务单独协调。提取失败不回滚主回复，恢复时不重放建议请求。检查点只引用已确认的版本，不保存模型原始候选。

[云端续接与重试](model-gateway.md)由应用服务和网关核对前序响应、授权版本与覆盖范围。Runtime 恢复的是逻辑任务，不能从检查点直接恢复云端授权，也不能把超时当成未执行再发一次。

首版只需要一套图执行机制和按任务注入的只读工具。消息、任务、图检查点与文件撤销日志各自有不同的恢复语义。暂不引入独立队列服务、分布式调度或多 Agent 协作，也不为每个工具单独启动服务。

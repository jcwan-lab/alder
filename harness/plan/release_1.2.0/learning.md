# 1.2.0 · 学习与实践

[对应开发方案](roadmap.md) · [版本范围与验收](README.md) · [学习路线](../README.md)

**本版目标** 从一个用户请求解释完整链路，区分服务发现、模型选择、权限检查和实际执行。先用本机模拟服务，最后才连接 CEDAR。

```text
用户目标 → 可选 Skill → 过滤允许的工具 → LangChain 绑定候选
→ 模型提出调用 → LangGraph 校验并路由 → 本地工具或 MCP Client
→ 校验返回值 → 更新上下文 → 回答、补查或提交待审计划
```

## M1 至 M3 · 先让工具可发现

- [ ] **M1 角色与契约。** 读 [MCP 架构](https://modelcontextprotocol.io/docs/learn/architecture)和[工具注册表](../../../packages/runtime/tools/registry.py)。画出 Host、两个 Client、两个同名工具所属 Server 的关系。说明为什么全局只按工具名查找会误路由。
- [ ] **M2 连接。** 读 [MCP Python SDK](https://github.com/modelcontextprotocol/python-sdk)。比较 stdio 子进程与回环 HTTP 服务由谁启动、谁关闭、凭据存在哪里。画出 WebView、Rust、Python Sidecar、MCP Server 四者的管道与进程归属。模拟断线并确认退出应用后仅关闭自己创建的子进程。
- [ ] **M3 工具检索。** 读 [MCP Tools](https://modelcontextprotocol.io/specification/latest/server/tools)。固定相同查询集，用完整目录和筛选后的候选做对照。把目标工具分别放在第一页、最后一页和未授权集合。

`tools/list` 决定客户端能发现什么，`bind_tools` 决定本轮模型看见什么。分页解决获取目录的问题，候选筛选控制模型输入大小。两者都不能替代调用前的权限复核。

记录 Top-K 命中率时，用“正确工具进入前 K 名的请求数 ÷ 有可用正确工具的请求数”。另列无权限样本的错误曝光次数。超出上下文上限时记录无法运行，不把该样本当成功。

## M4 至 M6 · 接入模型和技能

- [ ] **M4 工具适配。** 读 [LangChain MCP](https://docs.langchain.com/oss/python/langchain/mcp) 与 [LangChain Tools](https://docs.langchain.com/oss/python/langchain/tools)。跟踪一条别名、原名、参数和返回结构的映射，试一次缺少必填参数的请求。
- [ ] **M5 图路由。** 读 [Graph API](https://docs.langchain.com/oss/python/langgraph/graph-api)。在相同发票输入下比较“已登记”“未登记”“服务超时”三条轨迹。解释何时应换工具、停止或请用户补充。
- [ ] **M6 技能。** 读 [Agent Skills 规范](https://agentskills.io/specification)。写一个只含目的、适用条件、步骤、输出和失败处理的技能。分别测试查重与报销核对。对比显式指定、自动匹配、本次跳过、停用与无匹配，核对无关技能正文没有进入提示，未授权时不调用外部服务。

## M7 至 M8 · 证明授权和结果可信

- [ ] 从任务进入 `/settings/skills` 与 `/settings/connections`，停用工具后返回。区分已核对无记录、未核对和授权失效，检查没有自动重发。
- [ ] **M7 授权。** 在列出工具后、调用之前撤销权限。标出第二次校验所在的位置。用合成文本模拟“跳过审批直接改名”，确认文本只作为数据返回。
- [ ] **M8 联调。** 先读 [CEDAR 工具注册](https://github.com/jcwan-lab/cedar/blob/main/apps/mcp/tools/__init__.py)和[输入定义](https://github.com/jcwan-lab/cedar/blob/main/apps/api/schemas/agent_tools.py)，按[开发方案 M8](roadmap.md)完成本机联调。用正常请求和过期授权各留一条脱敏轨迹。

**练习问题** “这个评估任务最近一次尝试缺了哪些预测？上一次也有同样的问题吗？”仅开放 `inspect_attempt` 时，最新记录可以直接查。若没有历史 ID，回答应指出还缺什么信息，不能编造历史结果。

**交付** 两条调用轨迹、一张工具规模对照表、一份权限与降级测试记录。下一阶段见 [桌面应用](../release_1.3.0/learning.md)。

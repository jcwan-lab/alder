# M2.1 先接入四家模型服务

**先在 Gemini 上完成一次完整的会话内切换，再依次验证 OpenAI、DeepSeek 和 Anthropic Claude。** 前三家复用兼容接口的通用处理，各自校验参数。Claude 单独适配原生协议。本机服务使用兼容的模型列表接口。

桌面已接入下表四家，均通过[模拟检查](../workflows/verification.md)，其中 **Gemini 已完成原生桌面真实账号的流式输出、思考时间线、档位切换与输出上限截断实测**；OpenAI、DeepSeek、Claude 与本机服务实机账号档位仍待持续登记。每家可保存一组配置，多家可同时连接。查询目录后按[具体型号与协议](../../src/alder/models/catalog.py)开放选项。本机 Ollama、vLLM 和 OpenAI compatible 先手填 ID 测试，展开分组时通过回环地址查目录。

| 实施顺序与依据 | 模型发现 | 思考 | 加速 | 首批验收重点 |
| --- | --- | --- | --- | --- |
| 1. [Google Gemini](https://ai.google.dev/gemini-api/docs/openai) | 兼容接口 `/v1beta/openai/models` | `reasoning_effort`（已覆盖 `gemini-3.1-flash-lite`、`gemini-2.5-pro*`、`gemini-3*-pro*` 如 `gemini-3.1-pro-preview`，不能强制关闭）；尝试透传 `google.thinking_config.include_thoughts` 展示思考流，HTTP 400 自动降级重试 | [Priority](https://ai.google.dev/gemini-api/docs/priority-inference) 用 `service_tier=priority`，可能回落到标准档 | 已完成真机流式、思考时间线与上限截断实测；持续验证多档位与加速降级提示。 |
| 2. [OpenAI](https://platform.openai.com/docs/api-reference/models/list) | `/v1/models` | [Chat 用 reasoning_effort，Responses 用 reasoning.effort](https://platform.openai.com/docs/guides/reasoning)，仅选模型列明的档位 | [服务档](https://platform.openai.com/docs/guides/priority-processing)按接口版本映射 `service_tier`，核对 fast 或 priority | 先用 Chat Completions。检查切换型号后可选档位更新，旧参数不会带入。[原生压缩候选](model-gateway.md) 单独验证 Responses 按需压缩。云端续接另行评估。 |
| 3. [DeepSeek](https://api-docs.deepseek.com/api/list-models) | `/models`，读取可用能力 | [thinking.type 与 reasoning_effort](https://api-docs.deepseek.com/guides/thinking_mode)按模型组合 | 待核 | 按型号校验思考开关和强度组合。未核验加速时隐藏入口，拒绝伪造服务档。 |
| 4. [Anthropic Claude](https://platform.claude.com/docs/en/api/http/models/list) | `/v1/models`，按游标翻页 | [output_config.effort](https://platform.claude.com/docs/en/build-with-claude/effort)，旧版思考预算单独处理 | [speed=fast](https://platform.claude.com/docs/en/build-with-claude/fast-mode) 与[服务等级](https://platform.claude.com/docs/en/api/service-tiers)分别核对 | 单独验证 Messages 请求和目录分页。区分思考强度、生成速度与服务等级，不套用兼容接口字段。 |

## Gemini 4 的会话选择

按 [Google 兼容接口的档位表](https://ai.google.dev/gemini-api/docs/openai#thinking)匹配当前连接实际返回的文本模型。四款均可自动选择思考强度，也可手选低、中、高。Neon 和 Hydrogen 另支持极高，Helium 另支持最低和极高。

- 正式 ID 为 `gemini-4-carbon`、`gemini-4-neon`、`gemini-4-hydrogen` 和 `gemini-helium`。不改写名称或自动迁移到其他型号。已弃用的 Argon、未经核实的别名、Live 和翻译型号不在新增范围内。
- 目录、流式思考和项目只读工具使用同一组型号。流式请求通过 `extra_body.google.thinking_config.include_thoughts` 请求思考摘要。若收到 HTTP 400，去掉该扩展重试一次，保留用户选择的档位。不开放优先计费。
- [目录与选择](../../tests/models/test_catalog.py)、[流式回退](../../tests/models/test_gemini.py)和[工具调用](../../tests/test_project_tools.py)使用模拟响应。账号额度和真实输出仍需单独验证。

## 何时能标为支持

按[走查清单](../workflows/verification.md)分别记录发现、文本会话、思考和加速的证据。无凭据时保留「仅文档」或「模拟通过」，未交付的适配器不在可连接列表中展示。个别厂商未验证的可选能力保持关闭，不阻塞其他厂商交付。

## 怎样决定菜单里显示什么

先选连接，再从目录筛出可用于文本对话的条目。可选参数只在服务商明确说明、当前协议能表达、账号没有已知限制且 ALDER 已通过映射测试时开放。能列出不保证有额度。目录没有能力字段时使用按模型版本维护的规则，禁止为探测权限遍历调用模型。

- **目录**写查询方式。公开目录只供选型，不能证明账号授权。写「手填」的先用官方 ID 或部署名，表示尚未核定动态发现路径。普通聊天密钥不自动升级为管理凭据。需要云身份或签名的请求由对应适配器在可信侧处理，不得将 API Key 当作通用凭据。
- **思考**只列代表性映射。档位、开关、预算分别展示。自动沿用模型默认值。不能调节的推理模型仍可对话。不得因模型名含 Flash、Max 或 Thinking 就打开开关。
- **加速**只认明确的服务档或速度控制。下表空缺用「待核」表示，默认不发该字段。降低思考、更换快模型、优先排队和提高生成速度是不同操作。收到降级回执要标示实际档位。

## 后续候选（不计入 M2.1 验收）

<details>
<summary>展开其余 43 个调研条目，包括托管、聚合与本机服务</summary>

同名模型在不同平台、地区或 API 版本下分别核对。以下仅供后续选型，不会自动出现在设置中。

新增厂商先找官方接口，记录协议版本、认证方式、地区、授权端点、目录来源和模型修订。已有协议复用[单轮契约](../contracts/model-gateway.md)，新增专有认证或原生请求体时补独立适配器和[验证用例](../workflows/verification.md)。其他受信兼容服务若已核准列表协议，可按该协议发现模型，否则手填 ID，默认不发送可选参数。禁止扫描任意域名或把一把密钥拿去试多家平台。

### 直接提供模型的服务

| 服务及官方依据 | 目录或选择依据 | 思考映射 | 加速映射 |
| --- | --- | --- | --- |
| [xAI Grok](https://docs.x.ai/developers/rest-api-reference/inference/models) | `/v1/models` | [reasoning_effort](https://docs.grok.com/developers/model-capabilities/text/reasoning)按版本 | [service_tier=priority](https://docs.grok.com/developers/advanced-api-usage/priority-processing) |
| [Mistral](https://docs.mistral.ai/api/endpoint/models) | List Models，筛对话能力 | [reasoning_effort](https://docs.mistral.ai/inference/conversations/reasoning)，区分思考块和答案 | [service_tier=auto](https://docs.mistral.ai/inference/priority-tier) 可使用优先档，需付费确认 |
| [Cohere](https://docs.cohere.com/reference/list-models) | `/v1/models`，按聊天端点筛选 | [思考开关与 token_budget](https://docs.cohere.com/v2/docs/reasoning) | 待核 |
| [智谱 GLM](https://docs.bigmodel.cn/cn/api/introduction) / [Z.AI](https://docs.z.ai/guides/capabilities/thinking) | 分开配置地区和密钥，手填 | 分版本核对 `thinking.type` 与 `reasoning_effort`，部分型号不能关闭 | 待核 |
| [月之暗面 Kimi](https://platform.kimi.ai/docs/models) | 手填，过滤已弃用项 | [thinking.type](https://platform.kimi.com/docs/api/chat)，按型号允许关闭 | 待核 |
| [MiniMax](https://platform.minimax.io/docs/api-reference/text-openai-api) | 手填，区分协议 | [thinking](https://platform.minimax.io/docs/guides/text-generation)按模型核对，分离思考文本不代表调节强度 | 待核 |
| [小米 MiMo](https://mimo.mi.com/docs/zh-CN/api/model/list-models) | `/v1/models` | [thinking.type](https://mimo.mi.com/docs/zh-CN/quick-start/usage-guide/text-generation/deep-thinking)按型号 | 待核 |
| [百川智能](https://platform.baichuan-ai.com/docs-v2/api) | 手填，先核定通用模型权限 | 待核 | 待核 |
| [阶跃星辰 StepFun](https://platform.stepfun.com/docs/zh/guides/models/list) | 手填 | [推理模型](https://platform.stepfun.com/docs/zh/guides/models/reasoning)逐项核定 | 待核 |
| [讯飞星火](https://www.xfyun.cn/doc/spark/HTTP%E8%B0%83%E7%94%A8%E6%96%87%E6%A1%A3.html) | 按 HTTP 接口手填 | 待核 | 待核 |
| [零一万物 Yi](https://platform.lingyiwanwu.com/docs) | 手填，先核对服务可用性 | 待核 | 待核 |
| [AI21 Jamba](https://docs.ai21.com/docs/jamba-foundation-models) | 手填 | 待核 | 待核 |
| [Perplexity](https://docs.perplexity.ai/docs/agent-api/openai-compatibility) | 按接口手填 | 能联网或调用工具的路径须单独授权，不混入纯文本默认项 | 待核 |

### 云平台、托管推理与聚合网关

网关可能把请求转给下游。必须披露接收方和路由限制。若用户限定了厂商或地区却无法锁定，阻止发送。托管平台的部署名称、基础模型 ID、账号下可用的端点分别保存。

| 服务及官方依据 | 目录或选择依据 | 思考映射 | 加速映射 |
| --- | --- | --- | --- |
| [阿里云百炼 Qwen](https://help.aliyun.com/zh/model-studio/list-models) | 按区域和工作空间查列表 | [enable_thinking](https://help.aliyun.com/zh/model-studio/deep-thinking)等按型号核对 | 待核 |
| [火山方舟 豆包](https://docs.volcengine.com/docs/ark/model-list?lang=zh) | 手填模型或接入点 | Chat 用 `thinking.type`，另核对 [Responses 思考配置](https://docs.volcengine.com/docs/ark/responses-api-deep-thinking?lang=zh) | 待核 |
| [百度千帆 文心](https://cloud.baidu.com/doc/qianfan-api/s/3m7of64lb) | 按区域手填模型 | 待核 | 待核 |
| [腾讯云 TokenHub 混元](https://cloud.tencent.com/document/product/1729/111007) | 手填 | `reasoning_effort` 按平台映射 | 待核 |
| [硅基流动](https://docs.siliconflow.cn/docs/api/chat-completions-post) | [按聊天类型筛选](https://docs.siliconflow.cn/docs/api/models-get) | 分型号核对 `enable_thinking`、`thinking_budget`、`reasoning_effort`，不全量透传 | 待核 |
| [Amazon Bedrock](https://docs.aws.amazon.com/bedrock/latest/APIReference/API_ListFoundationModels.html) | 分区域 ListFoundationModels，另核推理配置与权限 | 分模型与 API | [服务等级](https://docs.aws.amazon.com/bedrock/latest/userguide/service-tiers-inference.html)按调用接口编码 priority |
| [Azure OpenAI / Foundry](https://learn.microsoft.com/en-us/rest/api/aiservices/accountmanagement/deployments/list) | 手填部署，另获管理权限才枚举部署 | 按部署和 API 版本 | 待核 |
| [Google Vertex AI](https://cloud.google.com/vertex-ai/generative-ai/docs/model-garden/explore-models) | 目录选型，手填项目、区域与模型或部署 | 与 Gemini 开发者接口分开 | 待核 |
| [IBM watsonx.ai Software](https://cloud.ibm.com/docs/apis/watsonx-ai-cp/watsonx-ai-cp-2.2.1) | `foundation_model_specs`，核对集群版本 | 待核 | 待核 |
| [Oracle OCI](https://docs.oracle.com/en-us/iaas/Content/generative-ai/model-discovery.htm) | 按区域和权限查模型目录与托管方式 | 待核 | 待核 |
| [Scaleway](https://www.scaleway.com/en/docs/generative-apis/api-cli/using-models-api/) | `/v1/models`，区分共享和专有部署 | 待核 | 待核 |
| [DigitalOcean](https://docs.digitalocean.com/reference/dots/reference/serverless-inference/inference-list-models/) | `/v1/models` | 待核 | 待核 |
| [OVHcloud AI Endpoints](https://docs.ovhcloud.com/en/guides/public-cloud/ai-machine-learning/ai-endpoints-capabilities) | 手填，核对地区与部署 | 待核 | 待核 |
| [Databricks](https://docs.databricks.com/api/model-serving/v1/list-inference-endpoints) | 工作区列举服务端点 | 待核 | 待核 |
| [Cloudflare Workers AI](https://developers.cloudflare.com/api/ai/models/methods/list/) | 按账号查模型，过滤[兼容端点](https://developers.cloudflare.com/workers-ai/configuration/open-ai-compatibility/) | 待核 | 待核 |
| [Groq](https://console.groq.com/docs/models) | `/openai/v1/models` | [reasoning_effort](https://console.groq.com/docs/reasoning) | [service_tier=performance](https://console.groq.com/docs/service-tiers)，核对账号资格 |
| [Cerebras](https://inference-docs.cerebras.ai/api-reference/models/list-models) | `/v1/models` | [按型号核对推理选项](https://inference-docs.cerebras.ai/capabilities/reasoning) | 待核 |
| [Together AI](https://docs.together.ai/docs/serverless/models) | 先按在线目录手填 | [reasoning_effort](https://docs.together.ai/docs/inference/chat/reasoning) | 待核 |
| [Fireworks AI](https://docs.fireworks.ai/api-reference/list-models) | 账号模型目录，另核部署 | [reasoning_effort 或 thinking](https://docs.fireworks.ai/guides/reasoning) | 待核 |
| [SambaNova SambaStack](https://docs.sambanova.ai/docs/en/release-notes/sambastack) | 按部署版本核对 `/v1/models` | 待核 | 待核 |
| [DeepInfra](https://docs.deepinfra.com/models) | 按[聊天接口](https://docs.deepinfra.com/chat/overview)手填 | 待核 | 待核 |
| [Nebius Token Factory](https://docs.tokenfactory.nebius.com/quickstart) | 手填 | 待核 | 待核 |
| [Hugging Face Inference Providers](https://huggingface.co/docs/inference-providers/hub-api) | 路由目录 `/v1/models`，核对下游 | 以实际提供方声明为限 | 待核 |
| [OpenRouter](https://openrouter.ai/docs/api-reference/list-available-models) | 优先 `/api/v1/models/user`，区分公开列表 | [reasoning](https://openrouter.ai/docs/use-cases/reasoning-tokens) 与下游允许参数取交集 | 路由排序不当作付费加速 |
| [Vercel AI Gateway](https://vercel.com/docs/ai-gateway/models-and-providers) | 公开 `/v1/models`，不附带凭据 | 按路由核对 | 待核 |

### 本机与自托管服务

默认本机范围限回环地址。连接远程部署必须走独立的受信端点和网络授权，不能复用本机豁免。

| 服务及官方依据 | 目录或选择依据 | 思考映射 | 加速映射 |
| --- | --- | --- | --- |
| [Ollama](https://docs.ollama.com/api/tags) | `/api/tags`，排除未经授权的远端模型 | [think](https://docs.ollama.com/capabilities/thinking)按模型用开关或级别 | 待核 |
| [LM Studio](https://lmstudio.ai/docs/developer/rest/list) | `/api/v1/models`，区分已下载与已加载 | 待核 | 待核 |
| [llama.cpp](https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md) | 服务器 `/v1/models` | 按模板核对 | 待核 |
| [vLLM](https://docs.vllm.ai/en/stable/serving/online_serving/openai_compatible_server/) | 按部署版本验证兼容列表，失败则手填 | 模板差异单独核对 | 待核 |
| [NVIDIA NIM](https://docs.nvidia.com/nim/large-language-models/latest/api-reference.html) | `/v1/models` 查在服务的模型 | 按部署核对 | 待核 |

</details>

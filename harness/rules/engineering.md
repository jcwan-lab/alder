# 工程约定与代码评审规则

修改前按[风险分级](../boundaries/README.md)确认影响。涉及沙箱路径安全、Agent 工具权限、持久化状态机、事务回滚或 Eval 验收规则时，先查[风险区](../boundaries/zones.md)的人工检查点。

## 一、ALDER Agent 工程红线

以下四条约束直接对应[ADR-0001](../decisions/0001-local-first-and-read-write-isolation.md)，代码评审一票否决：

1. **禁止给 Agent Runtime 暴露任何磁盘写工具**：文件巡检只绑定获准的只读工具，可产出结构化 `ChangePlan`。规划中的[研究任务](../architecture/research-runtime.md)只产出结果与证据。两者都禁止直接调用 `os.rename`、`shutil.move`、`unlink` 或写入目标目录。
2. **禁止裸路径操作**：所有本地文件读取与写入都必须经由统一的 `SandboxRoot` 路径解析器，先做 `realpath` 规范化并校验路径仍位于 `SandboxRoot` 之内，拦截软链逃逸与 `..` 路径穿越。
3. **禁止未截断且未脱敏的原始大文本进入上下文**：抽读 PDF/文本/目录列表的工具必须在工具层施加硬长度上限、执行本地 PII 脱敏（默认开启，脱敏记录写入 Trace）并返回截断标记；原始片段经提炼沉淀为 `FileCard` 后必须从后续推理上下文中裁剪。
4. **禁止无 `UndoLog` 的写入提交**：任何落地到磁盘的移动、重命名、导出或文本补丁，必须在提交前落盘可校验的 `UndoLog`，且支持逆序安全回滚。`delete_workspace` / `delete_project` / `delete_conversation` 仅清理 ALDER 本机 SQLite 私有记录，严禁触碰用户磁盘文件。
5. **禁止静默外发与思考隐私泄漏**：云端模型调用必须校验显式同意与固定 HTTPS 端点白名单；日常交互对话不注入 ALDER 人设 `SystemMessage`（仅单次内部 `one_shot` 助手保留任务指令）；实时思考过程原文仅限前端时间线展示，禁止写入 SQLite / `desktop.json` 或回灌后续历史。

## 二、枚举与严格类型约定

Python 和 TypeScript 均禁止在业务代码中散落魔法字符串或裸 `dict` / `any`：

- **Python 枚举**：所有有限集合（任务状态、`ChangeOp` 类型、风险标签、错误码、回滚状态）统一使用 `StrEnum` 按业务域拆分在 `src/alder/contracts/` 或 `apps/sidecar/`；SQLite 约束、Pydantic Schema 与 Service 共用同一份枚举。
- **Pydantic 契约基类**：
  - 外部入参与工具调用参数统一启用 `extra="forbid"`，拒绝未声明字段；
  - 内部 DTO、响应结构与 `ChangePlan` / `FileCard` / `UndoLog` 均采用强类型 Pydantic 模型，外部工具返回的动态结果在进入 Agent 状态前必须完成校验与归一化。
- **桌面类型、控件与语言** React 通过 `apps/web/src/core/ipc/` 调用具名命令（流式输出走 Tauri `Channel<StreamEvent>`），保持 TypeScript、Rust 和 Python 的字段一致。下拉选择统一使用自定义无障碍组件 `apps/web/src/components/Select.tsx`，避免原生 `<select>` 风格割裂或在 `<dialog>` 内裁切。界面默认英文，可选简体中文，新增用户文案同步维护两种语言。
- **分模块配置（Settings）**：禁止在业务代码中散落 `os.environ.get(...)`。所有环境变量（含 LLM API Key、模型端点、本机数据目录、默认上下文上限与步数上限）统一收敛在分模块 Settings 类中读取，且凭据禁止出现在日志、Trace 导出或 Eval 报告中。

## 三、分层与文件规模约束

- **单文件职责红线**：单文件保持单一职责，建议控制在 500 行以内，必要时放宽至 1000 行；超过 1000 行或承载多个独立子职责时必须拆分子目录包。
- **Python 源码**　`src/alder/` 是可安装核心包，统一用 `alder.*` 或包内相对导入。核心不依赖 `apps/` 或顶层 `evals/`。模型实现由服务注入，循环仅使用 `Planner` 协议。参见 [ADR-0008](../decisions/0008-python-source-layout.md)。
- **单向依赖**：Python 遵守 `apps/sidecar` 消息入口 → `services/` → `src/alder/storage/` 单向依赖；`src/alder/agent_loop` 组装工具和图，`src/alder/runtime`、`src/alder/tools` 各自独立，不能反向依赖决策循环。三者严禁依赖 `src/alder/executor`；`src/alder/executor` 严禁依赖 LLM SDK 或 `src/alder/runtime`。
- **Sandbox 分层**　按 [ADR-0011](../decisions/0011-sandbox-boundaries.md) 拆分时，公共只读实现不得依赖写入侧。任务服务注入受限接口，工具无权签发授权。涉及外部服务时分别检查目的地、出站字段与返回结果的可见性，参见[验收指南](../workflows/verification.md)。
- **函数签名**：所有核心函数注明完整输入和返回类型。

## 四、跨模块改动与仓库卫生

- 改动 `FileCard`、`ChangePlan`、`CheckpointState`、`UndoLog` 或 `EvalReport` 格式时，必须同时检查生产者、消费者、历史持久化样本与沙箱 Eval 夹具。
- 仓库中的测试样例与 Eval 夹具全部使用合成或脱敏数据，严禁将个人真实发票、合同、身份证件扫描件、私有路径或真实 API Key 提交进仓库。

## 五、文档与产品语言

- README、Agent 指南、版本计划与 ADR 用中文（根 `README.md` 同步英文概览），写作要求遵循[文档写作约定](../../AGENTS.md)。
- 代码标识、枚举值、IPC 字段与默认工程日志用英文；用户文档内容与原始文件名保留原文。

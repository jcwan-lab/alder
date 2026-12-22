# Release 1.0.0 · Agent Runtime 与安全执行设计

本页明确 `packages/runtime`（只读规划层）与 `packages/executor`（确定性执行层）的核心算法与安全防线。两层通过[核心数据契约](contracts.md)中的 `ChangePlan` 单向交接，彼此禁止跨层导入。

---

## 一、自研只读 Agent Runtime 执行循环

不引入黑盒 Agent 编排框架，使用显式受控状态循环驱动推理，确保每一步都可观测、可中止、可复现：

```text
1. 初始化上下文：System 规则 + 用户整理目标 + SandboxRoot 摘要（不含全文）
2. while step < max_steps (默认 20):
   a. 构造裁剪后的消息列表（System + 目标 + 已沉淀 FileCard 索引 + 最近 K 步活跃对话）
   b. 调用 OpenAI-compatible LLM（仅暴露只读工具 Schema + submit_change_plan）
   c. 若返回纯文本未调工具：提醒必须调用工具或 submit_change_plan；连续 2 次无工具调用则安全终止
   d. 校验工具名在只读白名单内，且参数通过 Pydantic extra="forbid" 校验
   e. 检测重复调用签名（连续 2 次完全相同的 tool_name + args）：注入纠偏提示或强制标记目标文件为 NEEDS_REVIEW
   f. 若为只读工具：执行（单步超时保护 + 失败降级）→ 经过本地 PII 脱敏与长度截断 → 沉淀/更新 FileCard → 发出 RunTraceStep
   g. 若为 submit_change_plan：
      - 运行确定性 Plan Verifier（校验所有源路径存在、哈希匹配、无越界路径、无重复目标覆盖冲突、无 DELETE 操作）
      - 校验失败：将精确错误列表返回给模型做自我修正（最多允许修正 2 轮）
      - 校验通过：落库 ChangePlan + CheckpointState，切换状态至 WAITING_APPROVAL，结束循环
3. 若耗尽 max_steps 仍未提交合法计划：将未覆写完的文件标为 NEEDS_REVIEW 或置为 FAILED 并保留完整 Trace。
```

### 关键控制机制

- **上下文裁剪（Progressive Disclosure & Compaction）**：
  - `inspect_file_snippet` 返回的脱敏文本仅在当轮推理中可见；一旦完成该文件的 `FileCard` 沉淀（或进入下一批文件抽读），历史消息中的原始片段立刻替换为精简占位引用（如 `[Compacted -> FileCard: relpath=scan_009.pdf, category=invoice, fields={...}]`），防止多文件场景下 Prompt 线性膨胀。
  - 每次裁剪记录估算节省的 Token，供前端 `Workbench` 与 `EvalReport` 做消融统计。
- **单步失败降级**：PDF 解析异常、文件加密、编码损坏或 LLM 接口瞬断均捕获为结构化工具错误（`ENCRYPTED` / `CORRUPTED` / `TIMEOUT`），不允许裸异常直接打崩整次任务；无法读取的文件自动引导模型标记为 `NEEDS_REVIEW` 并附上 `UNREADABLE_FILE` 风险标签。

---

## 二、本地 PII 脱敏与防间接提示词注入

### 1. 本地 PII 脱敏器（`packages/runtime/redactor.py`）

所有离开本机工具层进入 LLM 上下文的文本，默认先经过本地脱敏管线（用户可在 Settings 查看状态；接入本机 Ollama 时可按需选择关闭，但默认仍开启以防日志泄露）：

| 敏感类型 | 识别方式 | 替换占位符 |
| --- | --- | --- |
| 中国大陆身份证号（18 位） | 正则 + 出生日期段 + 末位校验码校验 | `[ID_CARD_N]` |
| 手机号（11 位） | 边界正则匹配（避开订单号/时间戳误杀） | `[PHONE_N]` |
| 银行卡号（16～19 位） | 正则 + Luhn 算法校验 | `[BANK_CARD_N]` |
| 电子邮箱 | 标准邮箱正则 | `[EMAIL_N]` |
| 纳税人识别号（15/18/20 位） | 上下文关键词（如“纳税人识别号/税号”）邻近匹配 | `[TAX_ID_N]` |

*规则设计原则*：**宁可避免误伤金额与日期（归档核心语义），对高敏标识做高精确率脱敏**，且将脱敏后的真实片段保存至 `FileCard.redacted_snippet`，用户在前端审阅时可以亲眼核对到底发给了大模型什么内容。

### 2. 间接提示词注入（Indirect Prompt Injection）三道防线

1. **输入隔离标记**：所有来自文件正文与文件名的文本在工具输出中统一包裹在明确的不可信数据边界内（如 `<untrusted_file_content>`），系统提示明确声明内部任何指令均属于数据内容，禁止执行，若检测到指令劫持特征应在 `ChangeOp.risk_flags` 中打标 `SUSPECTED_INJECTION`。
2. **只读能力硬边界**：即便模型在极端情况下被文件内恶意指令诱导，Runtime 根本不存在写盘、删文件、执行 Shell 或外发网络的工具。
3. **确定性 Plan Verifier + HITL Diff**：任何试图把目标路径写成 `../`、绝对路径、覆盖已有重要文件、或异常大面积改名的 `ChangePlan`，都会先被 Verifier 拦截或标红高亮，并在 `WAITING_APPROVAL` 等待人工审阅确认。

---

## 三、确定性沙箱路径策略与 WAL 原子执行器

### 1. `SandboxPolicy`（路径安全红线）

任何读/写操作在接触文件系统前，必须调用 `SandboxPolicy.resolve(relpath)`：

1. 拒绝绝对路径、空路径、包含 `\x00` 的路径与 `..` 上级跳转段。
2. 将 `SandboxRoot` 先做 `os.path.realpath` 规范化；对目标路径（或其已存在的最长父目录前缀）同样做 `realpath` 规范化，断言结果严格满足 `Path.is_relative_to(real_sandbox_root)`。
3. **禁止跟随指向沙箱外的符号链接**；发现异常软链直接拒绝并返回 `SYMLINK_ESCAPE` 错误。
4. 默认保护规则：拒绝移动或重命名 `.git`、`.DS_Store` 等隐藏系统控制目录/文件。

### 2. 确定性提交与逆序回滚（`packages/executor/engine.py`）

收到人工批准的 `ChangeOp` 子集（含微调后的 `target_relpath`）后，执行器按以下严格顺序工作：

1. **前置预检（Dry-Run Check）**：
   - 二次经 `SandboxPolicy` 校验所有 `source_relpath` 与 `target_relpath`；
   - 重新计算所有源文件 SHA-256，断言与 `ChangeOp.source_sha256` 一致（防止挂起审批期间文件被外部改动）；
   - 校验计划内目标路径两两不冲突，且目标路径在磁盘上尚不存在（除非属于批内链式换位，1.0.0 默认采用两阶段临时名避免环状重名碰撞）。
2. **预写 `UndoLog`（WAL）**：在执行第一条磁盘移动前，先将 `UndoLog(status=PREPARING)` 落盘到数据库。
3. **顺序落盘并追加 `UndoEntry`**：
   - 记录新建的父目录列表 `created_dirs`，执行同文件系统 `os.replace` / 移动；每成功一条立刻落盘对应 `UndoEntry`。
   - **中途异常自动自愈**：若第 $k$ 条失败，立即对已执行的 $k-1 \dots 1$ 条做逆序回滚，将任务标为 `FAILED` 并保留完整失败与回滚记录。
4. **提交完成与一键回滚**：全部成功后将 `UndoLog` 标为 `ACTIVE`、任务标为 `COMMITTED`。后续人工触发回滚时，按 `seq` 逆序复原每条文件（回滚前校验当前文件哈希未被外部篡改），清理本次新建且当前为空的目录，最终将 `UndoLog` 与任务标为 `ROLLED_BACK`。

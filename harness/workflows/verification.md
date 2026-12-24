# 本地验证指南

先按[开发指南](../../dev/README.md)准备工具链。只在合成目录和临时 SQLite 库上运行文件测试。

| 变更 | 命令或动作 | 预期 |
| --- | --- | --- |
| Python 安装与目录迁移 | [独立导入与管道验证](../../dev/README.md)，再跑 `uv run --locked ruff check apps src evals tests` | 导入路径为 `src/alder`、IPC 健康检查成功、静态检查通过 |
| 文档、架构、共享类型、执行器 | `./dev/test.sh` | 链接、导入边界、枚举、预检、日志与回滚通过 |
| Sidecar | `./dev/test.sh tests/test_sidecar.py` | 非法消息被拒，连续请求可关联，EOF 后退出 |
| 桌面界面 | `npm --prefix apps/web run build` | TypeScript 和 Vite 构建通过 |
| Rust 桥 | `npm --prefix apps/web run sidecar` 后执行 `cargo test --locked --manifest-path apps/web/src-tauri/Cargo.toml` | 拒绝错号或过长回复，真实子进程处理两次请求后退出 |
| 应用包 | 按[构建与自检](../../dev/README.md)运行 `--check-sidecar` 后打开应用 | 无需开发服务器，显示 Connected，手动检查刷新时间 |

## Sandbox 文档与实现如何分别验收

仅改设计时，运行 `./dev/test.sh tests/test_agent_links.py` 检查入口、本地链接、页面路由和开发学习编号。手工核对 [ADR-0011](../decisions/0011-sandbox-boundaries.md)、[架构](../architecture/sandbox.md)、[契约](../contracts/sandbox.md)与[分版验收表](../plan/README.md)，尤其区分现状和规划。

后续改实现时，先用 `./dev/test.sh tests/test_architecture_boundaries.py tests/sandbox tests/tools tests/executor tests/test_filing.py` 固定当前行为，再补新增场景并运行完整套件。只用合成目录、临时库、模拟传输和无真实凭据的测试进程。文档检查或导入边界通过不能证明操作系统隔离生效。

- 文件层同时检查尝试次数、访问结果、文件树与撤销日志。覆盖规划期间撤权、预检竞争和未知提交状态。
- 网络层比较模拟接收端实际收到的字段和调用数。用合成标记检查请求头、地址、正文及跳转，验证离线时没有公开请求。
- 进程层对照允许访问、拒绝访问与隔离后端不可用三种结果。记录受管进程清理和外部服务不受影响的证据。

## M5 工作站文件夹注册

- [目录测试](../../tests/test_workspace_folders.py)覆盖根目录 BACKGROUND.md、忽略嵌套背景、受限读取、目录变动、重复注册、超时、分页与重启。[前端测试](../../apps/web/tests/folderReview.test.mjs)覆盖单次请求、建议字段、离线回退和新项目隔离。
- 用临时目录和独立数据库走查。检查取消勾选的片段未进入请求。修改建议、预览、返回再预览，模型只应收到一次请求。最终确认前数据库应为空。确认后重新加载，不应重读目录。
- 已用 Chrome、真实 Python Sidecar、模拟目录选择及模型回复验证上述流程。原生选择器和真实模型输出质量需在桌面单独验收。

## M5 项目和会话推荐

[推荐测试](../../apps/web/tests/recommendations.test.mjs)检查六种类型的双语建议、请求范围、重复或越界结果。Chrome 用模拟模型验证了创建、取消推荐、进入项目、填入问题和返回。检查未发送前会话数不变，重新进入不重复请求。文件夹检查与确认时勾选的项目推荐是两次独立调用。

## M5 临时项目回归

在根目录运行 `node --experimental-strip-types --test apps/web/tests/*.test.mjs`，63 项通过。[编辑器测试](../../apps/web/tests/projectEditor.test.mjs)验证全文范围、重复文字定位、跨段引用、结构保护、旧建议失效与项目隔离。[工作站测试](../../apps/web/tests/stations.test.mjs)覆盖共创输入边界、模型回复校验、默认设置复制、项目归属与最近会话排序。[向导测试](../../apps/web/tests/projectWizard.test.mjs)覆盖模板、首轮绑定及报告隔离。`npm --prefix apps/web run build` 通过。使用独立 Chrome 预览走查中文双项目及英文模拟模型多轮修改、格式错误、手动带入背景。确认「最近」默认展开，收起再展开时项目分组和未发送的草稿保留。窄窗通过顶栏搜索打开早期会话和报告。

在「最近」右键重命名项目会话。核对项目列表、顶部标题和搜索结果，切换语言后自定义名称保持不变。试用取消、空白名称和保存失败重试。[持久化测试](../../tests/test_conversation_titles.py)验证名称校验、历史分页与重启恢复。Rust 打包联调在临时库中验证重命名回执和重启后的会话摘要。真实模型的润色质量未验证。目录仍是窗口内草稿。

在 [Sidecar 模型测试](../../tests/models/test_chat.py)使用合成消息验证单次润色与已存在的会话 ID 隔离，拒绝错误轮次和保存请求。桌面预览使用模拟回复走查手动编辑、切换项目、全文润色、编辑框引用、预览跨段引用、切换文档、输入停顿、撤回、过期回复与手动带入。真实本机模型的输出质量仍需另测。

## 本地项目验证入口（规划）

先按[窗口向导走查](../plan/release_1.0.0/ui-and-eval.md)验证没有真实目录访问。进入研究 MVP 后，再按[本地项目验收矩阵](../plan/release_1.0.1/evaluation.md)检查只读接入、授权写入、跨会话隔离和中断恢复。使用临时根与合成资料，记录版本、文件树差异和脱敏回执。文档和模拟测试通过不能替代真实执行器的回归结果。

## M4 只读 Sandbox 验证记录

重构前，导入边界、只读工具、执行器与文件任务共 77 项通过。重构后运行 `./dev/test.sh`，全量 200 项通过。新增[授权与读取](../../tests/sandbox/test_grants.py)、[导入依赖](../../tests/test_architecture_boundaries.py)和[文件任务](../../tests/test_filing.py)回归，覆盖跨步骤错用、目录替换、排队中退出、撤权后返回和异常清理。

- `ruff check apps src evals tests` 通过。Node 22 执行 `node --experimental-strip-types --test apps/web/tests/*.test.mjs`，26 项通过。`npm --prefix apps/web run build` 通过。
- `npm --prefix apps/web run sidecar` 重新打包后，`cargo test --locked --offline --manifest-path apps/web/src-tauri/Cargo.toml` 五项通过，含合成文件的跨进程重启、审批和撤销。受限测试环境拒绝 PyInstaller 初始化信号量时，子进程会在健康检查前退出。本次在允许初始化信号量的本机环境完成联调。

本轮使用合成目录，没有操作个人文件，未覆盖原生选择器手工走查或平台级进程隔离。

## 桌面迁移验收

2026-12-23 在 Apple Silicon Mac 上使用隔离构建目录，Python 3.12、Node 22、Tauri 2。Python 71 项、Rust 2 项、Ruff、TypeScript、Vite 和 macOS 应用构建通过。

实际打开 Release 应用，核对概览、运行环境、侧栏收起、重新检查时间刷新。首次显示英文，切换中文并退出，重开后保留中文，最后恢复英文。健康检查查询内存 SQLite，不接触个人文件。未做签名公证、其他平台测试或无开发环境的新机安装验证。

## 只读工具与首版构建

2026-12-23 复跑 `./dev/test.sh`、Ruff、前端构建、Rust 两项测试和 macOS 应用构建。包内 `--check-sidecar` 返回 `ok`、`1.0.0`、`sqlite`。本次自检只覆盖健康检查。三个文件工具另按 [M2](../plan/release_1.0.0/m2.md) 在 Python 层验证。

## 会话工作台和图执行分层

本轮通过 Python 94 项、Rust 2 项、Ruff、TypeScript、Vite 和 macOS 打包自检。运行层测试用独立的提问图验证同进程暂停、节点重入、跨任务误用和重复恢复。桌面样例只对合成文件调用工具，不启用检查点。

在根目录用 Node 22.22 运行 `node --experimental-strip-types --test apps/web/tests/*.test.mjs`，其中八项为原工作台测试，覆盖本机模型配置、详情路径、历史筛选、目标冲突、模拟审批、双语场景、普通消息和结果排序。浏览器预览另走查了中英文导航和窄窗口布局。上述检查不覆盖真实模型、进程重启后的恢复或桌面写入。

## Python 核心包迁移验收

按 [ADR-0008](../decisions/0008-python-source-layout.md) 验证新布局。在仓库外用独立环境安装构建出的 wheel，确认仅包含 `alder` 和发行元数据。隔离模式可导入循环、样例策略、运行层、执行器和存储。原来的 94 项测试全部保留，新增核心包独立导入和应用依赖边界两项。

在 macOS 重建桌面应用。Rust 桥连续请求健康检查、合成巡检、健康检查，关闭输入后子进程正常退出。包内自检返回 `ok`。前端回归覆盖四项路由与预览测试，以及中英文工作台的选择、模拟审批、撤销和驳回。未操作个人文件。

## M3 本机多轮会话

运行 `./dev/test.sh tests/models tests/test_sidecar.py`。模拟模型检查完整的 HTTP 请求。第三轮只带本会话前两轮，重发不重复请求，失败后可继续。非法地址、额外角色、工具调用、重定向和过大响应均被拒绝。另按[开发指南](../../dev/README.md)对实际模型手动验证回答与上下文。

本轮 Python 127 项、Rust 3 项、前端 5 项、Ruff、TypeScript、Vite、macOS 构建与包内自检通过。在 macOS 用编译后的界面、测试用 Tauri 调用替身、包内 Python 子进程和回环 HTTP 模拟端点验证了三轮文本、新会话隔离、服务报错、恢复和断开。Rust 另测应答匹配、实际子进程、失效会话与合成票据巡检。尚未用真实模型在原生窗口完成三轮验收。

## 工作台外观回归

在 920 × 640 和 500 × 440 窗口检查标题、输入区和「文件整理」展开后的三个场景。从侧栏「能力」选择同一场景，确认草稿一致。中英文与浅深两种外观均可用。点击示例只填入草稿，切换外观后草稿保留。显式发送后可从演示会话打开只读巡检，核对深色模式下的文件名和审批栏。刷新后保留语言与外观，不保留演示任务。

## 窗口内离线研究预览的历史基线

运行 `node --experimental-strip-types --test apps/web/tests/*.test.mjs`，工作台 8 项与[研究预览 9 项](../../apps/web/tests/research.test.mjs)应全部通过。运行 `npm --prefix apps/web run build` 检查类型和打包。

1. 新建工作空间，点「深度研究 → 下周拍什么？→ 用示例体验 → 开始研究」。切至账号，点同行甲的 70，应看到第 7、8 行和 (60 + 80) ÷ 2。排除 210 后自己的中位数从 35 变 30，数据页仍有 12 行。
2. 点「换成我的数据」。粘贴下表，先将末尾的 0 留空，应提示第 3 行。改正后核对只有一个账号，确认同平台和观察期才可开始。新报告应只有两行，中位数 5，选题样本不足。旧报告独立保留。
3. 从报告回会话，或从历史与项目重开。检查没有重复任务，文件审批数不变。刷新后确认窗口内记录清空。

```text
账号,作品ID,选题,7天点赞
甲,01,教程,10
甲,02,实战,0
```

2026-12-24 复查通过。运行 `.venv/bin/python -m pytest -q` 共 127 项，Node 共 17 项，TypeScript、Vite、macOS 应用构建和包内 `--check-sidecar` 通过。浏览器用合成表走查上述项目、样例、重算、缺失值、零值、双语切换、历史筛选和刷新。未在原生窗口走查本轮研究流程，未评估真实用户独立完成率。

文档变更运行 `./dev/test.sh tests/test_agent_links.py`，核验本地链接、版本里程碑和路由覆盖。方法包、Workflow 或评审规则实现后，按[方法契约](../contracts/skill-workflow.md)验证拒绝非法包、固定版本恢复、工具撤权与模型不可用，再按[人工对照方案](../plan/release_1.0.1/evaluation.md)记录误放、误拦和调用次数。模拟返回与真实模型验收分别记账。

产品能力按[六阶段走查](../plan/release_1.0.1/roadmap.md)与[研究评测](../plan/release_1.0.1/evaluation.md)另验。文档测试通过不代表已经实现研究、网络访问或导出。

## M4 · 只读任务服务与多场景联调

2026-12-24 在 macOS 验证了 [M4 只读分支](../plan/release_1.0.0/m4-tasks.md)。本轮没有接入外部检索或打开个人文件。使用隔离数据库和合成数据。

| 从仓库根目录执行 | 本轮结果 |
| --- | --- |
| `.venv/bin/python -m pytest -q` | 161 项通过，包括 [34 项任务用例](../../tests/test_tasks.py) |
| `.venv/bin/ruff check apps src evals tests` | 通过 |
| `node --experimental-strip-types --test apps/web/tests/*.test.mjs` | 23 项通过 |
| `npm --prefix apps/web run build` | TypeScript 与 Vite 通过 |
| `npm --prefix apps/web run sidecar` 后按[开发指南](../../dev/README.md)跑 Rust 测试 | 4 项通过，含并发请求、包内进程结束后恢复暂停记录、旧版本冲突、指标差值与跨任务拒绝 |
| `node --experimental-strip-types dev/verify-research.mjs` | 六个目标各用一次示例和一次合成粘贴输入，共 12 条路径通过 |

构建 macOS 应用后，包内健康检查返回 ok。再执行 `node --experimental-strip-types dev/verify-research.mjs apps/web/src-tauri/target/release/bundle/macos/ALDER.app/Contents/MacOS/alder-sidecar`。本轮包内 12 条路径均通过。此脚本使用真实管道和前端结果校验，未调用 WebView。原生窗口走查待验证。

人工验收按 [M4 示例](../plan/release_1.0.0/m4-tasks.md)暂停、重启、继续。核对准确率差 3 个百分点、P95 延迟差 25 ms，另一版数据集的 91% 单列。再用竞品月付与年付、行业预测与实际、技术基准不同硬件交叉检查。退出重开时仅主动保存的独立示例可恢复。文件演示审批数不因研究变化。

## 后续阶段

M3 继续验证真实模型的多轮回答、只读工具选择、脱敏和文件上下文预算。M5 继续用隔离目录回归跨会话隔离、选择恢复、改案与审批竞争、过期审批、冲突和整树恢复。M6 按[引导走查](../plan/release_1.0.0/ui-and-eval.md)记录独立完成情况，另跑基线评测并核验安装与升级。后续门槛见[开发方案](../plan/release_1.0.0/roadmap.md)。

## M4 会话与文件任务

**2026-12-24 本机验证。** 用合成资料执行以下检查，未对个人目录启动任务。新入口和授权范围见[文件任务说明](../plan/release_1.0.0/m4-filing.md)。

| 检查 | 实测 |
| --- | --- |
| `.venv/bin/python -m pytest -q` | 184 项通过，含迁移、事件缺口、问题重发、改案竞争、审批防重放、撤权和日志保护 |
| `.venv/bin/ruff check apps src evals tests` | 通过 |
| `node --experimental-strip-types --test apps/web/tests/*.test.mjs` | 26 项通过，含逐项决定与状态映射 |
| `node --experimental-strip-types dev/verify-research.mjs` | 12 条只读研究路径通过 |
| `npm --prefix apps/web run tauri -- build --bundles app` | TypeScript、Vite、Sidecar 与 macOS 应用打包通过。应用包内主程序加 `--check-sidecar` 返回 ok |
| `cargo test --locked --offline --manifest-path apps/web/src-tauri/Cargo.toml` | 5 项通过。真实子进程保存合成任务，重启后回答问题、批准移动、拒绝重放，再重启并撤销 |

## M4 整体验收结果

**macOS 本机范围通过。** 原生窗口使用独立应用标识与临时合成目录。模型端使用需要 Bearer 鉴权的本机 HTTP 模拟服务和一次性测试值。未连接真实模型，未使用个人目录或现有配置。双语全页面可用性走查在 M5，安装与发布检查在 M6。

| 复跑步骤 | 本次结果 |
| --- | --- |
| 「选择文件夹 → 整理文档…」打开系统选择器，先取消，再选临时目录并明确授权 | 取消回到未选择状态。授权后按类型生成 v1，关闭应用前未执行 |
| 切到英文，打开选择器后按 Escape，检查键盘导航，再切回中文 | 焦点回到应用，未授权目录。Tab 和 Shift+Tab 可在练习与目录选择之间移动。两种语言都显示可选密码框，保存默认关闭 |
| 退出再启动，从会话打开同一任务，只批准一项 | v1 恢复，未自动勾选。确认后 `alpha.txt` 移到 `TXT/alpha.txt`，回执显示一次移动 |
| 再次重启，从已应用回执确认撤销，最后撤销授权 | 恢复原文件，临时子目录消失。移动前后回执和磁盘 SHA-256 一致，前缀 `d570ba068afe`。撤权后目录名、移动与撤销入口消失 |
| 在设置测试鉴权，显式选择保存后重启 | 无密钥探针被拒，成功后从钥匙串恢复服务商、地址、模型和掩码。仍处于演示模式，显式测试后才重连。模拟服务收到三次主动探针和一次问答 |
| 主动保存问答，断开，改模型名，再确认移除保存项并重启 | 改名不复用密钥。重启恢复默认空表单，已存问答可离线查看，无重发 |

复跑上表时请用独立的应用标识和空临时目录。不要替换日常使用的钥匙串记录。模型设置与聊天保存分开测试。测试完成后先撤销移动再撤权，并移除测试配置。

- Python 207 项、Node 27 项、Ruff、TypeScript 和 Vite 通过。命令沿用上一节。
- `npm --prefix apps/web run tauri -- build --debug --bundles app` 构建常规调试包。`apps/web/src-tauri/target/debug/bundle/macos/ALDER.app/Contents/MacOS/alder --check-sidecar` 返回 `ok`。对同目录 `alder-sidecar` 运行上面的研究验证脚本，12 条路径通过。
- `cargo test --locked --offline --manifest-path apps/web/src-tauri/Cargo.toml -- --include-ignored` 通过 8 项。需已解锁的 macOS 登录钥匙串。[钥匙串测试](../../apps/web/src-tauri/src/profiles.rs)用唯一测试标识写入、重读、替换和删除，普通测试默认跳过这项。
- 合并前按 [RZ-2](../boundaries/README.md) 复核桌面命令、凭据边界、数据库迁移与审批状态。

## M5 深度研究工作台首轮验证

**离线研究原型已接通，原生端到端验收仍在进行。** 这次没有访问个人目录，没有连接模型或外部数据源。M4 的文件入口走查只适用于历史版本。

1. `node --experimental-strip-types --test apps/web/tests/*.test.mjs` 通过 32 项。覆盖空工作台、双语研究推荐、表格分离、任务身份与版本校验、权限路由和已有文件审批逻辑。
2. `.venv/bin/python -m pytest -q` 通过 207 项。`npm --prefix apps/web run tauri -- build --bundles app` 完成 TypeScript、Vite 和常规 macOS 打包，包内 `--check-sidecar` 返回 `ok`。
3. `node --experimental-strip-types dev/verify-research.mjs apps/web/src-tauri/target/release/bundle/macos/ALDER.app/Contents/MacOS/alder-sidecar` 通过六个目标各自的示例与粘贴路径，另通过模型和同行两条暂停、重新读状态与继续路径。脚本验证实际私有管道及前端结果绑定，不覆盖窗口按钮。
4. 浏览器在 500×440、920×640、1280×800 抽查工作台、能力页、预览、报告、访问范围、设置返回和语言切换。模型示例相差 3 个百分点和 25 ms，91% 单列。粘贴两条合成作品，确认前禁止启动，得到中位数 30、70 和差值 40。切换英文仍能看到选中的第三行和作品 002。
5. 独立 macOS 验收包已启动，原生窗口在读取工作空间后失去连接。仍需在原生窗口复核同一研究的暂停、跨页续跑、键盘焦点和重启恢复。未做真实用户独立完成率测试。

## 1.1.0 · 个人记忆与偏好（M1–M3）本机验证

**2026-12-24 在 Apple Silicon macOS 本机验证。** 使用隔离临时目录与合成数据，覆盖契约边界、SQLite 迁移保留、作用域隔离、乐观锁、遗忘使旧待审计划失效、Sidecar 协议、Rust 打包子进程重启以及前端逻辑与构建。

- `.venv/bin/python -m pytest -q`：全量 241 项通过（含 [test_preferences.py](../../tests/test_preferences.py) 11 项、`alder.memory` 导入边界测试与 Sidecar 全命令路由校验）。
- `.venv/bin/ruff check apps src evals tests`：全部通过。
- `npm --prefix apps/web run test`：68 项通过（含 [preferences.test.mjs](../../apps/web/tests/preferences.test.mjs) 4 项工作站/项目回退、隔离、覆盖与版本锁测试）。
- `npm --prefix apps/web run build`：TypeScript 与 Vite 构建通过。
- `node --experimental-strip-types dev/verify-research.mjs`：14 条只读研究与暂停恢复路径通过。
- `npm --prefix apps/web run sidecar` + `cargo test --locked --manifest-path apps/web/src-tauri/Cargo.toml -- --test-threads=1`：10 项通过（含 [preferences.rs](../../apps/web/src-tauri/src/sidecar/preferences.rs) 打包子进程保存、编辑、版本冲突、重启恢复、全局开关与忘记测试）。
- `npm --prefix apps/web run tauri -- build --bundles app` + `ALDER.app/Contents/MacOS/alder --check-sidecar`：返回 `{"status":"ok","version":"1.1.0","database_backend":"sqlite"}`。

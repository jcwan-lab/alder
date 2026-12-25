# 在 macOS 运行 ALDER

已有本机构建时，双击 `ALDER.app`。桌面默认打开会话工作台。设置 → 运行环境可查看版本号、SQLite 和连接状态。侧栏底部使用 EN 或中文切换语言，首次使用默认英文。点击「能力 → 学术研究 · 模型对比 → 查看示例 → 开始研究」。确认准确率相差 3 个百分点，P95 延迟相差 25 ms，另一个数据集的 91% 单列。点「访问范围」核对计算方式。内置示例不需要模型或外网。M4 旧文件任务可从历史查看。

## 试用云端模型与会话切换

在「设置 → 模型」选择[已集成的服务商](../harness/architecture/model-providers.md)，填写密钥、核对默认模型并同意发送后再测试。密钥只填在应用里，可选存入钥匙串。旧版保存的连接可手动导入，打开管理页只查本机数据库。重连时服务商、地址和默认模型应与保存的配置一致。

1. 先用 Gemini，保持加速关闭。发送“样本编号是 17”，在输入框的下拉框中直接改选同一连接下的另一型号。追问“刚才的样本编号是多少？”，在回复下查看收到的模型标识与发送的历史轮数。
2. 新建会话，确认回到连接默认模型。目录过期后在模型下拉框中手动刷新。切换服务商需断开并重新授权，原连接上下文会清空。
3. 仅在同意额外费用后测试加速。检查回执显示实际生效、回落或未报告。不要用响应时间推断服务档。

如测试失败，先确认 API 密钥有权访问当前模型、配额充足且网络可达。连接测试不使用项目内容。真实模型验收请用合成对话。

## 试用本机多轮对话

1. 使用已启动的本机推理服务，选择已安装、支持普通文本聊天的模型。仅支持 HTTP 回环地址，可选用 Bearer 密钥。服务需提供 [OpenAI 兼容的聊天接口](https://docs.ollama.com/api/openai-compatibility)。请确认服务在本机推理，不转发消息。
2. 打开「设置 → 模型」，例如填写 `http://localhost:11434` 和本机实际的 Ollama 模型名。端口范围 1024–65535，可带 `/v1`。不要填写完整的 `/chat/completions` 路径。
3. 服务需要鉴权时在密码框填写密钥。需要下次复用时勾选保存到 macOS 钥匙串，测试成功后才会写入。选择「测试并启用模型」。Sidecar 只发固定问候。成功后新建会话，分别发送「我在学绘画」「我喜欢散步」「我在学什么，喜欢什么」。输入框应显示端点，回复标注模型。普通聊天不产生巡检任务。
4. 回到设置断开连接即恢复演示模式。重启后打开模型页核对配置，重新测试才会连接，不补送旧对话。更换服务商、地址或模型名后需另填密钥。要清除保存项，断开后选择「移除保存的配置」并确认。查看[当前协议和排障](../harness/plan/release_1.0.0/m3-chat.md)。

## 从源码启动

首次拉取和构建见[桌面应用构建说明](../README_zh.md#从源码构建-macos-桌面应用)。开发机准备 Xcode Command Line Tools、稳定版 Rust（含 Cargo）、Node.js 22.13+、uv 和 Python 3.12 或 3.13。先看 [Tauri macOS 前置条件](https://v2.tauri.app/start/prerequisites/)。在仓库根目录执行以下命令。

```sh
uv sync --locked --group desktop
npm --prefix apps/web ci
./dev/start.sh
```

启动脚本调用 Tauri CLI。它会先执行 [sidecar.sh](sidecar.sh)，按 `rustc -vV` 的宿主目标用 PyInstaller 打包当前 Python 入口，再起回环 Vite 开发服务器并打开原生窗口。首次编译需要下载依赖。只运行 Vite 时浏览器显示预览，无法调用本地能力。修改 Python 后重启开发命令。

## 单独运行 Python

在仓库根目录运行 `uv sync --locked`，uv 将 [src/alder](../src/alder/) 以可编辑方式安装为 `alder`。修改核心源码后无需重新安装。以下命令分别检查核心包和 Sidecar 入口。

```sh
uv run --locked python -I -c 'import alder; print(alder.__file__)'
printf '%s\n' '{"protocol":1,"id":1,"command":"health"}' | uv run --locked python -m apps.sidecar
```

第一条应指向当前工作区的 `src/alder/__init__.py`。第二条应返回请求 1 的健康结果并在管道关闭后退出。独立构建核心包用 `uv build --wheel --out-dir .build/wheels`。桌面应用另由 PyInstaller 打包，包含入口和样例数据。

## 构建和自检

```sh
npm --prefix apps/web run tauri -- build --bundles app
APP=apps/web/src-tauri/target/release/bundle/macos/ALDER.app
"$APP/Contents/MacOS/alder" --check-sidecar
```

预期输出 `{"status":"ok","version":"1.1.0","database_backend":"sqlite"}`。该命令通过应用内的 Rust 桥连接包内子进程，不开窗口。桌面构建内嵌静态资源，运行时不需要 Vite。仅支持在目标 Mac 原生构建，尚未做跨架构分发、开发者签名或公证。

## 回归测试

```sh
./dev/test.sh
uv run --locked ruff check apps src evals tests
node --experimental-strip-types --test apps/web/tests/*.test.mjs
npm --prefix apps/web run build
npm --prefix apps/web run sidecar
cargo test --locked --manifest-path apps/web/src-tauri/Cargo.toml -- --test-threads=1
```

Python 覆盖模型边界、M1 文件安全和管道协议。打包测试会启动多个独立进程，建议等编译完成后串行测试，以免冷启动超时。Rust 测试需要先生成本机 Sidecar，覆盖响应校验、健康检查、示例巡检、再次健康检查和关闭管道后的退出。修改前端后再按[验证指南](../harness/workflows/verification.md)检查整条链路。

## 用合成数据验证研究后端

在根目录执行 `node --experimental-strip-types dev/verify-research.mjs`。默认调用本地虚拟环境的 Python。可在命令后附加已构建的 Sidecar 路径，改为验证交付包。预期输出 12 条 verified，涵盖学术模型、公司竞品、行业报告、技术选型和两种同行分析目标。该脚本不使用真实应用数据目录。暂停和重启另见 [M4 验证步骤](../harness/workflows/verification.md)。

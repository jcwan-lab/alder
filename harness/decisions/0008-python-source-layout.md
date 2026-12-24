# 0008 · 应用入口、Python 核心与产品评测分开

**已采纳。** [应用入口](../../apps/)负责桌面环境与任务编排。[核心](../../src/alder/)安装为一个 Python 包 `alder`，沿用 [ADR-0007](0007-agent-execution-layers.md) 的执行分层。[产品评测](../../evals/)使用相同的核心能力。

## 为什么选择一个核心包

Sidecar、测试和后续评测都需要执行同一套策略与沙箱规则。原目录名直接进入导入路径，模块能否导入还取决于工作目录。把核心放进 Sidecar 会让评测依赖桌面入口。按模块分别发包则需要多套版本与依赖配置，当前没有独立交付需求。

## 依赖与构建

- 业务服务用 `from alder.agent_loop.engine import run_loop` 调用核心。核心不能导入应用或评测，也不使用 `src` 作为导入前缀。旧导入路径不再保留。
- 桌面样例服务直接使用 [合成票据](../../evals/demo_seed.py)。样例生成器不进工具注册表。评测命令由仓库根目录启动，完整评测计划在 M6 接入。
- [项目配置](../../pyproject.toml)使用 uv 的构建后端。开发时安装可编辑包，独立 wheel 只分发 `alder`。桌面构建由 [PyInstaller 脚本](../../dev/sidecar.sh)从仓库根目录和 `src` 收集 Sidecar 及其直接依赖。

## 迁移成本和验证

原有脚本需改用新导入名并执行一次 `uv sync --locked`。桌面 IPC、数据库格式和文件授权保持原样，无需迁移用户数据。按[开发指南](../../dev/README.md)验证独立导入、子进程与打包，按[依赖测试](../../tests/test_architecture_boundaries.py)检查读写隔离。

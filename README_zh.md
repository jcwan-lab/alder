# ALDER

[English](README.md) · 简体中文

**ALDER 1.1.0 是一款在 Mac 上运行的个人研究助手。** 你可以用示例或自己的表格比较模型、产品和行业数据，点开结论核对原始行，把报告放进工作站继续讨论，并按工作站或已授权目录显式记住偏好默认值（随时可编辑、暂停或忘记）。体验离线研究无需 API Key。

[从源码构建](#从源码构建-macos-桌面应用) · [开发进度与当前能力](#开发进度与当前能力) · [架构与源码入口](harness/architecture/README.md)

## 从源码构建 macOS 桌面应用

这是 `v1.1.0` 源码版。请在目标 Mac 上原生构建。本次在 Apple Silicon 上验证，未提供经过 Developer ID 签名和公证的安装包。

### 1. 准备工具

- 安装 Xcode Command Line Tools。可用 `xcode-select -p` 检查，缺少时执行 `xcode-select --install` 并等待安装完成。
- 准备稳定版 Rust 和 Cargo、Node.js 22.13 或更新版本及 npm、uv。仓库默认使用 Python 3.12，缺少时可用 `uv python install 3.12` 安装。
- 第一次构建需要联网下载依赖。Tauri CLI 和 PyInstaller 由项目依赖提供。

### 2. 拉取指定版本并构建

在仓库页面点击 **Code**，复制 HTTPS 克隆地址。用它替换下面的 `REPOSITORY_URL`，再到终端运行。已有源码时，确认位于目标版本的仓库根目录，从 `uv sync` 开始即可。

```sh
git clone --branch v1.1.0 --depth 1 "REPOSITORY_URL" alder
cd alder
uv sync --locked --group desktop
npm --prefix apps/web ci
npm --prefix apps/web run tauri -- build --bundles app
```

构建脚本会打包 Python 后台进程、编译 React 界面，再由 Tauri 生成 `ALDER.app`。单独执行 `npm --prefix apps/web run build` 只生成网页资源。

### 3. 自检并打开

在同一个终端、仓库根目录执行以下命令。

```sh
APP="apps/web/src-tauri/target/release/bundle/macos/ALDER.app"
"$APP/Contents/MacOS/alder" --check-sidecar
open "$APP"
```

自检成功时会打印以下内容。

```json
{"status":"ok","version":"1.1.0","database_backend":"sqlite"}
```

窗口默认是英文，可在侧栏底部切换中文。可以将整个 `ALDER.app` 复制到「应用程序」。运行打包版无需单独安装 Python 或启动开发服务器。要边改边看，在安装依赖后执行 `./dev/start.sh`。修改 Python 后需重新启动开发命令。更多步骤见[开发与排障](dev/README.md)。

**从预览版升级时请注意**，新版应用标识已变更，使用独立的数据目录和钥匙串条目。旧数据仍保留在原处，不会自动迁移。请到设置中重新配置模型。

## 开发进度与当前能力

### 第一次研究

选择「能力 → 学术研究 · 模型对比 → 查看示例 → 开始研究」。打开报告，核对准确率相差 3 个百分点、P95 延迟相差 25 ms，查看为什么另一个数据集的结果被单列。

- **模型、公司竞品、行业报告、技术选型**支持示例和六列表格。只有口径匹配的行才会计算差值。
- **同行研究、内容选题与实验**支持四列作品表，目前比较发布后第七天的点赞数。点图表可回查原始行。
- 六种研究都在本机计算。当前不会自动搜索论文、抓取网页、调用模型或将目录文件作为研究数据。[研究交互](harness/architecture/research-experience.md) · [任务服务](harness/plan/release_1.0.0/m4-tasks.md)

### 个人工作站、项目与会话

在「个人工作站 → 创建工作站」选择类型，分别回答「你做的是什么？」和「你的目标是什么？」。在 Agent 共创中可以多选回答偏好。这些内容都可以跳过。

确认后，从推荐卡片创建项目或自定义项目。进入项目后点击推荐问题，只会填入草稿。点「带入背景」可在发送前编辑项目资料。连接本机模型后可以在确认页选择让 Agent 推荐，离线时显示本地建议。

选择已有文件夹时，ALDER 只在根目录查找以下三份文件，缺少文件也能继续。

```text
MyWorkspace/
├── README.md
├── AGENTS.md
└── BACKGROUND.md
```

`README.md` 介绍项目，`AGENTS.md` 说明协作偏好，`BACKGROUND.md` 记录背景和目标。旧版子目录里的背景不会被自动读取或迁移。如需沿用，请自行将所需内容放入根目录的 `BACKGROUND.md`。可预览并取消勾选片段，再决定是否发给本机模型。

工作站和项目均提供 Markdown 编辑器与三份文档预览；连接模型后可以润色全文或选中文字引用润色。工作站编辑结果会持久化保存到 ALDER 本机数据库，**编辑器不会改写磁盘上的原文件。**

### 个人记忆与偏好（1.1.0）

在项目报告底部点击「下次也这样看」，或在已应用的文件任务回执中点击「记住此目录归档方式」，经显式预览确认后即可保存作用域默认值。在「设置 → 偏好记忆」（`/settings/preferences`）可查看每条规则的作用域、版本号与确认时间，跳回来源任务，在线编辑规则、全局或逐条暂停/恢复，或彻底忘记。

- 偏好仅保存允许覆盖的展示/归档默认值，绝不授予文件、工具或联网权限，也不会从历史任务自动推断。
- 同名工作站或同名目录严格按唯一 ID（或已授权目录的 `device:inode`）隔离；单次显式选择优先于默认偏好且不改写长期规则。
- 一旦偏好被编辑、暂停、关闭或忘记，依赖该版本偏好的待审文件计划会立即失效并禁止批准，必须显式重新规划后再审批。

### 哪些内容会保留

| 内容 | 关闭窗口后 |
| --- | --- |
| 已确认关联本地文件夹的工作站与已确认的个人偏好 | 本机 SQLite 持久保留，启动时不重新读取文件、不自动批准待审计划 |
| 临时工作站、项目、项目会话、编辑草稿和粘贴的表格 | 清空，项目与报告的关联也会消失 |
| 独立示例研究和独立模型对话 | 主动保存的记录可重新打开，历史消息不会自动重发 |
| 模型配置与密钥 | 测试成功后可选择保存到 macOS 钥匙串。重启后需重新测试连接 |

侧栏「项目」按项目分组，「最近」默认展开最近五条会话。右键会话可重命名，顶栏搜索可查找更早的会话和报告。

### 可选本机模型

在「设置 → 模型」填写可信的本机服务地址，例如 `http://localhost:11434`，以及已安装的模型名，点「测试并启用模型」。仅支持本机 HTTP 回环地址。只在本机服务要求时填写密钥。请确认该服务不会转发消息。普通对话无文件工具，断开连接即清除本轮模型上下文。[连接和排障](dev/README.md)

新建文件整理任务的入口已暂停，可从「搜索记录 → 文件任务」查看已有任务及可用的撤销操作。[审批与恢复规则](harness/plan/release_1.0.0/m4-filing.md)

## 后续计划

以下为规划。当前版本的范围和待验收项见 [1.0.0 计划](harness/plan/release_1.0.0/README.md)。

| 计划版本 | 目标 |
| --- | --- |
| [研究 MVP · 内部阶段 1.0.1](harness/plan/release_1.0.1/README.md) | 对比获准的本地资料和公开来源，追溯证据并回看报告 |
| [1.1.0 · 个人记忆](harness/plan/release_1.1.0/README.md) | 记住指定目录的归档偏好，随时查看、修改或删除 |
| [1.2.0 · Skills 与 MCP](harness/plan/release_1.2.0/README.md) | 发现、选用或跳过查重和报销核对方法，按需连接已授权的只读工具 |
| [1.3.0 · macOS 系统集成](harness/plan/release_1.3.0/README.md) | 从 macOS 菜单栏或快捷键唤起助手，在通知中打开待审计划 |
| [1.4.0 · 主动建议](harness/plan/release_1.4.0/README.md) | 选择监听目录或提醒时间，合并重复提示，随时暂停 |
| [1.5.0 · 工作上下文](harness/plan/release_1.5.0/README.md) | 查找上次的资料，核对来源，选择要继续的任务或保存常用步骤 |

## 参与开发

[桌面应用](apps/web/)和 [Python Sidecar](apps/sidecar/) 在 `apps/` 下。运行 `uv sync --locked` 后即可用 `alder` 导入 [Python 核心](src/alder/)。[合成样例与沙箱评测](evals/) 独立于核心包。

[分版本开发与学习路线](harness/plan/README.md)按阶段配对开发任务和动手实验。[第一项练习](harness/plan/release_1.0.0/learning.md)用临时目录验证路径边界，无需模型账号。

从[本地开发](dev/README.md)启动开发环境。查看[版本计划](harness/plan/README.md)了解交付顺序，查看[架构与源码入口](harness/architecture/README.md)了解职责和权限边界。开发约定见 [AGENTS.md](AGENTS.md)。

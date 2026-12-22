# 本地开发脚本

从仓库根目录运行。首次初始化依赖前，先准备 Python 3.12（`uv`）与 Node.js 22+。

| 脚本 | 作用 |
| --- | --- |
| `./dev/test.sh` | 运行当前已启用的 Python 测试（文档路由、架构边界、枚举同步及后续单测） |
| `./dev/start.sh` | 启动本地 FastAPI 热重载（`127.0.0.1:8765`）与 Vite 前端（`127.0.0.1:5173`） |

## 首次安装依赖

```sh
uv sync
npm --prefix apps/web install
```

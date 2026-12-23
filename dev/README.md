# 在 macOS 运行 ALDER

已有本机构建时，双击 `ALDER.app`。桌面窗口应显示 `Connected`、版本号和 SQLite。侧栏底部使用 EN 或中文切换语言，首次使用默认英文。此阶段只提供诊断，尚未接通文件整理。无需配置模型或手动启动 Python。

## 从源码启动

开发机准备 Xcode Command Line Tools、稳定版 Rust（含 Cargo）、Node.js 22+、uv 和 Python 3.12 或 3.13。先看 [Tauri macOS 前置条件](https://v2.tauri.app/start/prerequisites/)。在仓库根目录执行以下命令。

```sh
uv sync --locked --group desktop
npm --prefix apps/web ci
./dev/start.sh
```

启动脚本调用 Tauri CLI。它会先执行 [sidecar.sh](sidecar.sh)，按 `rustc -vV` 的宿主目标用 PyInstaller 打包当前 Python 入口，再起回环 Vite 开发服务器并打开原生窗口。首次编译需要下载依赖。只运行 Vite 时浏览器显示预览，无法调用本地能力。修改 Python 后重启开发命令。

## 构建和自检

```sh
npm --prefix apps/web run tauri -- build --bundles app
APP=apps/web/src-tauri/target/release/bundle/macos/ALDER.app
"$APP/Contents/MacOS/alder" --check-sidecar
```

预期输出 `{"status":"ok","version":"1.0.0","database_backend":"sqlite"}`。该命令通过应用内的 Rust 桥连接包内子进程，不开窗口。桌面构建内嵌静态资源，运行时不需要 Vite。仅支持在目标 Mac 原生构建，尚未做跨架构分发、开发者签名或公证。

## 回归测试

```sh
./dev/test.sh
uv run --locked ruff check apps packages tests
npm --prefix apps/web run build
npm --prefix apps/web run sidecar
cargo test --locked --manifest-path apps/web/src-tauri/Cargo.toml
```

Python 覆盖模型边界、M1 文件安全和管道协议。Rust 测试需要先生成本机 Sidecar，覆盖响应校验、连续两次通信和关闭管道后的退出。修改前端后再按[验证指南](../harness/workflows/verification.md)检查整条链路。

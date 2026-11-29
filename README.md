<p align="center">
  <img src="src/ui/assets/brand-mark.png" width="96" alt="GitControl Logo">
</p>

# GitControl

**一个面向 macOS 的桌面 Git 工作台。** 在一个窗口里检查工作区改动、追踪本地与远端分支、审阅提交差异，并在确认后推送代码。

<p align="center">
  <img src="docs/images/workspace.png" alt="GitControl 工作台：项目、文件改动、分支位置与提交图" width="880">
</p>

<p align="center">
  <a href="https://github.com/shenziggy0/GitControl/releases/latest">下载最新版</a>
  ·
  <a href="https://github.com/shenziggy0/GitControl/issues">反馈问题</a>
  ·
  <a href="https://github.com/shenziggy0/GitControl/actions">构建记录</a>
</p>

## 核心功能

| 功能 | 说明 |
| --- | --- |
| 仓库总览 | 打开单个仓库或父目录，查看项目、分支和工作区状态 |
| 改动审阅 | 区分已暂存、未暂存和未跟踪文件，查看逐行差异与原始 Git Patch |
| 分支追踪 | 对照本地分支与远端分支的提交位置，查看领先、落后和待推送提交 |
| 安全推送 | 推送前核对分支、实际目标和提交列表，再确认执行 |
| 工作树快照 | 记录当前工作树，预览文件恢复结果，并支持撤回恢复 |
| 内置终端 | 在当前项目目录中运行 Git 或其他命令 |
| Agent 问答 | 调用本机已安装的 Agent CLI，解释代码改动或生成提交说明草稿 |

## 下载安装

需要 **macOS 13 或更高版本**，以及本机已安装 Git。可在终端运行 `git --version` 检查。

1. 打开 [GitHub Releases](https://github.com/shenziggy0/GitControl/releases/latest)。
2. 根据 Mac 芯片下载对应安装包：
   - Apple Silicon（M 系列）：文件名包含 `aarch64.dmg`
   - Intel：文件名包含 `x64.dmg`
3. 打开 DMG，将 GitControl 拖入「应用程序」，然后从「应用程序」启动。

当前安装包使用临时签名，未经 Apple 公证。如果 macOS 阻止打开，请先确认安装包来自本仓库，再按[安装说明](docs/install/macOS安装说明.txt)操作。

## 快速开始

1. 点击左侧「资源管理器」中的 **＋**，选择一个本地 Git 仓库。也可以选择包含多个项目的父目录，GitControl 会查找两层以内的子仓库。
2. 在「工作台 → 工作区更改」检查已暂存、未暂存和未跟踪文件。
3. 点击文件查看差异；勾选需要提交的改动，填写提交说明后执行本地提交。
4. 点击「待推送」数字，核对推送目标和提交列表，再确认推送。

常用操作：

- **定位分支或提交**：按 `⌘P`，输入分支名、提交说明或短提交号。
- **查看提交内容**：在分支位置选择提交，再从提交图打开文件差异。
- **检查多个项目**：在父目录工作台查看各仓库的改动文件数和待推送数。
- **恢复工作树**：打开「工作树快照」，选择快照和文件，先预览再恢复。

> GitControl 主要负责本地仓库状态检查、改动审阅和提交/推送。拉取、合并以及首次发布分支等操作仍可在内置终端中使用 Git 完成。

## 使用本机 Agent CLI

打开 GitControl 后，应用会自动查找本机已安装的 Agent CLI。Agent 问答沿用对应 CLI 的本机登录状态；Agent CLI 是可选依赖，不影响基础 Git 工作台功能。

当前兼容的工具包括 Claude Code、Codex、Antigravity、Pi、CodeBuddy、Cursor、Gemini CLI、Grok Build、OpenCode、OpenClaw、MiniMax Code、Kimi Code、Oh My Pi 和 GitHub Copilot CLI 的兼容版本。Hermes Agent、DeepSeek Harness，以及缺少问答所需命令的旧版本，可在内置终端中运行。

切换 Agent 后，下一次提问会开启新会话；之前的回答仍保留在当前窗口。各 CLI 的登录、模型和权限由对应工具管理。

## 从源码运行

准备 Node.js 22.12+、npm、Rust 和 macOS Command Line Tools。在仓库根目录执行：

```bash
npm ci
npm run tauri -- dev
```

运行 Rust 测试：

```bash
cargo test --locked --manifest-path src-tauri/Cargo.toml
```

## 维护者：打包与发布

发布流程由 Git 标签确定版本号：

1. 将发布提交推送到 GitHub，并创建三段数字版本标签，例如 `0.1.7`。
2. 手动运行 [package 工作流](https://github.com/shenziggy0/GitControl/actions/workflows/package.yml)，选择对应标签。
3. 从 Actions Artifacts 下载 Apple Silicon 与 Intel 的构建产物。
4. 在 [Releases](https://github.com/shenziggy0/GitControl/releases) 创建发布，上传两个 DMG 并填写更新说明。

也可以在对应芯片的 Mac 上本地打包：

```bash
npm run tauri -- build --bundles app -- --locked
python3 scripts/package_macos.py \
  --app src-tauri/target/release/bundle/macos/GitControl.app \
  --output-dir release
```


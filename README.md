# GitControl

GitControl 是一个 macOS 桌面 Git 工作台。打开仓库可以沿提交时间线查历史，切到工作区查看和提交手上的改动。打开父目录可以集中查看多个仓库的状态。

![GitControl 提交时间线与所选提交的文件详情](docs/images/workspace.png)

首次打开仓库时，时间线选中当前分支的最新提交。点其他记录可以查看作者、父提交和变更文件，再点一个文件查看逐行差异。用键盘时，按 Tab 进入提交记录，上下方向键切换记录，回车进入详情。记录带有引用时，按右方向键可查看分支和标签。点击「提交活动」可以收起图表，应用会记住这个选择。

## 安装

需要 **macOS 13 或更高版本**和本机 Git。可以在终端运行 `git --version` 检查。Agent CLI 是可选依赖，可在使用问答时安装和登录。

1. 在苹果菜单  → **关于本机** 查看芯片。Apple M 系列选择文件名以 `_aarch64.dmg` 结尾的安装包，Intel 选择 `_x64.dmg`。
2. 发布版本后，从 **Assets** 下载对应的 DMG。若页面尚无版本，可以按下方「从源码运行」启动。[GitHub Releases](https://github.com/shenziggy0/GitControl/releases)
3. 打开 DMG，将 **GitControl** 拖到 **Applications**，推出镜像后，从「应用程序」启动。

当前安装包采用本地临时签名，未经过 Apple 公证。如果 macOS 提示无法验证开发者，确认安装包来自本仓库后，可在「系统设置 → 隐私与安全性」中选择「仍要打开」。[完整安装说明](docs/install/macOS安装说明.txt)

## 打开第一个仓库

在「仓库总览」点击「打开文件夹」，选择本地 Git 仓库即可进入「提交时间线」。如果多个项目放在同一个普通文件夹里，也可以选择这个父目录，进入「多仓巡检」。GitControl 会扫描父目录下两层子目录。

下次回到总览，可从「我的项目」继续工作。遇到同名仓库，在 ⌘P 中输入父目录名或路径即可区分。点击「审阅工作区改动」等工作流会进入对应页面。尚未选择合适的仓库或父目录时，应用会打开文件夹选择器。需要操作说明时，从「仓库菜单」打开「工作流指南」。

在「管理仓库」中移除项目会保留磁盘上的文件。普通移除可在当前窗口撤销。如果确认丢弃草稿或关闭终端，之后恢复列表项时需要重新填写说明或打开终端。

| 想做什么 | 在哪里操作 |
| --- | --- |
| 看哪些改动已经暂存 | 在宽窗侧栏或窄窗底部点「工作区改动」，按已暂存、未暂存、未跟踪和冲突查看文件。点文件名即可阅读差异。 |
| 确认本地和远端是否同步 | 打开仓库的待推送预览，核对分支、目标和待推送提交。父目录摘要会标出远端核对时间、本地跟踪记录或待核对状态。 |
| 找到某次提交 | 按 **⌘P** 输入分支名、提交说明或短提交号。搜索分支和提交默认限于当前仓库。切换「所有项目」可查已添加的仓库及已发现的子仓库。 |
| 看父目录下还有什么没处理 | 在「多仓巡检」按「有改动」或「待推送」筛选。点仓库名打开时间线，点改动数进入变更审阅，点待推送数或「待核对」打开推送预览。 |
| 查看并推送本地提交 | 点顶栏的推送状态，或在窄窗从「仓库菜单」选择「推送预览」。已核对时会显示「待推送」数量。核对分支、实际推送目标和提交列表后再确认推送。拉取、合并和首次发布分支可在终端完成。 |
| 记住改动前的工作树 | 打开「工作树快照」并点「记住现在」。选快照和文件可以预览恢复结果，恢复后也能从对应版本撤回。 |
| 在项目目录里运行命令 | 点侧栏的「项目终端」，窄窗可从「仓库菜单」打开终端。在父目录的巡检页也可以打开「目录终端」。切换项目后再回来，可以接着使用原来的 shell。 |

### 查看差异并提交

点「工作区改动」进入变更审阅。点文件名阅读差异，勾选要提交的改动。展开「已选 N 个文件」可核对完整清单，也可以直接移出被筛选隐藏的改动。填写中文说明，确认按钮旁的目标分支，再点击提交或在说明框中按 ⌘Enter。同一个文件同时有已暂存和未暂存的改动时，会分成两组。只勾选已暂存组可以保留其余修改。

遇到冲突时，从工作区提示打开项目终端，解决冲突并完成当前 Git 操作。界面会随仓库状态更新。

点击差异行号可查该行来自哪次提交。用键盘时，按 Tab 进入差异区，上下方向键逐行移动，左右方向键选择旧版或新版，回车查询来源，再按 Tab 离开。需要原始 Git 补丁时，点「原始补丁」。遇到 Git 的合并补丁时，审阅台会标明「原始合并补丁」。

可以让 Agent 为所选改动生成说明草稿，或解释某一行以及所在提交。也可以在 Agent 问答里输入「提交选中的改动，提交说明：更新安装文档」或「提交已暂存的改动」，由 GitControl 执行本地提交。

### 使用 Agent 问答

GitControl 打开时会自动查找本机已安装的 Agent CLI。在「Agent 问答」顶部选择工具，应用会记住上次选择。各 CLI 沿用本机登录。

检测名单参照 CC Switch 4.0.43 的 CLI，并额外支持 Cursor Agent。问答支持 Claude Code、Codex、Antigravity、Pi、CodeBuddy、Cursor、Gemini CLI、Grok Build、OpenCode、OpenClaw、MiniMax Code、Kimi Code、Oh My Pi 和 GitHub Copilot CLI 的兼容版本。Hermes Agent、DeepSeek Harness 和缺少问答所需命令的旧版本可在 GitControl 的终端中运行。

Antigravity 需要重新登录时，可以在问答中点「登录 Antigravity」。在浏览器的 Google 页面复制授权码，回到 GitControl 的登录窗口，点击下方区域，按 **⌘V** 粘贴，再按回车。登录成功后，GitControl 会把原问题放回输入框。

切换后，下一次提问会开启新会话。之前的回答仍可在当前窗口查看。Antigravity 在临时目录接收 GitControl 提供的项目资料。

## 从源码运行

准备 Node.js 22.12+、npm、Rust 和 macOS Command Line Tools。在仓库根目录运行：

```sh
npm ci
npm run tauri -- dev
```

运行仓库测试：

```sh
node --test tests/*.test.js
cargo test --locked --manifest-path src-tauri/Cargo.toml
```

## 维护者手动打包与发布

1. **准备标签。** 将发布提交推送到 GitHub，再为该提交创建并推送三段数字版本的标签，例如 `0.1.1` 或 `v0.1.1`。
2. **按标签打包。** 手动运行 `gh workflow run package.yml --ref 0.1.1`，将 `0.1.1` 换成实际标签。Apple Silicon 和 Intel 会分别构建。标签的数字版本会写入应用并用于命名 DMG。按分支运行时使用 `src-tauri/tauri.conf.json` 中的版本。[打开打包工作流](https://github.com/shenziggy0/GitControl/actions/workflows/package.yml)
3. **取出安装包。** 在本次运行的 **Artifacts** 下载两个 ZIP，分别解压，得到 `GitControl_<版本>_aarch64.dmg` 和 `GitControl_<版本>_x64.dmg`。
4. **手动发布。** 选择用于打包的标签，填写更新说明，上传两个 DMG，确认后点 **Publish release**。[新建 Release](https://github.com/shenziggy0/GitControl/releases/new)

如需在自己的 Mac 上打包当前芯片的版本，可在安装依赖后运行：

```sh
npm run tauri -- build --bundles app -- --locked
python3 scripts/package_macos.py \
  --app src-tauri/target/release/bundle/macos/GitControl.app \
  --output-dir release
```

## 使用许可

GitControl 允许个人使用和公司内部使用。未经版权所有者书面许可，禁止出售 GitControl 或其修改版。详见 [LICENSE](LICENSE)。

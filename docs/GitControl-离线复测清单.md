# GitControl 离线复测清单

本轮只验证本地功能。GUI 需要等到独占测试时段再开。请使用独立测试账户或隔离的 macOS 测试环境，并把 `GITCONTROL_DATA_DIR` 指向空的临时目录。该变量只隔离应用文件，WebView 的偏好和本机 CLI 账户仍可能共享。测试环境保持断网，不登录 CLI，不点击「发送给 Agent」。

## 准备测试仓库

下面的命令只在新建的临时目录中创建本地仓库、分支和提交，不启动应用。保留输出的目录路径，用于后面的目录选择。

```zsh
(
  set -eu
  export GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null GIT_ALLOW_PROTOCOL=file
  root="$(mktemp -d /private/tmp/gitcontrol-review.XXXXXXXX)"
  cd "$root"
  mkdir -p samples/tools/team samples/data samples/study
  git init -q -b main samples/tools/team/demo
  cd samples/tools/team/demo
  git config user.name '甲'
  git config user.email 'first@example.invalid'
  printf '第一行\n' > example.md
  git add example.md
  git commit -qm '添加示例文档'
  printf '第二行\n' >> example.md
  git commit -qam '补充示例' --author='乙 <second@example.invalid>'
  for n in {1..16}; do git branch "topic-$n"; done
  git worktree add -q --detach "$root/samples/linked" HEAD
  printf '待审阅\n' >> example.md
  for n in {1..13}; do printf '第 %s 个样例\n' "$n" > "note-$n.md"; done
  git init -q -b main "$root/samples/empty"
  git init -q -b main "$root/samples/data/ignored"
  printf '{}\n' > "$root/samples/study/package.json"
  printf '临时验收目录 %s\n' "$root"
)
```

## 功能复测

| 入口 | 操作 | 预期 |
|---|---|---|
| 总览 → 发现本机项目 | 选临时目录下的 `samples`，先取消，再重新选择 | 取消不登记。预览含 demo、linked、empty，study 只读展示，data 下仓库不出现 |
| 批量登记 | 勾选三个仓库，分组填「离线验收」，确认后再发现 | 只添加一次，再发现已登记项不能重复勾选。原有分组和收藏不变 |
| 总览 → 读取失败 | 在临时目录内把 empty 改名，刷新总览，再切到「有改动」 | 读取失败数量为 1，切换筛选仍能看到警告。还原目录名并刷新后警告消失 |
| 文件监听 | 移走临时 empty 后重新选择该失效项目，随后还原 | 失败时显示监听异常，手动重试或等待 15 秒可恢复。修改其他项目不应切换当前选择 |
| 多仓巡检 | 把 samples 作为普通父目录打开，切走再返回 | 只扫描两层，深层 demo 不在巡检内。已有摘要保留到新批次完成，显示刷新时间 |
| 快速搜索 | 输入 `topic-`，切到所有项目，展开，按仓库筛选 | 首屏 12 项，可继续展开。demo 与 linked 分别可查到 16 条对应分支，键盘选中结果与打开的仓库一致 |
| 开发报告 | 选「离线验收」，按全部作者统计，再勾选关联工作树去重，再选作者乙 | 提交数依次为 4、2、1。工作区文件数不随作者筛选改变，复制和导出内容与界面一致 |
| 工作区改动 → 生成说明 | 勾选 13 组，打开预览，取消 | 提示只读取前 12 组，标明遗漏的文件。取消保留原草稿和勾选 |
| AI 审查 | 在临时 demo 新建仅含普通文字的 `.env.example`，勾选该文件 | 在本机阻止发送，能定位文件。不要放入任何真实凭据 |
| 问答及总结 | 用普通问题打开预览，检查资料后取消。再查看报告 AI 总结预览 | 取消保留问题。报告显示覆盖项目和遗漏情况。没有可用 CLI 时不能发送 |

## 界面验收

- 宽窗及窄窗分别检查筛选数字、异常提示、发现项目弹窗、分组输入框和报告控件，确保长路径可读且不遮挡按钮。
- 检查浅色、深色和减少动态效果模式。快速切换项目时，旧请求不得把新项目的状态改回去。
- 用键盘检查搜索展开、弹窗取消、焦点返回，以及筛选为空时的提示。
- 真实 AI 回复、扣费、远端推送和发布不在离线验收范围内。功能复测和用户界面验收通过后再安排发版。

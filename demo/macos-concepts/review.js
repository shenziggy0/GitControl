(() => {
  // Selected unified-diff hunks from git show a8836a6, captured at design time.
  const files = [
  {
    "path": "src/ui/graph.js",
    "added": 34,
    "removed": 10,
    "chunks": [
      "@@ -105,15 +105,17 @@ export function mountGraph(state, Alpine, pageSize) {\n       if (merge) nodes.push(graphElement('circle',{cx:x(lane),cy:at,r:1.6,class:'merge-core'}));\n       const item=document.createElement('div');\n       item.className='graph-row-item';\n-      const button=document.createElement('button');\n-      button.type='button';\n-      button.className='graph-row';\n-      button.dataset.sha=commit.sha;\n-      button.style.height=h+'px';\n+      // Native buttons can prevent a text selection inside the row in WebKit.\n+      const entry=document.createElement('div');\n+      entry.className='graph-row';\n+      entry.tabIndex=0;\n+      entry.setAttribute('role','button');\n+      entry.dataset.sha=commit.sha;\n+      entry.style.height=h+'px';\n       const gutter=Math.max(lane,...edges.map(e=>Math.max(e.from,e.to)));\n       item.style.setProperty('--graph-gutter',(x(gutter)+21)+'px');\n-      button.title=commit.subject+' · '+commit.author+' · '+commit.sha;\n-      button.setAttribute('aria-pressed','false');\n+      entry.title=commit.subject+' · '+commit.author+' · '+commit.sha;\n+      entry.setAttribute('aria-pressed','false');\n       const heading=document.createElement('span');heading.className='row-heading';\n       const subject=document.createElement('span');subject.className='subject';subject.textContent=commit.subject;\n       heading.append(subject);",
      "@@ -124,9 +126,31 @@ export function mountGraph(state, Alpine, pageSize) {\n       const author=document.createElement('span');\n       author.className='author';author.textContent=commit.author;\n       meta.append(hash,author);\n-      button.append(heading,meta);\n-      button.onclick=()=>state.inspect(commit,state.paneOrigin('history',commit.sha));\n-      item.append(button);\n+      entry.append(heading,meta);\n+      const inspect = () => state.inspect(commit,state.paneOrigin('history',commit.sha));\n+      let pointerStart;\n+      entry.addEventListener('pointerdown', event => {\n+        if (event.button === 0) pointerStart = {x:event.clientX, y:event.clientY};\n+      });\n+      entry.addEventListener('click', event => {\n+        const moved = pointerStart && (event.clientX !== pointerStart.x || event.clientY !== pointerStart.y);\n+        const selection = window.getSelection();\n+        if (event.detail && (moved || event.shiftKey || event.detail > 1) &&\n+            selection?.rangeCount && !selection.isCollapsed && selection.getRangeAt(0).intersectsNode(entry)) return;\n+        inspect();\n+      });\n+      entry.addEventListener('keydown', event => {\n+        if (event.key === ' ') event.preventDefault();\n+        if (event.key !== 'Enter') return;\n+        event.preventDefault();\n+        if (!event.repeat) inspect();\n+      });\n+      entry.addEventListener('keyup', event => {\n+        if (event.key !== ' ') return;\n+        event.preventDefault();\n+        inspect();\n+      });\n+      item.append(entry);\n       const refs=refsBySha.get(commit.sha);\n       if (refs) {\n         const referenceButton=document.createElement('button');"
    ]
  },
  {
    "path": "src/ui/main.js",
    "added": 108,
    "removed": 10,
    "chunks": [
      "@@ -26,6 +26,9 @@ let viewEntrance = null;\n const systemDark = matchMedia('(prefers-color-scheme: dark)');\n const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');\n const compactLayout = matchMedia('(max-width: 960px)');\n+const desktopPanes = ['sidebar', 'editor', 'history'];\n+const minimumColumnWidths = [180, 260, 210];\n+const columnKeyboardStep = 24;\n const appearanceKey = 'gitcontrol.appearance';\n const groups = [\n   {id:'staged', label:'已暂存'}, {id:'unstaged', label:'未暂存'},",
      "@@ -81,7 +85,22 @@ Alpine.data('workspace',()=>Object.defineProperties({\n   get project(){return this.projects.find(p=>p.id===this.projectId)},\n   get selectedAgentOption(){return this.agentOptions.find(option=>option.kind===this.selectedAgent);},\n   get s(){return this.sessions[this.projectId]||this.empty},\n-  get visiblePane(){return compactLayout.matches ? this.pane : 'editor';},\n+  get visiblePane() {\n+    if (compactLayout.matches) return this.pane;\n+    if (this.isPaneShown('editor')) return 'editor';\n+    return this.isPaneShown(this.pane) ? this.pane : desktopPanes[this.visibleColumns[0]];\n+  },\n+  get visibleColumns() {\n+    return desktopPanes.flatMap((pane, index) => this.isPaneShown(pane) ? [index] : []);\n+  },\n+  get visibleColumnTotal() {\n+    return this.visibleColumns.reduce((total, index) => total + this.columnFractions[index], 0);\n+  },\n+  get columnTracks() {\n+    const total = this.visibleColumnTotal;\n+    const tracks = this.visibleColumns.map(index => `minmax(0, ${this.columnFractions[index] / total}fr)`);\n+    return { '--pane-tracks': tracks.join(' var(--divider-width) ') };\n+  },\n   get active(){return this.s.repo?.kind==='git'&&!this.s.error},\n   get discoveryText(){\n     const scan=this.s.discovery;"
    ]
  },
  {
    "path": "src/ui/style.css",
    "added": 29,
    "removed": 13,
    "chunks": [
      "@@ -71,15 +74,25 @@ kbd, .escape { color: var(--secondary); font: 11px/1.5 var(--mono); border: 1px\n .layout-actions button { display: inline-flex; justify-content: center; gap: 6px; width: auto; padding: 0 8px; height: 32px; font-weight: 550; font-size: 12px; }\n .layout-actions button[aria-pressed=true] { background: var(--accent-soft); color: var(--link); }\n .shell {\n-  --side-width: clamp(196px, 16.6vw, 250px);\n-  --history-width: clamp(270px, 26vw, 420px);\n-  display: grid; grid-template-columns: var(--side-width) minmax(0, 1fr) var(--history-width);\n+  --divider-width: 8px;\n+  display: grid;\n+  grid-template-columns: var(--pane-tracks);\n   min-height: 0;\n }\n-.shell.noside { grid-template-columns: minmax(0, 1fr) var(--history-width); }\n-.shell.noside .sidebar { display: none; }\n+.shell > .desktop-hidden { display: none; }\n+.pane-divider {\n+  position: relative; cursor: col-resize; touch-action: none;\n+  -webkit-user-select: none; user-select: none;\n+}\n+.pane-divider::before {\n+  content: \"\"; position: absolute; inset: 0 calc((100% - 1px) / 2);\n+  background: var(--line-strong); pointer-events: none;\n+}\n+.pane-divider:is(:hover, :focus-visible, [data-dragging]) { background: var(--accent-soft); }\n+.pane-divider:is(:hover, :focus-visible, [data-dragging])::before { background: var(--focus); }\n+.pane-divider:focus-visible { outline: 2px solid var(--focus); outline-offset: -2px; }\n .sidebar, .editor, .history { position: relative; display: flex; flex-direction: column; min-width: 0; min-height: 0; }\n-.sidebar { overflow: hidden; background: var(--subtle); border-right: 1px solid var(--line-strong); }\n+.sidebar { overflow: hidden; background: var(--subtle); }\n .sidehead { display: flex; align-items: center; justify-content: space-between; min-height: 56px; padding: 0 14px 0 18px; }\n .sidehead h2 { font-size: 14px; font-weight: 600; }\n .add-project { color: var(--secondary); background: var(--surface); border: 1px solid var(--line-strong); }"
    ]
  },
  {
    "path": "src/ui/workspace.html",
    "added": 25,
    "removed": 5,
    "chunks": [
      "@@ -1,7 +1,17 @@\n <header class=\"titlebar glass\" data-tauri-drag-region=\"deep\">\n   <div class=\"identity\">\n     <span class=\"app-name\"><span class=\"brand-mark\" aria-hidden=\"true\"></span>GitControl</span>\n-    <button class=\"sidebar-toggle icon-button\" title=\"切换项目侧栏\" aria-label=\"切换项目侧栏\" @click=\"sidebar=!sidebar\" :aria-expanded=\"sidebar\" aria-controls=\"project-sidebar\"><i data-lucide=\"panel-left\"></i></button>\n+    <div class=\"pane-toggles\" role=\"group\" aria-label=\"工作空间布局\">\n+      <button class=\"icon-button\" aria-controls=\"project-sidebar\" :aria-expanded=\"isPaneShown('sidebar')\"\n+        :aria-disabled=\"visibleColumns.length===1 && isPaneShown('sidebar')\"\n+        :title=\"(isPaneShown('sidebar')?'收起':'展开')+'资源管理器'\" @click=\"toggleDesktopPane('sidebar')\"><i data-lucide=\"panel-left\"></i></button>\n+      <button class=\"icon-button\" aria-controls=\"workspace-editor\" :aria-expanded=\"isPaneShown('editor')\"\n+        :aria-disabled=\"visibleColumns.length===1 && isPaneShown('editor')\"\n+        :title=\"(isPaneShown('editor')?'收起':'展开')+'工作台'\" @click=\"toggleDesktopPane('editor')\"><i data-lucide=\"layout-dashboard\"></i></button>\n+      <button class=\"icon-button\" aria-controls=\"workspace-history\" :aria-expanded=\"isPaneShown('history')\"\n+        :aria-disabled=\"visibleColumns.length===1 && isPaneShown('history')\"\n+        :title=\"(isPaneShown('history')?'收起':'展开')+'右栏'\" @click=\"toggleDesktopPane('history')\"><i data-lucide=\"panel-right\"></i></button>\n+    </div>\n   </div>\n   <div class=\"window-location\" :title=\"project?.path\"><i data-lucide=\"layers\"></i>工作空间<span x-show=\"project\">/</span><b x-text=\"project?.name\"></b></div>\n   <button class=\"commandbox\" @click=\"openSearch($el)\" x-ref=\"launch\" title=\"搜索项目、分支或提交（⌘P）\" aria-label=\"搜索项目、分支或提交\"><i data-lucide=\"search\"></i><span>搜索项目、分支或提交</span><kbd>⌘ P</kbd></button>",
      "@@ -10,8 +20,10 @@\n     <button id=\"term\" title=\"切换终端\" aria-label=\"切换终端\" :disabled=\"!project\" :aria-pressed=\"s.term\" @click=\"toggleTerminal()\"><i data-lucide=\"square-terminal\"></i><span>终端</span></button>\n   </div>\n </header>\n-<div class=\"shell\" :class=\"{'noside':!sidebar}\" :data-pane=\"pane\">\n-  <aside class=\"sidebar\" id=\"project-sidebar\" x-ref=\"projectSidebar\" aria-label=\"资源管理器\">\n+<div class=\"shell\" :data-pane=\"pane\" :style=\"columnTracks\"\n+  @pointermove=\"moveColumnDrag($event)\" @pointerup=\"stopColumnDrag($event)\"\n+  @pointercancel=\"stopColumnDrag($event)\" @lostpointercapture=\"stopColumnDrag($event)\">\n+  <aside class=\"sidebar\" id=\"project-sidebar\" x-ref=\"projectSidebar\" aria-label=\"资源管理器\" :class=\"{'desktop-hidden':!isPaneShown('sidebar')}\">\n     <header class=\"sidehead\"><h2>资源管理器</h2><button class=\"icon-button add-project\" x-ref=\"addProject\" aria-label=\"添加项目\" title=\"添加项目\" @click=\"addProject()\"><i data-lucide=\"plus\"></i></button></header>\n     <div class=\"side-scroll\">\n     <button class=\"side-link\" :aria-current=\"s.view==='status'?'page':false\" @click=\"goPane('editor'); showStatus()\"><i data-lucide=\"layout-dashboard\"></i>工作台</button>"
    ]
  },
  {
    "path": "docs/design/0008-工作台三栏拖动与右栏复制.md",
    "added": 70,
    "removed": 0,
    "chunks": [
      "@@ -0,0 +1,70 @@\n+# 设计文档：工作台三栏拖动与右栏复制\n+\n+- 日期：2026-11-29\n+- 状态：草稿\n+- 代码基线：`master`（`e8afc2b`）\n+\n+## 1. 需求理解\n+\n+- 以已确认的交互 Demo 为准。桌面窗口首次打开时，资源管理器、工作台和右栏等宽。两条分隔线都能横向拖动，每条只调整相邻两栏。\n+- 在右栏拖选提交说明、作者或短提交号后，用系统复制快捷键复制选中内容。单击提交行继续在中栏打开对应详情。右栏切换到差异预览后，差异正文也可选中复制。\n+- 栏宽按当前窗口保存。切换仓库、切换右栏内容、收起再展开左栏以及从窄窗口恢复时，沿用已调整的比例。重新打开应用时恢复三等分。\n+- 沿用现有 960 CSS 像素的单面板断点。右栏显示七位短提交号，原有分支详情的完整提交号复制入口继续可用。\n+\n+### 文档与代码差异\n+\n+| 位置 | 差异 | 来源与类型 |\n+| --- | --- | --- |\n+| [首版设计 § 2](../superpowers/specs/2026-11-22-GitControl-macOS-首版设计.md#L10)、[RFC 0001 § 1](0001-GitControl-macOS桌面架构.md#L9)、[RFC 0002 范围边界](0002-macOS首版实施方案.md#L66) · [工作台栏宽](../../src/ui/style.css#L73) | 首版设计写三栏约等宽。RFC 0001 写左侧约 27%、右侧约三分之一，RFC 0002 也写右侧约三分之一。现有样式给左右栏各设宽度上下限，中栏使用剩余空间，961～1160 像素时左右栏分别为 178 和 262 像素。 | **待实施设计。** `ccff31c`（shenziggy0，2026-11-24，「优化界面」）同次加入这些首版设计记录和有上下限的栏宽。随后 `8acc250`（shenziggy0，2026-11-25，「重新设计工作台界面与应用图标」）调整上下限及中等窗口的右栏宽度。本 RFC 以已确认的等宽、可拖动 Demo 为准。 |\n+| [RFC 0001 § 1](0001-GitControl-macOS桌面架构.md#L9)、[RFC 0002 范围边界](0002-macOS首版实施方案.md#L66) · [右栏模板](../../src/ui/workspace.html#L324) | 首版 RFC 写右栏固定显示提交图。现有右栏可以切换为文件差异预览，[RFC 0006](0006-工作台提交与多仓库管理.md#L84)已描述此行为。 | **文档过期。** `ccff31c`（shenziggy0，2026-11-24，「优化界面」）写入首版描述。`dfb4d90`（shenziggy0，2026-11-25，「前端优化、修复&&功能」）引入右栏差异预览及其切换条件。 |\n+\n+## 2. 接口改动\n+\n+无。布局与选区由现有前端管理。提交行继续通过 `inspect` 读取详情，选择文字后使用系统复制命令。Tauri 命令、入参、返回和错误处理沿用现有实现。\n+\n+## 3. 数据库改动\n+\n+无。比例只存于当前窗口的界面内存，无需配置字段或数据迁移。\n+\n+## 4. 流程图\n+\n+```mermaid\n+flowchart TD\n+    openWindow[\"打开工作台\"] --> widthCheck{\"窗口宽度大于 960 像素？\"}\n+    widthCheck -->|是| desktop[\"显示宽窗布局，三栏初始等宽\"]\n+    widthCheck -->|否| compact[\"显示单面板和底部导航\"]\n+    desktop --> resize[\"拖动分隔线或按方向键\"]\n+    resize --> updateWidths[\"只调整相邻栏，记住当前窗口比例\"]\n+\n+    history[\"操作提交行正文\"] --> selection{\"本次指针操作是否选中文字？\"}\n+    selection -->|是| copy[\"保留选区，使用系统快捷键复制\"]\n+    selection -->|否| inspect[\"调用现有提交详情入口\"]\n+    keyboard[\"键盘激活提交行\"] --> inspect\n+```\n+\n+## 5. 范围边界\n+\n+- 窗口顶部的按钮分别控制资源管理器、工作台和右栏。至少保留一栏。可见栏填满窗口，相邻可见栏之间保留分隔线。右栏提交图和差异预览支持原生文字选择。\n+- 提交图支持选中提交说明、作者和显示的短提交号。引用标签仍通过原有按钮查看，差异行号仍通过原有按钮查询来源。\n+- 本期范围以窗口内的布局和选区为限。跨重启保存栏宽、自定义复制菜单和逐行暂存不在本期范围内。\n+\n+## 6. 验收标准\n+\n+使用真实 Git 仓库，在桌面应用中验收以下操作。\n+\n+- [ ] **调整栏宽。** 在两个宽窗尺寸打开工作台，至少一个尺寸落在 961～1160 像素区间。三个面板初始等宽，允许像素取整误差。分别拖动两条分隔线，第三栏宽度保持不变。指针移出手柄仍能拖，松开后停止，拖到极限仍能向回拉。聚焦分隔线后，左右方向键可调整宽度。\n+- [ ] **收起与恢复比例。** 调宽右栏后切换仓库，再分别收起和展开三栏。两栏可见时仍可拖动分隔线，仅一栏可见时填满窗口。把窗口缩到 960 像素以内，底部导航仍可切换面板，拉宽后恢复三栏的开合状态和比例。重新打开应用后三栏等宽。\n+- [ ] **选择、复制和打开详情。** 拖选半句提交说明、作者或七位短提交号，用 macOS 的 `⌘C` 或相应平台的 `Ctrl+C` 复制并粘贴到文本框，所得内容与选区一致，拖选松手后中栏仍停在原页面。随后单击其他提交、用键盘激活提交行，均打开对应详情。打开右栏差异预览后复制一段代码，再点击有效行号，仍能查看来源。\n+- [ ] **差异预览与窗口切换。** 宽窗中打开右栏差异，收起右栏后缩窄窗口，工作台继续显示。拉宽并展开右栏，原差异仍可查看。右栏可见时缩窄窗口，差异移到窄窗详情页。\n+\n+## 7. 影响面\n+\n+1. **模板与样式。** 在现有 `.shell` 网格中加入两个可聚焦分隔线。初始比例为 1:1:1，按扣除分隔线后的空间计算栏宽。替换桌面侧栏宽度规则，包括 961～1160 像素区间的固定值。相邻栏以最小可操作宽度限制拖动，比例总和维持不变。分隔线有可见焦点、垂直分隔语义和当前位置。窄屏隐藏分隔线并沿用已有单面板规则。[工作台模板](../../src/ui/workspace.html#L13) · [布局样式](../../src/ui/style.css#L73)\n+2. **窗口状态。** 在 Alpine 工作台根状态保存栏宽比例和 `collapsedPanes`，复用 `compactLayout` 判断窄窗。拖动时取得指针捕获，松手、取消或切换布局时结束拖动。隐藏栏保留份额，拖动只更新两个相邻可见栏的比例。提交图继续使用现有分页与滚动状态，中栏终端由现有 `ResizeObserver` 适配大小。[工作台状态](../../src/ui/main.js#L76) · [终端尺寸监听](../../src/ui/terminal.js#L81)\n+3. **提交图与差异预览。** 对提交说明、作者和短提交号开启原生文字选择，按本次指针手势判断是否形成选区。只抑制形成选区的那次详情激活，普通点击和键盘激活继续调用 `inspect` 与 `paneOrigin`。若桌面系统 WebView 中原生按钮仍吞掉文本选区，将该行的文本移出原生按钮，并保留可聚焦、可键盘激活的提交行及独立引用按钮。右栏差异复用现有 `pre` 和 `code` 选择样式及行号动作。[提交行渲染](../../src/ui/graph.js#L108) · [差异预览](../../src/ui/diff-panel.html#L18)\n+\n+实施时先以实际代码核对上述复用点。栏宽计算和选区判定各在所属模块完成，采用现有网格、窗口状态和详情入口，保持命名清晰，验收聚焦第 6 节的真实操作。\n+\n+## 8. 回滚方案\n+\n+如果拖动导致面板无法恢复、窄窗导航不可用，或拖选和单击仍相互干扰，回退对应的前端实现提交，恢复原有栏宽规则、工作台模板和提交行点击处理。重新启动应用后，窗口内的临时比例随旧窗口一起清除。数据回滚和降级开关均无，回滚通过前端版本完成。"
    ]
  }
];

  const escape = value => String(value).replace(/[&<>"']/g, character => ({
    '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'
  })[character]);
  const glyph = (name, size) => window.gcIcon(name, size);
  const basename = path => path.split('/').pop();
  const dirname = path => path.slice(0, path.lastIndexOf('/'));
  const typeName = path => ({js:'JavaScript', css:'CSS', html:'HTML', md:'Markdown'})[path.split('.').pop()];

  function highlighter(source) {
    const pattern = /(\/\/.*$|'[^'\n]*'|"[^"\n]*"|\b(?:const|let|if|return|new|false|true|function|export)\b)/g;
    return source.split(pattern).map((token, index) => {
      if (index % 2 === 0) return escape(token);
      const style = token.startsWith('//') ? 'comment' : /^['"]/.test(token) ? 'string' : 'keyword';
      return '<span class="rv-token-' + style + '">' + escape(token) + '</span>';
    }).join('');
  }

  function readHunk(raw) {
    const [heading, ...lines] = raw.split('\n');
    const match = heading.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@\s?(.*)$/);
    let oldNumber = Number(match[1]);
    let newNumber = Number(match[2]);
    return {
      heading,
      rows: lines.map(line => {
        const sign = line[0];
        return {
          old: sign === '+' ? '' : oldNumber++,
          next: sign === '-' ? '' : newNumber++,
          sign,
          code: highlighter(line.slice(1))
        };
      })
    };
  }

  function splitRows(rows) {
    const pairs = [];
    let removed = [], added = [];
    const flush = () => {
      for (let i = 0; i < Math.max(removed.length, added.length); i++) pairs.push([removed[i], added[i]]);
      removed = [];
      added = [];
    };
    rows.forEach(row => {
      if (row.sign === '-') removed.push(row);
      else if (row.sign === '+') added.push(row);
      else {
        flush();
        pairs.push([row, row]);
      }
    });
    flush();
    return pairs;
  }

  function lineType(row) {
    return row?.sign === '+' ? 'rv-added' : row?.sign === '-' ? 'rv-removed' : '';
  }

  function renderHunk(raw, split) {
    const hunk = readHunk(raw);
    const heading = '<div class="rv-hunk"><span>' + glyph('diff',14) + '</span><b>' + escape(hunk.heading) + '</b></div>';
    if (!split) return heading + '<div class="rv-code-table">' + hunk.rows.map(row =>
      '<div class="rv-code-line ' + lineType(row) + '"><span>' + row.old + '</span><span>' + row.next + '</span><i>' + row.sign + '</i><code>' + row.code + '</code></div>'
    ).join('') + '</div>';
    const half = (row, side) => '<div class="rv-code-half ' + (row ? lineType(row) : 'rv-blank') + '"><span>' +
      (row ? row[side] : '') + '</span><i>' + (row?.sign ?? '') + '</i><code>' + (row?.code ?? '') + '</code></div>';
    return heading + '<div class="rv-split-table">' + splitRows(hunk.rows).map(([old, next]) =>
      '<div class="rv-split-row">' + half(old, 'old') + half(next, 'next') + '</div>'
    ).join('') + '</div>';
  }

  window.renderReview = function renderReview(root) {
    let active = 0;
    let split = false;
    const selected = new Set([0, 1]);
    const icon = glyph;
    root.innerHTML = `
      <div class="rv-shell">
        <aside class="rv-sidebar" aria-label="改动文件和提交草稿">
          <div class="rv-repo">
            <div class="rv-repo-top"><span class="rv-repo-icon">${icon('repo',21)}</span><div><strong>GitControl</strong><span class="rv-repo-branch">${icon('branch',13)} master</span></div></div>
            <div class="rv-totals"><span><b>5</b> 个文件</span><small>+266</small><small>−38</small></div>
            <div class="rv-meter" role="img" aria-label="新增 266 行，删除 38 行"><i></i><i></i></div>
          </div>
          <div class="rv-tree">
            <div class="rv-section"><h2>变更文件</h2><button type="button" class="rv-text-button" data-select-all>全选</button></div>
            <label class="rv-search">${icon('search',14)}<input aria-label="筛选文件" placeholder="筛选文件…" type="search"></label>
            <div class="rv-file-list"></div>
          </div>
          <div class="rv-composer">
            <div class="rv-section"><label for="rv-summary">提交说明</label><span class="rv-selected-count" aria-live="polite"></span></div>
            <textarea id="rv-summary" rows="2" placeholder="写下本次改动…" maxlength="600"></textarea>
            <button type="button" class="rv-primary" data-preview disabled>${icon('eye',15)} 预览提交</button>
          </div>
        </aside>
        <section class="rv-main" aria-label="文件差异">
          <header class="rv-header">
            <button class="rv-mobile-files" type="button" data-browse>${icon('files',16)} 文件与提交 <span>›</span></button>
            <div class="rv-crumb"></div>
            <div class="rv-heading"><h1></h1><div class="rv-mode" role="group" aria-label="差异排版"><button type="button" data-display="unified">统一</button><button type="button" data-display="split">并排</button></div></div>
            <div class="rv-detail"></div>
          </header>
          <div class="rv-patch-chrome"><span>${icon('diff',15)} 文件差异</span><small><code>e8afc2b</code>${icon('arrow-right',12)}<code>a8836a6</code></small></div>
          <div class="rv-patch" tabindex="0" role="region" aria-label="补丁代码"></div>
        </section>
        <dialog class="rv-dialog" aria-labelledby="rv-preview-title"><h2 id="rv-preview-title">本次提交预览</h2><div class="rv-preview-body"></div><button autofocus class="rv-primary" type="button" data-dismiss>返回审阅</button></dialog>
      </div>`;

    const shell = root.querySelector('.rv-shell');
    const list = root.querySelector('.rv-file-list');
    const patch = root.querySelector('.rv-patch');
    const input = root.querySelector('#rv-summary');
    const preview = root.querySelector('[data-preview]');
    const filter = root.querySelector('.rv-search input');
    const dialog = root.querySelector('.rv-dialog');
    const all = root.querySelector('[data-select-all]');
    const visibleIndices = () => files.flatMap((file, index) => file.path.toLowerCase().includes(filter.value.trim().toLowerCase()) ? [index] : []);
    function updateComposer() {
      root.querySelector('.rv-selected-count').textContent = '已选 ' + selected.size + ' 个文件';
      preview.disabled = !selected.size || !input.value.trim();
      preview.title = !selected.size ? '请先选择文件' : !input.value.trim() ? '请先填写提交说明' : '预览所选改动（⌘↵）';
      const visible = visibleIndices();
      all.disabled = !visible.length;
      all.textContent = visible.length && visible.every(index => selected.has(index)) ? '取消全选' : '全选';
    }
    function refreshList() {
      const visible = visibleIndices();
      let currentGroup = '';
      list.innerHTML = visible.map(index => {
        const file = files[index], dir = dirname(file.path), name = basename(file.path);
        const heading = dir === currentGroup ? '' : '<div class="rv-group">' + icon('folder',13) + '<span>' + dir + '</span></div>';
        currentGroup = dir;
        const added = file.removed === 0;
        return heading + '<div class="rv-file' + (index === active ? ' rv-current' : '') + '"><label class="rv-check"><input type="checkbox" data-check="' +
          index + '" aria-label="选择 ' + escape(name) + '"' + (selected.has(index) ? ' checked' : '') + '></label><button type="button" data-file="' +
          index + '" aria-pressed="' + (index === active) + '" title="' + escape(file.path) + '">' + icon(added ? 'book' : 'code',15) + '<span>' +
          escape(name) + '</span><small class="' + (added ? 'rv-new' : '') + '" title="' + (added ? '新增' : '修改') + '">' + (added ? 'A' : 'M') + '</small></button></div>';
      }).join('') || '<p class="rv-no-match">没有匹配的文件</p>';
      updateComposer();
    }
    function refreshPatch() {
      const file = files[active];
      root.querySelector('.rv-crumb').innerHTML = icon('repo',13) + ' GitControl ' + icon('chevron-right',11) + ' ' + escape(dirname(file.path));
      root.querySelector('.rv-heading h1').textContent = basename(file.path);
      root.querySelector('.rv-detail').innerHTML = '<span>' + typeName(file.path) + '</span><i>·</i><span>' + (file.removed ? '已修改' : '新增文件') +
        '</span><i>·</i><b class="rv-plus">+' + file.added + '</b><b class="rv-minus">−' + file.removed + '</b>';
      root.querySelectorAll('[data-display]').forEach(button => button.setAttribute('aria-pressed', (button.dataset.display === 'split') === split));
      patch.innerHTML = (split ? '<div class="rv-split-legend"><span>原版本</span><span>新版本</span></div>' : '') +
        file.chunks.map(raw => renderHunk(raw, split)).join('') +
        '<div class="rv-patch-end">' + icon('commit',14) + ' 来自 a8836a6 的补丁节选</div>';
      patch.scrollTop = 0;
      patch.scrollLeft = 0;
    }
    function showPreview() {
      if (preview.disabled) return;
      const choices = files.filter((file, index) => selected.has(index));
      dialog.querySelector('.rv-preview-body').innerHTML = '<p>' + escape(input.value.trim()) + '</p><div class="rv-preview-target">' +
        icon('branch',14) + ' master <span>·</span> ' + choices.length + ' 个文件</div><ul>' + choices.map(file => '<li>' + icon('file',14) + '<span>' +
        escape(file.path) + '</span><b class="rv-plus">+' + file.added + '</b><b class="rv-minus">−' + file.removed + '</b></li>').join('') + '</ul>';
      dialog.showModal();
    }
    const abort = new AbortController();
    const options = {signal:abort.signal};
    refreshList();
    refreshPatch();
    filter.addEventListener('input', refreshList, options);
    input.addEventListener('input', updateComposer, options);
    list.addEventListener('change', event => {
      const target = event.target.closest('[data-check]');
      if (!target) return;
      const index = Number(target.dataset.check);
      if (target.checked) selected.add(index); else selected.delete(index);
      updateComposer();
    }, options);
    shell.addEventListener('click', event => {
      const button = event.target.closest('button');
      if (!button) return;
      if (button.hasAttribute('data-file')) {
        active = Number(button.dataset.file);
        shell.classList.remove('rv-browsing');
        refreshList();
        refreshPatch();
        if (matchMedia('(max-width: 680px)').matches) root.querySelector('[data-browse]').focus();
        else list.querySelector('[data-file="' + active + '"]').focus();
      } else if (button.hasAttribute('data-display')) {
        split = button.dataset.display === 'split';
        refreshPatch();
      } else if (button.hasAttribute('data-select-all')) {
        const visible = visibleIndices();
        const clear = visible.every(index => selected.has(index));
        visible.forEach(index => clear ? selected.delete(index) : selected.add(index));
        refreshList();
      } else if (button.hasAttribute('data-preview')) showPreview();
      else if (button.hasAttribute('data-dismiss')) dialog.close();
      else if (button.hasAttribute('data-browse')) {
        shell.classList.add('rv-browsing');
        root.querySelector('[data-back]').focus();
      } else if (button.hasAttribute('data-back')) {
        shell.classList.remove('rv-browsing');
        root.querySelector('[data-browse]').focus();
      }
    }, options);
    root.querySelector('.rv-sidebar').insertAdjacentHTML('afterbegin','<button type="button" class="rv-mobile-back" data-back>' + icon('chevron-right',14) + ' 返回差异</button>');
    shell.addEventListener('keydown', event => {
      if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && !dialog.open) {
        event.preventDefault(); showPreview();
      }
    }, options);
    return () => { abort.abort(); if (dialog.open) dialog.close(); };
  };
})();

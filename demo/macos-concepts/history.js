(() => {
  // GitControl master, pinned to 5577fce so the offline prototype is reproducible.
  const commits = [
    {
      hash: "5577fce563382982c0d3b5a734a3bf291bbd1955",
      author: "shenziggy0",
      date: "2026-11-29",
      time: "14:03",
      subject: "发布 0.2.0 工作台三栏布局",
      tags: ["0.2.0"],
      files: [
        ["CHANGELOG.md", 15, 0],
        ["package-lock.json", 2, 2],
        ["package.json", 1, 1],
        ["src-tauri/Cargo.lock", 1, 1],
        ["src-tauri/Cargo.toml", 1, 1],
        ["src-tauri/tauri.conf.json", 1, 1],
      ],
    },
    {
      hash: "a8836a6c94254946f6f4e8f83bc2ca4d8d7a71cb",
      author: "shenziggy0",
      date: "2026-11-29",
      time: "13:59",
      subject: "新增工作台三栏拖动、收起与右栏复制",
      tags: [],
      files: [
        ["docs/design/0008-工作台三栏拖动与右栏复制.md", 70, 0],
        ["src/ui/graph.js", 34, 10],
        ["src/ui/main.js", 108, 10],
        ["src/ui/style.css", 29, 13],
        ["src/ui/workspace.html", 25, 5],
      ],
    },
    {
      hash: "e8afc2bdc305a7bddf9665b8e4f3bf1be5e4c220",
      author: "shenziggy0",
      date: "2026-11-27",
      time: "22:17",
      subject: "扩展本机 Agent 问答并修复登录提示",
      tags: ["0.1.6"],
      files: [
        ["README.md", 12, 2],
        ["docs/install/macOS安装说明.txt", 2, 1],
        ["package-lock.json", 97, 1],
        ["package.json", 2, 1],
        ["src-tauri/src/acceptance.rs", 28, 0],
        ["src-tauri/src/agent.rs", 831, 88],
        ["src-tauri/src/git.rs", 1, 1],
        ["src-tauri/src/main.rs", 205, 21],
        ["src-tauri/src/terminal.rs", 11, 2],
        ["src-tauri/src/workspace.rs", 3, 3],
        ["src/ui/diff-panel.html", 1, 1],
        ["src/ui/main.js", 87, 34],
        ["src/ui/markdown.js", 15, 0],
        ["src/ui/style.css", 19, 1],
        ["src/ui/terminal.js", 7, 3],
        ["src/ui/workspace.html", 33, 17],
      ],
    },
    {
      hash: "8acc2507b44033d327adb2ffeb89d942928ba1f0",
      author: "shenziggy0",
      date: "2026-11-25",
      time: "21:33",
      subject: "重新设计工作台界面与应用图标",
      tags: ["0.1.5"],
      files: [
        ["docs/images/workspace.png", null, null],
        ["src-tauri/Cargo.lock", 1, 0],
        ["src-tauri/Cargo.toml", 3, 0],
        ["src-tauri/icons/icon.icns", null, null],
        ["src-tauri/icons/icon.png", null, null],
        ["src-tauri/src/main.rs", 9, 0],
        ["src/ui/assets/brand-mark.png", null, null],
        ["src/ui/diff-panel.html", 2, 2],
        ["src/ui/graph.js", 6, 3],
        ["src/ui/main.js", 19, 17],
        ["src/ui/style.css", 229, 330],
        ["src/ui/terminal.js", 13, 8],
        ["src/ui/theme.css", 114, 0],
        ["src/ui/workspace.html", 56, 40],
      ],
    },
    {
      hash: "2ae7de8e091826b4c053e8964604151b209fdaed",
      author: "shenziggy0",
      date: "2026-11-25",
      time: "11:07",
      subject: "新增多标签下能查看所有标签功能",
      tags: ["0.1.4"],
      files: [
        ["src/ui/graph.js", 16, 14],
        ["src/ui/style.css", 12, 7],
      ],
    },
    {
      hash: "dfb4d907c2031554ba6642b5d9f8f0df31ed509c",
      author: "shenziggy0",
      date: "2026-11-25",
      time: "10:51",
      subject: "前端优化、修复&&功能",
      tags: [],
      files: [
        ["README.md", 8, 7],
        ["docs/design/0006-工作台提交与多仓库管理.md", 112, 0],
        ["docs/design/0007-提交图与标签可靠性修复.md", 63, 0],
        ["index.html", 1, 1],
        ["src-tauri/Cargo.lock", 1, 0],
        ["src-tauri/Cargo.toml", 1, 0],
        ["src-tauri/icons/icon.icns", null, null],
        ["src-tauri/icons/icon.png", null, null],
        ["src-tauri/src/acceptance.rs", 184, 0],
        ["src-tauri/src/git.rs", 143, 71],
        ["src-tauri/src/git/workbench.rs", 551, 0],
        ["src-tauri/src/main.rs", 130, 31],
        ["src-tauri/src/snapshots.rs", 514, 0],
        ["src-tauri/src/workbench.rs", 389, 0],
        ["src/ui/assets/brand-mark.png", null, null],
        ["src/ui/assets/brand-mark.svg", 0, 21],
        ["src/ui/diff-panel.html", 37, 0],
        ["src/ui/graph.js", 49, 10],
        ["src/ui/main.js", 113, 52],
        ["src/ui/style.css", 63, 3],
        ["src/ui/workbench.js", 400, 0],
        ["src/ui/workspace.html", 114, 16],
      ],
    },
    {
      hash: "231f811490acdb6522820ae5acb03ffcb9e1f94a",
      author: "shenziggy0",
      date: "2026-11-24",
      time: "18:01",
      subject: "修复侧栏标签定位和提交图标签显示",
      tags: ["0.1.3"],
      files: [
        ["src-tauri/src/acceptance.rs", 25, 0],
        ["src-tauri/src/git.rs", 42, 4],
        ["src/ui/graph.js", 6, 8],
        ["src/ui/main.js", 4, 2],
        ["src/ui/style.css", 2, 2],
        ["src/ui/workspace.html", 1, 1],
      ],
    },
    {
      hash: "27937d83b576dba66c1084885d8c6c3a42fbb7bd",
      author: "shenziggy0",
      date: "2026-11-24",
      time: "14:21",
      subject: "修复工作台导航、快速搜索和终端配色",
      tags: ["0.1.2"],
      files: [
        ["docs/design/0005-工作台交互与终端配色修复.md", 108, 0],
        ["src/ui/graph.js", 1, 1],
        ["src/ui/main.js", 162, 66],
        ["src/ui/style.css", 1, 0],
        ["src/ui/terminal.js", 4, 4],
        ["src/ui/workspace.html", 9, 9],
      ],
    },
    {
      hash: "ccff31c280d3b68bd95f9d3ff963f874d562ebe4",
      author: "shenziggy0",
      date: "2026-11-24",
      time: "13:16",
      subject: "优化界面",
      tags: [],
      files: [
        [".github/workflows/package.yml", 12, 1],
        ["README.md", 4, 4],
        ["demo/graph.js", 127, 0],
        ["demo/index.html", 103, 0],
        ["demo/preview/expanded.png", null, null],
        ["demo/preview/idle.png", null, null],
        ["demo/preview/motion/frames/f0000.jpg", null, null],
        ["demo/preview/motion/frames/f0001.jpg", null, null],
        ["demo/preview/motion/frames/f0002.jpg", null, null],
        ["demo/preview/motion/frames/f0003.jpg", null, null],
        ["demo/preview/motion/frames/f0004.jpg", null, null],
        ["demo/preview/motion/frames/f0005.jpg", null, null],
        ["demo/preview/motion/frames/f0006.jpg", null, null],
        ["demo/preview/motion/frames/f0007.jpg", null, null],
        ["demo/preview/motion/frames/f0008.jpg", null, null],
        ["demo/preview/motion/frames/f0009.jpg", null, null],
        ["demo/preview/motion/frames/f0010.jpg", null, null],
        ["demo/preview/motion/frames/f0011.jpg", null, null],
        ["demo/preview/motion/frames/f0012.jpg", null, null],
        ["demo/preview/motion/frames/f0013.jpg", null, null],
        ["demo/preview/motion/frames/f0014.jpg", null, null],
        ["demo/preview/motion/frames/f0015.jpg", null, null],
        ["demo/preview/motion/frames/f0016.jpg", null, null],
        ["demo/preview/motion/frames/f0017.jpg", null, null],
        ["demo/preview/motion/frames/f0018.jpg", null, null],
        ["demo/preview/motion/frames/f0019.jpg", null, null],
        ["demo/preview/motion/frames/f0020.jpg", null, null],
        ["demo/preview/motion/frames/f0021.jpg", null, null],
        ["demo/preview/motion/motion-end.jpg", null, null],
        ["demo/preview/motion/motion-mid.jpg", null, null],
        ["demo/preview/motion/motion-start.jpg", null, null],
        ["demo/preview/motion/report.json", 9, 0],
        ["demo/preview/report.json", 16, 0],
        ["demo/snapshot.js", 1779, 0],
        ["demo/style.css", 201, 0],
        ["demo/ui.js", 112, 0],
        ["demo/vendor/alpine.min.js", 22, 0],
        ["docs/design/0001-GitControl-macOS桌面架构.md", 164, 0],
        ["docs/design/0002-macOS首版实施方案.md", 93, 0],
        ["docs/design/0003-工作台六项体验优化.md", 84, 0],
        ["docs/design/0004-父目录下的子仓库发现.md", 77, 0],
        ["docs/images/workspace.png", null, null],
        ["docs/superpowers/specs/2026-11-22-GitControl-macOS-首版设计.md", 44, 0],
        ["index.html", 14, 1],
        ["src-tauri/capabilities/main.json", 2, 2],
        ["src-tauri/gen/schemas/acl-manifests.json", 1, 0],
        ["src-tauri/gen/schemas/capabilities.json", 1, 0],
        ["src-tauri/gen/schemas/desktop-schema.json", 2382, 0],
        ["src-tauri/gen/schemas/macOS-schema.json", 2382, 0],
        ["src-tauri/icons/icon.icns", null, null],
        ["src-tauri/icons/icon.png", null, null],
        ["src-tauri/tauri.conf.json", 4, 1],
        ["src/ui/assets/alpine-ridge.webp", null, null],
        ["src/ui/assets/brand-mark.svg", 21, 0],
        ["src/ui/graph.js", 12, 5],
        ["src/ui/main.js", 164, 32],
        ["src/ui/style.css", 495, 517],
        ["src/ui/terminal.js", 26, 5],
        ["src/ui/workspace.html", 123, 52],
      ],
    },
    {
      hash: "4974a768ce187ccfe55a5a8f7f498818cde7a489",
      author: "shenziggy0",
      date: "2026-11-23",
      time: "19:29",
      subject: "重设计工作台界面并完善详情导航",
      tags: ["0.1.1"],
      files: [
        ["package-lock.json", 8, 1],
        ["package.json", 2, 1],
        ["src/ui/graph.js", 7, 5],
        ["src/ui/main.js", 110, 25],
        ["src/ui/style.css", 553, 234],
        ["src/ui/terminal.js", 4, 1],
        ["src/ui/workspace.html", 88, 76],
      ],
    },
    {
      hash: "f7ab23dd59d33c5531c221348bd269e4528d44b5",
      author: "shenziggy0",
      date: "2026-11-23",
      time: "13:11",
      subject: "完善项目首页、使用说明与手动发布指南",
      tags: ["0.0.1", "v0.1.0"],
      files: [
        ["README.md", 54, 19],
        ["docs/images/workspace.png", null, null],
      ],
    },
    {
      hash: "8134b5e7e93dbf31f235b6dc6a4662a413b8daf8",
      author: "shenziggy0",
      date: "2026-11-23",
      time: "13:08",
      subject: "加入 GitControl 应用源码与手动打包工作流",
      tags: [],
      files: [
        [".github/workflows/package.yml", 35, 0],
        [".gitignore", 4, 0],
        ["README.md", 12, 4],
        ["docs/install/macOS安装说明.txt", 12, 0],
        ["index.html", 1, 0],
        ["package-lock.json", 1392, 0],
        ["package.json", 21, 0],
        ["scripts/package_macos.py", 43, 0],
        ["src-tauri/Cargo.lock", 4893, 0],
        ["src-tauri/Cargo.toml", 19, 0],
        ["src-tauri/build.rs", 3, 0],
        ["src-tauri/capabilities/main.json", 7, 0],
        ["src-tauri/icons/icon.icns", null, null],
        ["src-tauri/icons/icon.png", null, null],
        ["src-tauri/src/acceptance.rs", 268, 0],
        ["src-tauri/src/agent.rs", 305, 0],
        ["src-tauri/src/git.rs", 616, 0],
        ["src-tauri/src/git/commit.rs", 198, 0],
        ["src-tauri/src/main.rs", 609, 0],
        ["src-tauri/src/terminal.rs", 77, 0],
        ["src-tauri/src/workspace.rs", 212, 0],
        ["src-tauri/tauri.conf.json", 16, 0],
        ["src/ui/graph.js", 139, 0],
        ["src/ui/main.js", 498, 0],
        ["src/ui/style.css", 239, 0],
        ["src/ui/terminal.js", 65, 0],
        ["src/ui/workspace.html", 169, 0],
      ],
    },
    {
      hash: "b444f48f333471ea19bbcccb1a2e46413fca600f",
      author: "shenziggy0",
      date: "2026-11-23",
      time: "12:12",
      subject: "first commit",
      tags: [],
      files: [
        ["README.md", 26, 0],
      ],
    },
  ];

  const escape = value => String(value).replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);
  const taggedCount = commits.reduce((count, commit) => count + commit.tags.length, 0);
  const icon = (name, size = 16) => window.gcIcon(name, size);
  const shortHash = hash => hash.slice(0, 7);
  const matchingText = commit => [commit.subject, commit.author, ...commit.tags].join(' ').toLowerCase();

  window.renderHistory = function renderHistory(root) {
    const state = { hash: commits[0].hash, tagged: false, query: '', narrowDetail: false };

    root.innerHTML = `
      <section class="hist-view" aria-labelledby="hist-title">
        <header class="hist-map">
          <div class="hist-map-head">
            <div><span class="hist-branch">${icon('branch', 14)} master</span><h1 id="hist-title">提交时间线</h1></div>
            <div class="hist-period"><div>2026 年 11 月</div><small>${commits.length} 次提交 <i>·</i> ${taggedCount} 个标签</small></div>
          </div>
          <div class="hist-rail-scroll" aria-label="按提交顺序排列的分支历史">
            <div class="hist-rail">${commits.slice().reverse().map((commit, index) => {
              const label = commit.tags.length ? commit.tags[commit.tags.length - 1] : '';
              const description = label || (index === 0 ? '初始提交' : '');
              return `<button type="button" class="hist-station ${label ? 'hist-release' : ''}" data-hist-station="${commit.hash}"
                title="${escape(shortHash(commit.hash) + ' · ' + commit.subject)}" aria-label="定位提交 ${escape(shortHash(commit.hash) + ' ' + commit.subject)}">
                <span class="hist-marker"></span><span class="hist-map-label">${escape(description)}</span></button>`;
            }).join('')}</div>
          </div>
        </header>
        <div class="hist-panes">
          <section class="hist-ledger" aria-label="提交记录">
            <div class="hist-list-head">
              <h2>提交记录</h2>
              <div class="hist-switch" role="group" aria-label="筛选提交">
                <button type="button" data-hist-filter="all" aria-pressed="true">全部</button>
                <button type="button" data-hist-filter="tagged" aria-pressed="false">有标签</button>
              </div>
            </div>
            <label class="hist-search">${icon('search',15)}<input type="search" placeholder="搜索提交说明、标签或哈希" aria-label="搜索提交说明、标签或哈希"><kbd>/</kbd></label>
            <div class="hist-rows"></div>
          </section>
          <aside class="hist-inspector" aria-label="提交详情"></aside>
        </div>
      </section>`;

    const view = root.querySelector('.hist-view');
    const rows = view.querySelector('.hist-rows');
    const inspector = view.querySelector('.hist-inspector');
    const search = view.querySelector('input');

    function selectCommit(hash, options = {}) {
      state.hash = hash;
      state.narrowDetail = true;
      if (options.reveal && !matches(commits.find(commit => commit.hash === hash))) {
        state.tagged = false;
        state.query = '';
        search.value = '';
      }
      renderRows();
      renderDetails();
      const selected = rows.querySelector('[aria-current="true"]');
      if (options.reveal && selected) {
        if (selected.offsetTop < rows.scrollTop || selected.offsetTop + selected.offsetHeight > rows.scrollTop + rows.clientHeight) {
          rows.scrollTop = Math.max(0, selected.offsetTop - rows.clientHeight / 2);
        }
      }
      if (window.matchMedia('(max-width: 680px)').matches) {
        inspector.querySelector('[data-hist-back]')?.focus({preventScroll:true});
      } else if (options.restoreRowFocus) {
        selected?.focus({preventScroll:true});
      }
    }

    function matches(commit) {
      const query = state.query.trim().toLowerCase();
      return (!state.tagged || commit.tags.length > 0) && (commit.hash.startsWith(query) || matchingText(commit).includes(query));
    }

    function renderRows() {
      const visible = commits.filter(matches);
      let previousDate = '';
      rows.innerHTML = visible.length ? visible.map(commit => {
        const startsDay = previousDate !== commit.date;
        previousDate = commit.date;
        const month = Number(commit.date.slice(5, 7));
        const day = Number(commit.date.slice(8));
        return (startsDay ? `<h3 class="hist-day">${month} 月 ${day} 日</h3>` : '') +
          `<div role="button" tabindex="0" class="hist-row" data-hist-row="${commit.hash}" ${commit.hash === state.hash ? 'aria-current="true"' : ''}>
            <span class="hist-row-dot" aria-hidden="true"></span>
            <span class="hist-row-copy"><span class="hist-subject">${escape(commit.subject)}</span><span class="hist-row-meta"><code>${shortHash(commit.hash)}</code><span>·</span>${escape(commit.author)}</span></span>
            <span class="hist-row-end">${commit.tags.length ? `<span class="hist-ref">${icon('tag',11)}${escape(commit.tags[commit.tags.length - 1])}</span>` : ''}<time>${commit.time}</time></span>
          </div>`;
      }).join('') : `<div class="hist-empty">${icon('search',24)}<strong>没有匹配的提交</strong><button type="button" data-hist-clear>清除筛选</button></div>`;
      for (const button of view.querySelectorAll('[data-hist-filter]')) {
        button.setAttribute('aria-pressed', String(state.tagged === (button.dataset.histFilter === 'tagged')));
      }
      for (const station of view.querySelectorAll('[data-hist-station]')) {
        if (station.dataset.histStation === state.hash) station.setAttribute('aria-current','true');
        else station.removeAttribute('aria-current');
      }
    }

    function renderDetails() {
      const index = commits.findIndex(commit => commit.hash === state.hash);
      const commit = commits[index];
      const parent = commits[index + 1];
      const added = commit.files.reduce((sum, file) => sum + (file[1] || 0), 0);
      const removed = commit.files.reduce((sum, file) => sum + (file[2] || 0), 0);
      view.classList.toggle('hist-show-detail', state.narrowDetail);
      inspector.innerHTML = `
        <button type="button" class="hist-back" data-hist-back>${icon('chevron-right',13)} 提交记录</button>
        <div class="hist-detail-caption">${icon('commit',16)} 提交详情 <code>${shortHash(commit.hash)}</code></div>
        <h2 class="hist-detail-title">${escape(commit.subject)}</h2>
        <div class="hist-detail-refs">${index === 0 ? `<span>${icon('branch',12)} master</span>` : ''}
          ${commit.tags.map(tag => `<span>${icon('tag',12)} ${escape(tag)}</span>`).join('')}</div>
        <dl class="hist-facts"><dt>作者</dt><dd>${escape(commit.author)}</dd><dt>提交时间</dt><dd><time>${commit.date.replaceAll('-', '.')} · ${commit.time}</time></dd><dt>父提交</dt><dd>${parent ? `<button type="button" class="hist-parent" data-hist-parent="${parent.hash}">${shortHash(parent.hash)} ${icon('arrow-right',12)}</button>` : '初始提交'}</dd></dl>
        <div class="hist-file-head"><h3>变更文件 <small>${commit.files.length}</small></h3><span class="hist-counts" aria-label="新增 ${added} 行，删除 ${removed} 行"><b>+${added.toLocaleString('en-US')}</b> <em>−${removed.toLocaleString('en-US')}</em></span></div>
        <div class="hist-statbar" aria-hidden="true"><i style="flex-grow:${added}"></i><i style="flex-grow:${removed}"></i></div>
        <ul class="hist-files">${commit.files.map(([path, plus, minus]) => {
          const split = path.lastIndexOf('/');
          return `<li>${icon('file',15)}<div class="hist-fname"><span>${escape(path.slice(split+1))}</span>${split >= 0 ? `<small>${escape(path.slice(0,split))}</small>` : ''}</div>
            <span class="hist-counts">${plus === null ? '二进制' : `<b>+${plus}</b> <em>−${minus}</em>`}</span></li>`;
        }).join('')}</ul>`;
      inspector.scrollTop = 0;
    }

    function filterRows() {
      const visible = commits.filter(matches);
      if (visible.length && !visible.some(commit => commit.hash === state.hash)) {
        state.hash = visible[0].hash;
      }
      state.narrowDetail = false;
      renderRows();
      if (visible.length) {
        renderDetails();
      } else {
        view.classList.remove('hist-show-detail');
        inspector.innerHTML = '<div class="hist-empty">选择提交以查看详情</div>';
        view.querySelector('[data-hist-station][aria-current]')?.removeAttribute('aria-current');
      }
      rows.scrollTop = 0;
    }

    // A gesture selecting the subject or hash leaves the inspector in place.
    rows.addEventListener('keydown', event => {
      if ((event.key !== 'Enter' && event.key !== ' ') || !event.target.matches('[data-hist-row]')) return;
      event.preventDefault();
      if (!event.repeat) event.target.click();
    });
    view.addEventListener('click', event => {
      const button = event.target.closest('button, [data-hist-row]');
      if (!button) return;
      if (button.hasAttribute('data-hist-row') && event.detail > 0) {
        const selection = window.getSelection();
        if (selection?.rangeCount && !selection.isCollapsed && selection.getRangeAt(0).intersectsNode(button)) return;
      }
      if (button.hasAttribute('data-hist-back')) {
        state.narrowDetail = false;
        view.classList.remove('hist-show-detail');
        rows.querySelector('[aria-current]')?.focus({preventScroll:true});
      } else if (button.hasAttribute('data-hist-clear')) {
        state.tagged = false;
        state.query = '';
        search.value = '';
        filterRows();
        search.focus();
      } else if (button.dataset.histFilter) {
        state.tagged = button.dataset.histFilter === 'tagged';
        filterRows();
      } else {
        const hash = button.dataset.histStation || button.dataset.histRow || button.dataset.histParent;
        if (hash) selectCommit(hash, {reveal: !button.dataset.histRow, restoreRowFocus: !!button.dataset.histRow || !!button.dataset.histParent});
      }
    });
    search.addEventListener('input', () => {
      state.query = search.value;
      filterRows();
    });
    const focusSearch = event => {
      if (!view.isConnected || document.querySelector('dialog[open]')) return;
      if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey || event.target.matches('input,textarea,[contenteditable]')) return;
      event.preventDefault();
      view.classList.remove('hist-show-detail');
      state.narrowDetail = false;
      search.focus();
    };
    document.addEventListener('keydown', focusSearch);
    renderRows();
    renderDetails();
    const railScroll = view.querySelector('.hist-rail-scroll');
    railScroll.scrollLeft = railScroll.scrollWidth;
    return () => document.removeEventListener('keydown', focusSearch);
  };
})();

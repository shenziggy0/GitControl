// 2026-12-03 的本地只读记录。引用、提交和工作区计数均在写入原型之前采集。
// 活动列按本地提交日期统计 11/20 至 12/03 的 HEAD 历史。
(() => {
  const repositories = [
    {
      name: 'Englishwords', branch: 'main', pushRef: 'origin/main', head: '88d1003', time: '11/30 19:15',
      subject: '发布 v0.6.1', untracked: 7,
      files: ['README.md', 'macos-starter/Sources/Englishwords/App/AppDelegate.swift', 'windows-starter/src/Englishwords.Win/App.xaml.cs'],
      activity: [0, 0, 5, 0, 1, 5, 0, 0, 0, 5, 3, 0, 0, 0]
    },
    {
      name: 'GitControl', branch: 'master', pushRef: 'origin/master', head: '5577fce', time: '11/29 14:03',
      subject: '发布 0.2.0 工作台三栏布局', untracked: 5, files: [],
      activity: [0, 0, 0, 4, 3, 3, 0, 1, 0, 2, 0, 0, 0, 0]
    },
    {
      name: 'Inkstone', branch: 'main', pushRef: 'origin/main', head: '60f2ef9', time: '12/02 15:48',
      subject: '修复 package 工作流：已发布 Release 也可挂载安装包', untracked: 0, files: [],
      activity: [0, 2, 1, 0, 1, 2, 0, 0, 0, 3, 0, 0, 4, 0]
    },
    {
      name: 'snapshoot', branch: 'master', pushRef: 'origin/master', head: '87645b4', time: '12/01 14:32',
      subject: '发布 Snapshoot v1.3.0', untracked: 0, files: [],
      activity: [0, 2, 3, 0, 1, 2, 0, 0, 0, 3, 0, 7, 0, 0]
    }
  ];

  const changedCount = repo => repo.files.length + repo.untracked;
  const dirtyRepos = repositories.filter(repo => changedCount(repo) > 0).length;
  const changedFiles = repositories.reduce((total, repo) => total + changedCount(repo), 0);

  window.renderPortfolio = function (root) {
    const icon = window.gcIcon;
    let selected = repositories[0];
    let filter = 'all';
    let tab = 'changes';

    function activityBars(values) {
      const total = values.reduce((sum, value) => sum + value, 0);
      return `<span class="pf-bars" role="img" aria-label="近 14 天共 ${total} 次提交" title="11 月 20 日至 12 月 3 日，共 ${total} 次提交">${values.map(count =>
        `<i class="${count ? 'pf-active-bar' : ''}" style="--pf-bar:${count ? 4 + 2 * count : 2}px"></i>`
      ).join('')}</span>`;
    }

    function renderInspector() {
      const repo = selected;
      const count = changedCount(repo);
      const fileRows = repo.files.map(path => {
        const name = path.split('/').pop();
        const dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '仓库根目录';
        return `<li><span class="pf-file-icon">${icon('file', 16)}</span><div><strong>${name}</strong><small>${dir}</small></div><span class="pf-file-mark" title="已修改">M</span></li>`;
      }).join('');
      const changes = !count
        ? `<div class="pf-empty">${icon('check-circle', 22)}<strong>工作区干净</strong><span>暂存区与工作树均无改动。</span></div>`
        : `<h4>已修改 <span>${repo.files.length}</span></h4>${repo.files.length ? `<ul class="pf-files">${fileRows}</ul>` : '<p class="pf-note">没有已跟踪文件的改动。</p>'}
          <h4>未跟踪 <span>${repo.untracked}</span></h4>
          <div class="pf-untracked">${icon('files', 16)}<span>${repo.untracked} 个新文件</span><small>仅计数量</small></div>`;
      const sync = `<h4>推送目标</h4><div class="pf-target"><div><span>本地</span><b>${icon('branch', 14)}${repo.branch}</b><code>${repo.head}</code></div><div><span>目标</span><b>${icon('globe', 14)}${repo.pushRef}</b><code>${repo.head}</code></div></div>
        <div class="pf-sync-good">${icon('check-circle', 19)}<div><strong>没有待推送提交</strong><small>本地分支与快照中的上游引用一致。</small></div></div>`;
      return `<aside class="pf-inspector" aria-label="仓库详情">
        <button type="button" class="pf-back" data-pf-back>${icon('chevron-right', 14)} 返回仓库</button>
        <div class="pf-inspector-title"><span class="pf-inspector-emblem">${icon('repo', 21)}</span><h3>${repo.name}</h3></div>
        <div class="pf-inspector-ref">${icon('branch', 14)}<span>${repo.branch}</span><span class="pf-dot">·</span><code>${repo.head}</code></div>
        <div class="pf-detail-tabs" aria-label="仓库详情分类">${[['changes', '工作区'], ['sync', '同步']].map(([id, label]) => `<button type="button" aria-pressed="${tab === id}" data-pf-tab="${id}">${label}</button>`).join('')}</div>
        <div class="pf-detail-body">${tab === 'changes' ? changes : sync}</div>
      </aside>`;
    }

    function render() {
      const list = repositories.filter(repo => filter === 'all' || (filter === 'changed' ? changedCount(repo) > 0 : changedCount(repo) === 0));
      if (!list.includes(selected)) selected = list[0];
      const filters = [['all', '全部', repositories.length], ['changed', '有改动', dirtyRepos], ['clean', '干净', repositories.length - dirtyRepos]];
      const activity = [...repositories].sort((a, b) => b.time.localeCompare(a.time));
      root.innerHTML = `<div class="pf-page">
        <div class="pf-main">
          <header class="pf-header">
            <div class="pf-crumb">${icon('folder', 15)} <span>本地目录</span> ${icon('chevron-right', 12)} <code>Myworkspace</code></div>
            <div class="pf-heading"><h1>仓库巡检</h1><span class="pf-date">${icon('clock', 14)}12 月 3 日快照</span></div>
            <div class="pf-stats" aria-label="目录统计">
              ${[['repo', repositories.length, '个仓库'], ['diff', dirtyRepos, '个有改动'], ['files', changedFiles, '个改动文件'], ['arrow-up', 0, '次待推送']].map(([symbol, number, label]) =>
                `<div><strong>${number}</strong><span>${icon(symbol, 13)}${label}</span></div>`).join('')}
            </div>
          </header>
          <div class="pf-content">
            <div class="pf-table-zone">
              <div class="pf-table-controls"><h2>仓库列表</h2><div class="pf-filters" role="group" aria-label="仓库筛选">${filters.map(([id, label, n]) => `<button type="button" data-pf-filter="${id}" aria-pressed="${id === filter}">${label}<span>${n}</span></button>`).join('')}</div></div>
              <div class="pf-table-scroll"><table class="pf-table"><thead><tr><th scope="col">仓库 / 分支</th><th scope="col">工作区</th><th scope="col" class="pf-sync-col">待推送</th><th scope="col" class="pf-activity-col">近 14 天提交</th><th scope="col" aria-label="查看详情"></th></tr></thead><tbody>${list.map(repo => {
                const count = changedCount(repo);
                return `<tr data-pf-row="${repo.name}" class="${selected === repo ? 'pf-selected' : ''}"><td><button type="button" data-pf-repo="${repo.name}" aria-pressed="${selected === repo}" aria-label="查看 ${repo.name} 仓库详情"><span class="pf-repo-icon">${icon('repo', 17)}</span><span><strong>${repo.name}</strong><small>${icon('branch', 11)}${repo.branch}</small></span></button></td>
                  <td><span class="pf-state ${count ? 'pf-dirty' : ''}"><i></i>${count ? `${count} 个改动` : '干净'}</span></td><td class="pf-sync-col"><code>0</code></td><td class="pf-activity-col">${activityBars(repo.activity)}</td><td class="pf-row-end">${icon('chevron-right', 14)}</td></tr>`;
              }).join('')}</tbody></table></div>
            </div>
            <section class="pf-latest"><h2>各仓库最近提交</h2><ul>${activity.map(repo =>
              `<li><span class="pf-timeline-dot"></span><time>${repo.time.split(' ')[0]}</time><strong>${repo.name}</strong><span class="pf-subject" title="${repo.subject}">${repo.subject}</span><code>${repo.head}</code></li>`
            ).join('')}</ul></section>
          </div>
        </div>
        ${renderInspector()}
      </div>`;
    }

    function onClick(event) {
      const button = event.target.closest('button');
      const filterId = button?.dataset.pfFilter;
      const tabId = button?.dataset.pfTab;
      const repoName = event.target.closest('[data-pf-row]')?.dataset.pfRow;
      if (filterId) {
        filter = filterId;
        tab = 'changes';
        render();
        root.querySelector(`[data-pf-filter="${filterId}"]`).focus();
      } else if (repoName) {
        selected = repositories.find(repo => repo.name === repoName);
        tab = 'changes';
        for (const row of root.querySelectorAll('[data-pf-row]')) {
          const isSelected = row.dataset.pfRow === repoName;
          row.classList.toggle('pf-selected', isSelected);
          row.querySelector('[data-pf-repo]').setAttribute('aria-pressed', String(isSelected));
        }
        root.querySelector('.pf-inspector').outerHTML = renderInspector();
        root.querySelector('.pf-page').classList.add('pf-mobile-detail');
        const selector = window.matchMedia('(max-width: 760px)').matches ? '[data-pf-back]' : `[data-pf-repo="${repoName}"]`;
        root.querySelector(selector).focus({preventScroll: true});
      } else if (tabId) {
        tab = tabId;
        root.querySelector('.pf-inspector').outerHTML = renderInspector();
        root.querySelector(`[data-pf-tab="${tabId}"]`).focus({preventScroll: true});
      } else if (button?.hasAttribute('data-pf-back')) {
        root.querySelector('.pf-page').classList.remove('pf-mobile-detail');
        root.querySelector(`[data-pf-repo="${selected.name}"]`).focus({preventScroll: true});
      }
    }

    root.addEventListener('click', onClick);
    render();
    return () => root.removeEventListener('click', onClick);
  };
})();

(() => {
  const modes = {
    review: { title: '变更审阅台', draw: window.renderReview, source: 'GitControl · 历史补丁回放' },
    history: { title: '提交时间线', draw: window.renderHistory, source: 'GitControl · 本地提交历史' },
    portfolio: { title: '多仓巡检', draw: window.renderPortfolio, source: 'Myworkspace · 本地仓库快照' }
  };
  const main = document.getElementById('workspace');
  const plan = document.getElementById('gc-plan');
  const planButton = document.getElementById('open-plan');
  const theme = document.getElementById('gc-theme');
  const systemDark = matchMedia('(prefers-color-scheme: dark)');
  const modeLinks = [...document.querySelectorAll('[data-view]')];
  const scenes = new Map();
  let current = '';

  for (const slot of document.querySelectorAll('[data-icon]')) {
    slot.innerHTML = window.gcIcon(slot.dataset.icon, Number(slot.dataset.size) || 16);
  }

  function render() {
    const hash = location.hash.slice(1);
    const kind = Object.hasOwn(modes, hash) ? hash : 'history';
    if (current === kind) return;
    main.querySelectorAll('dialog[open]').forEach(dialog => dialog.close());
    current = kind;
    main.dataset.mode = kind;
    const mode = modes[kind];
    modeLinks.forEach(link => {
      if (link.dataset.view === kind) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    });
    document.getElementById('gc-provenance').textContent = mode.source;
    main.setAttribute('aria-label', mode.title);
    document.title = 'GitControl · ' + mode.title;
    let scene = scenes.get(kind);
    if (scene) {
      main.replaceChildren(scene);
    } else {
      scene = document.createElement('div');
      scene.className = 'gc-scene';
      main.replaceChildren(scene);
      mode.draw(scene);
      scenes.set(kind, scene);
    }
  }

  function applyTheme() {
    const value = theme.value;
    const effective = value === 'system' ? (systemDark.matches ? 'dark' : 'light') : value;
    document.documentElement.dataset.theme = effective;
    document.getElementById('theme-glyph').innerHTML = window.gcIcon({ light:'sun', dark:'moon', system:'monitor' }[value]);
  }
  try {
    const stored = localStorage.getItem('gc-concept-theme');
    if (['system', 'light', 'dark'].includes(stored)) theme.value = stored;
  } catch { /* File previews may restrict local storage. */ }
  applyTheme();
  systemDark.addEventListener('change', applyTheme);
  theme.addEventListener('change', () => {
    applyTheme();
    try { localStorage.setItem('gc-concept-theme', theme.value); } catch { /* Keep the window preference. */ }
  });

  planButton.addEventListener('click', () => plan.showModal());
  plan.querySelector('.gc-close').addEventListener('click', () => plan.close());
  plan.addEventListener('click', event => {
    if (event.target === plan) {
      const r = plan.getBoundingClientRect();
      if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) plan.close();
    }
    const button = event.target.closest('[data-open]');
    if (!button) return;
    plan.close();
    const link = modeLinks.find(item => item.dataset.view === button.dataset.open);
    link.focus();
    link.click();
  });
  window.addEventListener('hashchange', render);
  document.addEventListener('keydown', event => {
    if (plan.open || document.querySelector('dialog[open]') || !event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.target.matches('input, textarea, select, [contenteditable="true"]')) return;
    const index = ['Digit1', 'Digit2', 'Digit3'].indexOf(event.code);
    if (index < 0) return;
    event.preventDefault();
    modeLinks[index].focus();
    modeLinks[index].click();
  });
  render();
})();

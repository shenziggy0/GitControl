const quiet = matchMedia('(prefers-reduced-motion: reduce)');
const ease = 'cubic-bezier(.22,.72,.2,1)';
const motions = new WeakMap();
function stop(el) {
  motions.get(el)?.cancel();
}
function play(el, frames, duration = 240, options = {}) {
  stop(el);
  if (quiet.matches) {
    const fading = frames.some((frame) => 'opacity' in frame);
    frames = fading
      ? frames.map(({ opacity, offset }) => ({
          ...(opacity != null ? { opacity } : {}),
          ...(offset != null ? { offset } : {}),
        }))
      : [{ opacity: 0.25 }, { opacity: 1 }];
    duration = 150;
  }
  const anim = el.animate(frames, {
    duration,
    easing: ease,
    fill: 'backwards',
    ...options,
    delay: quiet.matches ? 0 : options.delay || 0,
  });
  motions.set(el, anim);
  return anim;
}
function between(a, b, axes = true) {
  const sx = axes ? a.width / Math.max(1, b.width) : a.height / Math.max(1, b.height);
  const sy = a.height / Math.max(1, b.height);
  return 'translate(' + (a.left - b.left) + 'px,' + (a.top - b.top) + 'px) scale(' + sx + ',' + sy + ')';
}
const flights = new Map();
function visibleRect(el) {
  return el?.getClientRects().length ? el.getBoundingClientRect() : null;
}
export function measureTitle(el) {
  for (const flight of flights.values()) {
    if (flight.target === el && flight.layer.isConnected)
      return { node: el, rect: flight.layer.getBoundingClientRect() };
  }
  const rect = visibleRect(el);
  return rect && { node: el, rect };
}

// The index and the reading surface have separate scroll clips. A temporary
// fixed copy can cross both edges, and provides the start of an interrupted return.
function fly(key, start, target, primary) {
  const previous = flights.get(key);
  previous?.finish();
  const to = visibleRect(target);
  if (!start || !to || !to.width || !to.height) return;
  const copy = floatingCopy(target, to);
  const font = getComputedStyle(target);
  Object.assign(copy.style, {
    font: font.font,
    color: font.color,
    letterSpacing: font.letterSpacing,
    transformOrigin: '0 0',
    whiteSpace: 'nowrap',
    display: 'inline-block',
    zIndex: '35',
  });
  const hidden = [target];
  if (primary && start.node !== target && start.node.textContent === target.textContent)
    hidden.push(start.node);
  const opacity = hidden.map((node) => node.style.opacity);
  hidden.forEach((node) => (node.style.opacity = '0'));
  document.body.append(copy);
  const animation = play(
    copy,
    [{ transform: between(start.rect, to, primary ? false : true) }, { transform: 'none' }],
    280,
  );
  function finish() {
    if (flights.get(key)?.layer !== copy) return;
    flights.delete(key);
    animation.cancel();
    copy.remove();
    hidden.forEach((node, i) => (node.style.opacity = opacity[i]));
  }
  flights.set(key, { target, layer: copy, finish });
  animation.onfinish = finish;
}
export function stopHandoff() {
  for (const flight of [...flights.values()]) flight.finish();
}
export function handoff(start, end, previous, button, body) {
  // Release both old endpoints before hiding either endpoint of the new flight.
  stopHandoff();
  fly('title', start, end, true);
  fly('back', previous, button, false);
  if (body)
    play(body, [{ opacity: 0 }, { opacity: 0, offset: 0.5 }, { opacity: 1 }], 280, { easing: 'linear' });
}

export function dragIndex(event, state) {
  if (event.button !== 0) return;
  event.preventDefault();
  const grip = event.currentTarget;
  const startX = event.clientX;
  const width = grip.closest('[data-index]').offsetWidth;
  grip.setPointerCapture(event.pointerId);
  grip.dataset.held = '';
  function move(e) {
    state.indexWidth = Math.max(200, Math.min(window.innerWidth - 330, width + e.clientX - startX));
  }
  function end() {
    delete grip.dataset.held;
    grip.removeEventListener('pointermove', move);
    grip.removeEventListener('lostpointercapture', end);
  }
  grip.addEventListener('pointermove', move);
  grip.addEventListener('lostpointercapture', end);
}

const segmenter =
  typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('zh', { granularity: 'word' }) : null;
export function drawAnswer(el, message, parser) {
  const value = message.markdown || '';
  if (message.endedAt) {
    if (el.dataset.done !== value) {
      el.innerHTML = parser.render(value);
      el.dataset.done = value;
    }
    return;
  }
  const previous = el.textContent;
  if (value === previous) return;
  if (!value.startsWith(previous)) el.textContent = '';
  const tail = value.slice(el.textContent.length);
  const words = segmenter ? Array.from(segmenter.segment(tail), (v) => v.segment) : tail.split(/(\s+)/);
  for (const word of words) {
    if (!word.trim()) {
      el.append(document.createTextNode(word));
      continue;
    }
    const span = document.createElement('span');
    span.className = 'word-in';
    span.textContent = word;
    el.append(span);
    play(
      span,
      [
        { transform: 'translateY(5px)', opacity: 0 },
        { transform: 'none', opacity: 1 },
      ],
      150,
    );
  }
}

export function morphButton(el, busy, success, error, count) {
  const old = visibleRect(el);
  const phase = busy ? 'busy' : success ? 'done' : error ? 'error' : 'ready';
  el.dataset.phase = phase;
  const caption = busy ? '正在提交' : success ? '✓ 已提交' : '提交所选改动' + (count ? ' · ' + count : '');
  el.setAttribute('aria-label', caption);
  el.querySelector('span').textContent = caption;
  stop(el);
  if (!old?.width) return;
  const now = el.getBoundingClientRect();
  if (error && !busy)
    play(
      el,
      [0, -4, 4, -2, 2, 0].map((x) => ({ transform: 'translateX(' + x + 'px)' })),
      240,
    );
  else if (now.width !== old.width)
    play(el, [{ transform: 'scaleX(' + old.width / now.width + ')' }, { transform: 'none' }]);
}

function register(Alpine, name, handler) {
  Alpine.directive(name, (el, { expression, modifiers }, { evaluateLater, effect, cleanup }) => {
    const update = handler(el, modifiers, cleanup, Alpine);
    const read = evaluateLater(expression);
    effect(() => read((value) => update(value)));
  });
}
function floatingCopy(node, rect) {
  // Clone only the rendered surface. Removing directives prevents duplicate Alpine scopes.
  const clone = node.cloneNode(true);
  clone.querySelectorAll('template').forEach((n) => n.remove());
  for (const part of [clone, ...clone.querySelectorAll('*')]) {
    for (const attr of [...part.attributes])
      if (/^(x-|:|@|id$|data-source$)/.test(attr.name)) part.removeAttribute(attr.name);
  }
  clone.inert = true;
  clone.setAttribute('aria-hidden', 'true');
  Object.assign(clone.style, {
    position: 'fixed',
    left: rect.left + 'px',
    top: rect.top + 'px',
    width: rect.width + 'px',
    height: rect.height + 'px',
    margin: '0',
    pointerEvents: 'none',
    zIndex: '32',
    overflow: 'hidden',
    transform: 'none',
  });
  return clone;
}

function rowTransform(row) {
  if (motions.get(row)?.playState !== 'running') return null;
  const transform = getComputedStyle(row).transform;
  return transform === 'none' ? null : new DOMMatrixReadOnly(transform);
}

function rowMotion(el, modifiers, cleanup, Alpine) {
  let previous = new Map(),
    version = 0,
    pending = false;
  function positions() {
    const rows = new Map(),
      box = el.getBoundingClientRect();
    for (const row of el.querySelectorAll('[data-flow-key]')) {
      const rect = row.getBoundingClientRect();
      if (!rect.height) continue;
      const matrix = rowTransform(row);
      rows.set(row.dataset.flowKey, {
        row,
        width: rect.width,
        height: rect.height,
        checked: row.getAttribute('aria-checked'),
        x: rect.left - box.left + el.scrollLeft - (matrix?.e || 0),
        y: rect.top - box.top + el.scrollTop - (matrix?.f || 0),
      });
    }
    return rows;
  }
  const resize = new ResizeObserver(() => {
    if (!pending) previous = positions();
  });
  resize.observe(el);
  cleanup(() => resize.disconnect());
  return () => {
    const token = ++version;
    pending = true;
    Alpine.nextTick(() => {
      if (token !== version) return;
      pending = false;
      const next = positions(),
        before = previous;
      previous = next;
      if (!el.offsetWidth || el.dataset.switching) return;
      const box = el.getBoundingClientRect();
      for (const [key, item] of next) {
        const old = before.get(key);
        before.delete(key);
        if (item.y + item.height < el.scrollTop || item.y > el.scrollTop + el.clientHeight) continue;
        const row = item.row;
        if (!old) {
          play(
            row,
            [
              { opacity: 0, transform: 'translateX(-22px)' },
              { opacity: 1, transform: 'none' },
            ],
            180,
          );
          continue;
        }
        const live = rowTransform(row);
        const dx = old.x - item.x + (live?.e || 0),
          dy = old.y - item.y + (live?.f || 0);
        if (Math.abs(dx) > 0.5 && Math.abs(dy) > 0.5) {
          play(row, [
            { transform: 'translate(' + dx + 'px,' + dy + 'px)' },
            { transform: 'translate(' + (dx + old.width / 2) + 'px,' + dy + 'px)', opacity: 0, offset: 0.42 },
            { transform: 'translateX(' + -item.width / 2 + 'px)', opacity: 0, offset: 0.45 },
            { transform: 'none', opacity: 1 },
          ]);
        } else if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
          play(row, [{ transform: 'translate(' + dx + 'px,' + dy + 'px)' }, { transform: 'none' }]);
        } else if (old.checked !== item.checked) {
          play(row, [{ transform: 'translateX(4px)' }, { transform: 'none' }], 180);
        }
      }
      for (const item of before.values()) {
        if (item.y + item.height < el.scrollTop || item.y > el.scrollTop + el.clientHeight) continue;
        const rect = new DOMRect(
          box.left + item.x - el.scrollLeft,
          box.top + item.y - el.scrollTop,
          item.width,
          item.height,
        );
        const ghost = floatingCopy(item.row, rect);
        document.body.append(ghost);
        play(ghost, [{ opacity: 1 }, { opacity: 0, transform: 'translateX(22px)' }], 150)
          .finished.finally(() => ghost.remove())
          .catch(() => {});
      }
    });
  };
}

export function changeResults(el, change, nextTick) {
  const rect = el.getBoundingClientRect();
  const ghost = floatingCopy(el, rect);
  el.dataset.switching = 'true';
  document.body.append(ghost);
  play(
    ghost,
    [{ opacity: 1 }, { opacity: 0, transform: 'translateX(-8px)', offset: 0.34 }, { opacity: 0 }],
    240,
    { easing: 'linear' },
  )
    .finished.finally(() => ghost.remove())
    .catch(() => {});
  change();
  nextTick(() => {
    const animation = play(
      el,
      [
        { opacity: 0 },
        { opacity: 0, transform: 'translateX(8px)', offset: 0.44 },
        { opacity: 1, transform: 'none' },
      ],
      240,
      { easing: 'linear' },
    );
    animation.onfinish = () => {
      delete el.dataset.switching;
    };
  });
}

function capsule(el) {
  let previous;
  return (index) => {
    const old = visibleRect(el);
    const dest = el.parentElement.querySelectorAll('button')[index];
    if (!dest) return;
    stop(el);
    el.style.top = dest.offsetTop + 'px';
    if (previous !== undefined && previous !== index && old) {
      const dy = old.top - el.getBoundingClientRect().top;
      play(
        el,
        [
          { transform: 'translateY(' + dy + 'px)' },
          {
            transform:
              'translateY(' +
              dy * 0.54 +
              'px) scale(.85,' +
              (1 + Math.min(1, Math.abs(dy) / el.offsetHeight) * 0.64) +
              ')',
            offset: 0.43,
          },
          { transform: 'none' },
        ],
        240,
      );
    }
    previous = index;
  };
}

function fold(el, mods) {
  let visible;
  return ([open, origin]) => {
    open = !!open;
    if (visible === open) return;
    const initial = visible === undefined;
    visible = open;
    el.inert = !open;
    if (initial && !open) {
      el.hidden = true;
      return;
    }
    const during = motions.get(el)?.playState === 'running' && getComputedStyle(el).transform;
    stop(el);
    el.hidden = false;
    const rect = el.getBoundingClientRect(),
      anchor = origin?.getBoundingClientRect();
    let folded = 'translateY(-9px) scale(.97)';
    if (mods.includes('agent')) folded = 'translateX(100%)';
    if (mods.includes('menu')) {
      folded = 'scale(.1,.06)';
      if (anchor) {
        const parent = el.offsetParent.getBoundingClientRect();
        el.style.left = anchor.right - parent.left + 'px';
        el.style.top = anchor.top - parent.top + 'px';
      }
    }
    if (mods.includes('terminal') && anchor) folded = between(anchor, rect);
    const closed = { transform: folded, opacity: mods.includes('terminal') ? 1 : 0 };
    const full = { transform: 'none', opacity: 1 };
    const frames = open ? [closed, full] : [full, closed];
    if (during) frames[0] = { transform: during, opacity: getComputedStyle(el).opacity };
    if (quiet.matches && mods.includes('terminal')) {
      frames[0] = { opacity: open ? 0 : 1 };
      frames[1] = { opacity: open ? 1 : 0 };
    }
    const anim = play(el, frames, 260);
    if (!open)
      anim.onfinish = () => {
        if (!visible) el.hidden = true;
      };
    else if (mods.includes('menu'))
      requestAnimationFrame(() => {
        for (const [i, child] of [...el.querySelectorAll('button,select')].entries())
          play(
            child,
            [
              { transform: 'translateY(-4px)', opacity: 0 },
              { transform: 'none', opacity: 1 },
            ],
            150,
            { delay: 130 + i * 25 },
          );
      });
  };
}

function status(el) {
  let last = '';
  return (values) => {
    const key = JSON.stringify(values);
    if (last === key) return;
    last = key;
    const old = el.firstElementChild;
    const previous = old && visibleRect(el);
    const ghost = old && previous && floatingCopy(old, old.getBoundingClientRect());
    const content = document.createElement('span');
    content.className = 'meter-content';
    const labels = ['分支', '待推送', '待拉取', '改动文件'];
    const icons = ['⑂', '↑', '↓', '±'];
    values.forEach((value, i) => {
      const cell = document.createElement('span');
      cell.title = labels[i] + ' · ' + value;
      cell.setAttribute('aria-label', cell.title);
      const icon = document.createElement('i');
      icon.textContent = icons[i];
      cell.append(icon);
      if (i === 0) cell.append(document.createTextNode(value));
      else
        [...String(value)].forEach((char, k) => {
          const slot = document.createElement('b'),
            digit = document.createElement('em');
          digit.textContent = char;
          slot.append(digit);
          cell.append(slot);
          const before = old?.children[i]?.querySelectorAll('em')[k]?.textContent;
          const outgoing = ghost?.children[i]?.querySelectorAll('em')[k];
          if (outgoing && before !== char)
            play(outgoing, [{ transform: 'none' }, { transform: 'translateY(-100%)', opacity: 0 }], 85, {
              delay: k * 30,
            });
          if (before !== char)
            play(
              digit,
              [
                { transform: 'translateY(100%)', opacity: 0 },
                { transform: 'none', opacity: 1 },
              ],
              180,
              { delay: 85 + k * 30 },
            );
        });
      content.append(cell);
    });
    el.replaceChildren(content);
    if (previous) {
      const now = el.getBoundingClientRect();
      if (now.width && now.height) play(el, [{ transform: between(previous, now) }, { transform: 'none' }]);
      document.body.append(ghost);
      play(ghost, [{ opacity: 1 }, { opacity: 0, offset: 0.35 }, { opacity: 0 }], 240, { easing: 'linear' })
        .finished.finally(() => ghost.remove())
        .catch(() => {});
      play(content, [{ opacity: 0 }, { opacity: 0, offset: 0.35 }, { opacity: 1 }], 240, {
        easing: 'linear',
      });
    }
  };
}
export function installMotion(Alpine) {
  register(Alpine, 'ranks', rowMotion);
  register(Alpine, 'capsule', capsule);
  register(Alpine, 'fold', fold);
  register(Alpine, 'meter', status);
  register(Alpine, 'dock', (el) => (open) => {
    const old = el.getBoundingClientRect();
    stop(el);
    el.style.transform = 'none';
    const dest = open
      ? el.closest('nav').querySelector('.monogram').getBoundingClientRect().top -
        el.getBoundingClientRect().top
      : 0;
    el.style.transform = 'translateY(' + dest + 'px)';
    const target = el.getBoundingClientRect();
    if (Math.abs(old.top - target.top) > 1)
      play(
        el,
        [
          { transform: 'translateY(' + (dest + old.top - target.top) + 'px)' },
          { transform: el.style.transform },
        ],
        240,
      );
  });
  register(Alpine, 'patch', (el) => {
    let previous, wasConflict;
    return ([lines, conflict, lookup]) => {
      if (previous === lines && wasConflict === conflict) return;
      previous = lines;
      wasConflict = conflict;
      const fragment = document.createDocumentFragment();
      for (const line of lines || []) {
        const row = document.createElement('div');
        row.className = 'delta-row';
        row.dataset.kind = line.kind;
        for (const side of ['old', 'new']) {
          const number = document.createElement('button');
          number.type = 'button';
          number.textContent = line[side] ?? '';
          number.disabled = conflict || line[side] == null;
          if (line[side] != null)
            number.setAttribute(
              'aria-label',
              '查看' + (side === 'old' ? '旧' : '新') + '版第 ' + line[side] + ' 行的来源',
            );
          number.onclick = () => lookup(line, side === 'old');
          row.append(number);
        }
        const mark = document.createElement('span');
        mark.textContent = line.kind === 'add' ? '+' : line.kind === 'remove' ? '−' : '';
        const code = document.createElement('code');
        code.textContent = line.text || ' ';
        row.append(mark, code);
        fragment.append(row);
      }
      el.replaceChildren(fragment);
    };
  });
  register(Alpine, 'deck', (el, mods, cleanup, A) => {
    function position() {
      const cards = [...el.querySelectorAll('.notice')];
      const first = cards[0];
      if (!first) return;
      const bottom = first.offsetTop + first.offsetHeight;
      cards.forEach((card, i) =>
        card.style.setProperty('--stack-y', bottom - card.offsetTop - card.offsetHeight - 8 * i + 'px'),
      );
    }
    const observer = new ResizeObserver(position);
    observer.observe(el);
    cleanup(() => observer.disconnect());
    return () => A.nextTick(position);
  });
  Alpine.directive('extent', (el, _, { cleanup }) => {
    let last = 0,
      resize;
    const observer = new ResizeObserver(() => {
      const next = el.firstElementChild.offsetHeight;
      if (!next || next === last) return;
      const from = resize?.playState === 'running' ? parseFloat(getComputedStyle(el).height) : last;
      resize?.cancel();
      el.style.height = next + 'px';
      if (from) {
        if (quiet.matches) play(el.firstElementChild, [{ opacity: 0.3 }, { opacity: 1 }], 150);
        else
          resize = el.animate([{ height: from + 'px' }, { height: next + 'px' }], {
            duration: 230,
            easing: ease,
          });
      }
      last = next;
    });
    observer.observe(el.firstElementChild);
    cleanup(() => {
      observer.disconnect();
      resize?.cancel();
    });
  });
}

// Capture only the panel being replaced. A second navigation must still apply
// the first state change even if WebKit has not captured its first frame yet.
let activePanel;
let fallbackAnimation;
let navigationSerial = 0;

export function transitionPanel(element, update) {
  const serial = ++navigationSerial;
  if (activePanel) {
    activePanel.transition.skipTransition();
    activePanel.apply();
    activePanel.element.removeAttribute('data-transition-panel');
    activePanel = null;
  }
  fallbackAnimation?.cancel();
  if (!element?.getClientRects().length) return update();

  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduced || !document.startViewTransition) {
    return Promise.resolve(update()).then(() => {
      if (serial !== navigationSerial || !element.getClientRects().length) return;
      const first = reduced ? { opacity: .65 } : { opacity: .65, transform: 'translateY(8px)' };
      fallbackAnimation = element.animate([first, { opacity: 1, transform: 'none' }], {
        duration: reduced ? 150 : 240, easing: 'cubic-bezier(.22,1,.36,1)'
      });
    });
  }

  let applied = false;
  let result;
  const apply = () => {
    if (!applied) {
      applied = true;
      result = update();
    }
    return result;
  };
  element.setAttribute('data-transition-panel', '');
  const transition = document.startViewTransition(apply);
  activePanel = { element, transition, apply };
  const clear = () => {
    if (activePanel?.transition !== transition) return;
    element.removeAttribute('data-transition-panel');
    activePanel = null;
  };
  transition.finished.then(clear, clear);
  return transition.updateCallbackDone;
}

export function registerRollingNumbers(Alpine) {
  const format = new Intl.NumberFormat('zh-CN');
  const label = value => /^≥?\d+$/.test(value)
    ? value.replace(/\d+$/, digits => format.format(Number(digits)))
    : value;
  Alpine.directive('roll', (el, { expression }, { evaluateLater, effect, cleanup }) => {
    const evaluate = evaluateLater(expression);
    const frame = document.createElement('span');
    frame.className = 'gc-number-frame';
    const current = document.createElement('span');
    frame.append(current);
    el.replaceChildren(frame);

    let previous;
    let animations = [];
    function stop() {
      for (const animation of animations) animation.cancel();
      animations = [];
      frame.querySelector('[aria-hidden]')?.remove();
    }
    cleanup(stop);
    effect(() => evaluate(value => {
      const next = String(value ?? '');
      if (next === previous) return;
      stop();
      const before = previous;
      previous = next;
      current.textContent = label(next);
      if (!/^\d+$/.test(before) || !/^\d+$/.test(next) || !el.getClientRects().length) return;

      const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
      const options = { duration: reduced ? 150 : 260, easing: 'cubic-bezier(.22,1,.36,1)' };
      const distance = Number(next) >= Number(before) ? 80 : -80;
      const enter = reduced ? { opacity: .5 } : { opacity: .35, transform: 'translateY('+distance+'%)' };
      animations.push(current.animate([enter, { opacity: 1, transform: 'none' }], options));
      if (reduced) return;
      const old = document.createElement('span');
      old.setAttribute('aria-hidden','true');
      old.textContent = label(before);
      frame.append(old);
      const exit = old.animate([{ opacity: 1 }, { opacity: 0, transform: 'translateY('+(-distance)+'%)' }], options);
      animations.push(exit);
      exit.finished.then(() => old.remove(), () => old.remove());
    }));
  });
}

// Use layout coordinates so native scrolling and interrupted transitions never
// shift the target. The selected button remains the sole source of truth.
export function registerSelectionSlide(Alpine) {
  Alpine.directive('slide', (group, _, { cleanup }) => {
    let selected;
    const resize = new ResizeObserver(place);
    function place() {
      const target = group.querySelector('[aria-current="page"], [aria-selected="true"]');
      if (target !== selected) {
        if (selected) resize.unobserve(selected);
        selected = target;
        if (selected) resize.observe(selected);
      }
      group.toggleAttribute('data-highlight', !!selected && !!selected.offsetWidth);
      if (!selected?.offsetWidth) return;
      group.style.setProperty('--slide-width', selected.offsetWidth+'px');
      group.style.setProperty('--slide-height', selected.offsetHeight+'px');
      group.style.setProperty('--slide-x', selected.offsetLeft+'px');
      group.style.setProperty('--slide-y', selected.offsetTop+'px');
    }
    resize.observe(group);
    const changes = new MutationObserver(place);
    changes.observe(group, { subtree:true, childList:true, attributeFilter:['aria-current','aria-selected'] });
    cleanup(() => { changes.disconnect(); resize.disconnect(); });
  });
}

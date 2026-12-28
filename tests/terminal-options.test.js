import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { terminalOptions } from '../src/ui/terminal-options.js';

function loadThemeVars(theme) {
  const css = readFileSync(new URL('../src/ui/theme.css', import.meta.url), 'utf8');
  const parseBlock = selector => {
    const start = css.indexOf(selector);
    assert.ok(start >= 0, `缺少主题块 ${selector}`);
    const open = css.indexOf('{', start);
    const close = css.indexOf('}', open);
    const vars = new Map();
    for (const match of css.slice(open + 1, close).matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/gi)) {
      vars.set(match[1], match[2].trim());
    }
    return vars;
  };
  const vars = parseBlock(':root {');
  if (theme === 'dark') {
    for (const [key, value] of parseBlock(':root[data-theme="dark"] {')) vars.set(key, value);
  }
  const resolve = value => {
    const ref = /^var\((--[a-z0-9-]+)\)$/i.exec(value);
    return ref ? resolve(vars.get(ref[1]) ?? '') : value;
  };
  return name => resolve(vars.get(name) ?? '');
}

function luminance(hex) {
  const normalized = hex.replace('#', '');
  const full = normalized.length === 3 ? normalized.split('').map(c => c + c).join('') : normalized;
  assert.match(full, /^[0-9a-f]{6}$/i, `非法的十六进制颜色: ${hex}`);
  const channels = [0, 2, 4].map(i => {
    const v = parseInt(full.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrastRatio(fg, bg) {
  const l1 = luminance(fg);
  const l2 = luminance(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function withTheme(theme, reducedMotion, run) {
  const getVar = loadThemeVars(theme);
  const prevDoc = globalThis.document;
  const prevStyle = globalThis.getComputedStyle;
  const prevMedia = globalThis.matchMedia;
  globalThis.document = { documentElement: { dataset: { theme } } };
  globalThis.getComputedStyle = () => ({ getPropertyValue: getVar });
  globalThis.matchMedia = () => ({ matches: reducedMotion });
  try {
    return run();
  } finally {
    globalThis.document = prevDoc;
    globalThis.getComputedStyle = prevStyle;
    globalThis.matchMedia = prevMedia;
  }
}

test('浅色终端开启最低 4.5 对比度且保留 xterm 默认白字，黑底白字与默认底 ANSI 色均达标', () => {
  const options = withTheme('light', false, () => terminalOptions());
  assert.equal(options.minimumContrastRatio, 4.5);
  assert.equal(options.cursorBlink, true);
  assert.equal(options.theme.white, undefined);
  assert.equal(options.theme.brightWhite, undefined);

  // xterm 5.5.0 defaults for white / brightWhite must stay readable on our ANSI black.
  assert.ok(contrastRatio('#d3d7cf', options.theme.black) >= 4.5);
  assert.ok(contrastRatio('#eeeeec', options.theme.black) >= 4.5);
  assert.ok(contrastRatio(options.theme.foreground, options.theme.background) >= 4.5);
  for (const key of [
    'black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan',
    'brightBlack', 'brightRed', 'brightGreen', 'brightYellow', 'brightBlue', 'brightMagenta', 'brightCyan'
  ]) {
    const ratio = contrastRatio(options.theme[key], options.theme.background);
    assert.ok(ratio >= 4.5, `${key} (${options.theme[key]}) 对比度 ${ratio.toFixed(2)} 低于 4.5`);
  }
});

test('深色终端维持默认 ANSI 调色板并遵循减少动态效果', () => {
  const options = withTheme('dark', true, () => terminalOptions());
  assert.equal(options.minimumContrastRatio, 1);
  assert.equal(options.cursorBlink, false);
  assert.equal(options.theme.black, undefined);
  assert.equal(options.theme.white, undefined);
  assert.ok(contrastRatio(options.theme.foreground, options.theme.background) >= 4.5);
});

export function terminalOptions() {
  const dark = document.documentElement.dataset.theme === 'dark';
  const style = getComputedStyle(document.documentElement);
  const color = name => style.getPropertyValue('--' + name).trim();
  // Keep xterm's dark ANSI palette. The light palette also covers apps that emit bright ANSI codes.
  const ansi = dark ? {} : {
    black: color('terminal-ansi-black'), red: color('terminal-ansi-red'), green: color('terminal-ansi-green'),
    yellow: color('terminal-ansi-yellow'), blue: color('terminal-ansi-blue'), magenta: color('terminal-ansi-magenta'),
    cyan: color('terminal-ansi-cyan'), brightBlack: color('terminal-bright-black'), brightRed: color('terminal-bright-red'),
    brightGreen: color('terminal-bright-green'), brightYellow: color('terminal-ansi-yellow'), brightBlue: color('terminal-bright-blue'),
    brightMagenta: color('terminal-bright-magenta'), brightCyan: color('terminal-bright-cyan')
  };
  return {
    cursorBlink: !matchMedia('(prefers-reduced-motion: reduce)').matches,
    minimumContrastRatio: dark ? 1 : 4.5,
    theme: {
      background: color('terminal'), foreground: color('ink'), cursor: color('terminal-cursor'),
      selectionBackground: color('terminal-selection'), ...ansi
    }
  };
}

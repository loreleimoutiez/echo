// Background and foreground pairs sampled from Randoma11y with WCAG 2.1 contrast ≥ 10:1.
const pairs = {
  slate: ['#172538', '#f2e7e2'],
  midnight: ['#04030d', '#9bb9fe'],
  ember: ['#4e3926', '#ffffff'],
  abyss: ['#100820', '#5cc7ec'],
  forest: ['#183423', '#f7df72'],
  plum: ['#3e0b40', '#cfe2c9'],
  graphite: ['#120f15', '#76d577'],
  ink: ['#000000', '#e7a749'],
  daylight: ['#d4fffe', '#61206e'],
  paper: ['#faf8be', '#01432f'],
  frost: ['#f5fefb', '#223675'],
  dawn: ['#fef5f5', '#551958'],
  linen: ['#c1f7d7', '#183755'],
};

export const themeGroups = {
  'Dark themes': ['slate', 'midnight', 'ember', 'abyss', 'forest', 'plum', 'graphite', 'ink'],
  'Light themes': ['daylight', 'paper', 'frost', 'dawn', 'linen'],
};

export const isAccent = value => /^#[\da-f]{6}$/i.test(value);

export function resolveTheme(name, accent, inverted = false) {
  const pair = Object.hasOwn(pairs, name) ? pairs[name] : pairs.slate;
  const [canvas, text] = inverted ? [pair[1], pair[0]] : pair;
  const panel = mix(canvas, text, 0.09);
  const backgrounds = [canvas, panel];
  const defaultAccent = mix(text, '#009e97', 0.28);
  return {
    canvas, panel, text, inverted,
    muted: readable(mix(text, canvas, 0.22), backgrounds),
    secondary: readable(mix(text, '#7f58ce', 0.26), backgrounds),
    accent: readable(isAccent(accent) ? accent : defaultAccent, backgrounds),
  };
}

// Leave headroom for Blessed's conversion to the terminal's indexed palette.
export function buttonColors(color, canvas) {
  const fg = contrastText(canvas) === '#ffffff' ? '#000000' : '#ffffff';
  return { fg, bg: readable(color, [fg], 13) };
}

export function savedTheme(get) {
  return resolveTheme(get('workspaceTheme'), get('workspaceAccent'), get('workspaceThemeInverted') === 'true');
}

export function tmuxThemeCommands(palette) {
  const selected = buttonColors(palette.accent, palette.canvas);
  const surface = `bg=${palette.panel},fg=${palette.text}`;
  const highlight = `bg=${selected.bg},fg=${selected.fg},bold`;
  return [
    ...['status-style', 'menu-style', 'message-style', 'message-command-style']
      .flatMap(option => ['set-option', '-t', 'echo', option, surface, ';']),
    'set-option', '-t', 'echo', 'menu-selected-style', highlight, ';',
    'set-option', '-w', '-g', 'mode-style', highlight, ';',
    'set-option', '-t', 'echo', 'window-status-current-format', `#[${highlight}] #I:#W `, ';',
    'set-option', '-t', 'echo', '@echo_wave_color', palette.accent,
  ];
}

const channelsOf = color => color.slice(1).match(/../g).map(value => parseInt(value, 16));

function luminance(color) {
  const channels = channelsOf(color).map(value => value / 255)
    .map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  const luminance = 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
  return luminance;
}

export function contrastRatio(first, second) {
  const a = luminance(first);
  const b = luminance(second);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

export function contrastText(color) {
  return contrastRatio(color, '#000000') >= contrastRatio(color, '#ffffff') ? '#000000' : '#ffffff';
}

function mix(from, to, amount) {
  const target = channelsOf(to);
  return '#' + channelsOf(from).map((channel, i) => Math.round(channel + (target[i] - channel) * amount)
    .toString(16).padStart(2, '0')).join('');
}

function readable(color, backgrounds, minimum = 6) {
  const fits = candidate => backgrounds.every(background => contrastRatio(background, candidate) >= minimum);
  if (fits(color)) return color;
  const near = ['#000000', '#ffffff'].sort((a, b) =>
    Math.min(...backgrounds.map(background => contrastRatio(background, b)))
    - Math.min(...backgrounds.map(background => contrastRatio(background, a))))[0];
  for (let step = 1; step <= 20; step++) {
    const candidate = mix(color, near, step / 20);
    if (fits(candidate)) return candidate;
  }
  return near;
}

export function ansiColor(color) {
  return channelsOf(color).join(';');
}

export const themes = Object.fromEntries(Object.keys(pairs).map(name => [name, resolveTheme(name)]));

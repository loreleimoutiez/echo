import colors from 'blessed/lib/colors.js';

// Preset pairs, ordered as background and foreground.
const pairs = {
  raspberry: ['#faface', '#c40c6f'],
  olive: ['#fcfbd5', '#776f1c'],
  sage: ['#d0d4bd', '#1a1207'],
  mint: ['#92ef89', '#29362a'],
  periwinkle: ['#ffffff', '#6e64e9'],
  indigo: ['#281f62', '#daee4b'],
  fern: ['#0d5719', '#faffc4'],
  brick: ['#752b26', '#feff99'],
  teal: ['#1f2221', '#97ffea'],
  amber: ['#241114', '#f5ea32'],
};

export const defaultTheme = 'teal';
export const themeGroups = {
  'Light': ['raspberry', 'olive', 'sage', 'mint', 'periwinkle'],
  'Dark': ['indigo', 'fern', 'brick', 'teal', 'amber'],
};
export const themeLabel = name => name[0].toUpperCase() + name.slice(1);

export const isAccent = value => /^#[\da-f]{6}$/i.test(value);

export function resolveTheme(name, accent, inverted = false) {
  name = Object.hasOwn(pairs, name) ? name : defaultTheme;
  const pair = pairs[name];
  const [canvas, foreground] = inverted ? [pair[1], pair[0]] : pair;
  const tint = mix(canvas, foreground, 0.06);
  const panel = contrastScore(contrastEdge([canvas, tint]), [canvas, tint]) >= 4.5 ? tint : canvas;
  const backgrounds = [canvas, panel];
  const text = readable(foreground, backgrounds, 4.5);
  const defaultAccent = mix(text, '#009e97', 0.28);
  return {
    name, canvas, panel, text, inverted,
    muted: readable(mix(text, canvas, 0.22), backgrounds),
    secondary: readable(mix(text, '#7f58ce', 0.26), backgrounds),
    accent: readable(isAccent(accent) ? accent : defaultAccent, backgrounds),
  };
}

// Leave headroom for Blessed's conversion to the terminal's indexed palette.
export function buttonColors(color, canvas) {
  const fg = contrastText(canvas) === '#ffffff' ? '#000000' : '#ffffff';
  return { fg, bg: readable(color, [fg], 10, 13) };
}

export function savedTheme(get) {
  return resolveTheme(get('workspaceTheme'), get('workspaceAccent'), get('workspaceThemeInverted') === 'true');
}

export function tmuxThemeCommands(palette) {
  const selected = buttonColors(palette.accent, palette.canvas);
  const surface = `bg=${palette.panel},fg=${palette.text}`;
  const terminalStyle = `bg=${palette.canvas},fg=${palette.text}`;
  const highlight = `bg=${selected.bg},fg=${selected.fg},bold`;
  return [
    ...['status-style', 'menu-style', 'message-style', 'message-command-style']
      .flatMap(option => ['set-option', '-t', 'echo', option, surface, ';']),
    'set-option', '-t', 'echo', 'menu-selected-style', highlight, ';',
    ...['window-style', 'window-active-style'].flatMap(option =>
      ['set-option', '-w', '-g', option, terminalStyle, ';']),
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

const indexedHex = color => colors.colors[indexedColor(color)];
const contrastScore = (color, backgrounds) => Math.min(...backgrounds.flatMap(background =>
  [contrastRatio(color, background), contrastRatio(indexedHex(color), background),
    contrastRatio(indexedHex(color), indexedHex(background))]));

function contrastEdge(backgrounds) {
  return contrastScore('#000000', backgrounds) >= contrastScore('#ffffff', backgrounds) ? '#000000' : '#ffffff';
}

function readable(color, backgrounds, minimum = 4.5, headroom = minimum) {
  const fits = candidate => contrastScore(candidate, backgrounds) >= minimum
    && backgrounds.every(background => contrastRatio(background, candidate) >= headroom);
  if (fits(color)) return color;
  const near = contrastEdge(backgrounds);
  for (let step = 1; step <= 20; step++) {
    const candidate = mix(color, near, step / 20);
    if (fits(candidate)) return candidate;
  }
  return near;
}

// Use the fixed part of the xterm palette. The first 16 colors vary by terminal profile.
const indexedPalette = colors.colors.slice(16).map(channelsOf);
const indexedCache = new Map();
export function indexedColor(color) {
  if (indexedCache.has(color)) return indexedCache.get(color);
  const rgb = channelsOf(color);
  let nearest = 16;
  let distance = Infinity;
  for (const [index, candidate] of indexedPalette.entries()) {
    const difference = (rgb[0] - candidate[0]) ** 2 + (rgb[1] - candidate[1]) ** 2 + (rgb[2] - candidate[2]) ** 2;
    if (difference < distance) {
      nearest = index + 16;
      distance = difference;
    }
  }
  if (indexedCache.size >= 1024) indexedCache.clear();
  indexedCache.set(color, nearest);
  return nearest;
}

export const themes = Object.fromEntries(Object.keys(pairs).map(name => [name, resolveTheme(name)]));

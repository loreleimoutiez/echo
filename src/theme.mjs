import colors from 'blessed/lib/colors.js';

// Preset colors sampled from the supplied Randoma11y screenshots, in capture order.
const pairs = {
  honey: ['#713f12', '#fef9c3'],
  lagoon: ['#00f7cf', '#003d36'],
  'electric-blue': ['#002284', '#00ffff'],
  spring: ['#8ae575', '#351226'],
  orchid: ['#891664', '#f5f800'],
  jade: ['#00f56e', '#152d1f'],
  iris: ['#6e60e4', '#f9fff5'],
  wisteria: ['#e5fab7', '#7015be'],
  cranberry: ['#ad001d', '#89ffd1'],
  cobalt: ['#0058b3', '#e2f97a'],
  'sea-glass': ['#a6e1cf', '#002673'],
  ochre: ['#a74300', '#ecf88e'],
  raspberry: ['#d7006f', '#fffdf6'],
  lilac: ['#aa41cd', '#f2fff5'],
  linen: ['#7e7253', '#f8fcf8'],
  meadow: ['#007f17', '#f8fe5b'],
  rosewood: ['#8d5c5e', '#e9fbe9'],
  'slate-blue': ['#5e6d9c', '#fdfaf0'],
  ultraviolet: ['#a722f9', '#ebffff'],
  garnet: ['#6f0700', '#92e9eb'],
  sunflower: ['#19231c', '#f1ce00'],
  lime: ['#8ae700', '#2d0f1c'],
  emerald: ['#300e18', '#00ff8d'],
  aubergine: ['#270047', '#bee3a2'],
  magenta: ['#9e006d', '#d3fb00'],
  echo: ['#17111f', '#f3ecfc'],
};

export const defaultTheme = 'echo';
export const themeLabel = name => name.split('-').map(word => word[0].toUpperCase() + word.slice(1)).join(' ');

export const isAccent = value => /^#[\da-f]{6}$/i.test(value);

export function resolveTheme(name, accent, inverted = false) {
  name = Object.hasOwn(pairs, name) ? name : defaultTheme;
  const pair = pairs[name];
  const [canvas, foreground] = inverted ? [pair[1], pair[0]] : pair;
  const tint = name === defaultTheme && !inverted ? '#211830' : mix(canvas, foreground, 0.06);
  const panel = contrastScore(contrastEdge([canvas, tint]), [canvas, tint]) >= 4.5 ? tint : canvas;
  const backgrounds = [canvas, panel];
  const text = readable(foreground, backgrounds, 4.5);
  const light = contrastText(canvas) === '#000000';
  const themeHue = hue(pair[0]) ?? hue(pair[1]) ?? 0;
  const shade = (offset, saturation = 0.62) => hueColor(themeHue + offset, saturation, light ? 0.32 : 0.76);
  const defaultAccent = name === defaultTheme && !inverted ? '#88f4ce' : shade(25);
  const codeCanvas = mix(canvas, light ? '#ffffff' : '#000000', 0.45);
  const codeColors = [shade(35), shade(155), shade(90), shade(220), shade(0, 0.25)];
  return {
    name, canvas, panel, text, inverted,
    muted: readable(mix(text, canvas, 0.22), backgrounds),
    secondary: readable(name === defaultTheme && !inverted ? '#c3a6ff' : shade(205), backgrounds),
    codeCanvas,
    codeText: readable(text, [codeCanvas]),
    syntax: Object.fromEntries(['keyword', 'string', 'literal', 'symbol', 'comment'].map((kind, index) =>
      [kind, readable(codeColors[index], [codeCanvas])])),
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
  const waiting = '#{?@echo_codex_waiting,#[fg=#201400#,bg=#ffd166#,bold] !#[default],}';
  const notice = '#{?@echo_codex_waiting,' + waiting
    + ',#{?@echo_codex_unread,#[fg=#061d24#,bg=#9de1ed#,bold] •#[default],}}';
  const edge = character => `#{?@echo_tab_outline,#[fg=#{@echo_tab_outline} bg=#17111f]${character}#[default],}`;
  const inactive = edge('│') + notice + ' #I:#W ' + edge('│');
  const activeMarker = '#{?#{==:#{status},3},▸ ,}';
  const active = edge('│') + waiting
    + `#[${highlight}#{?@echo_tab_outline,,#,underscore}] ${activeMarker}[#I:#W] #[default]` + edge('│');

  // Measure the plain title in cells, including the optional Codex badge.
  const plainTitle = `#{?window_active,#{?@echo_codex_waiting, !,} ${activeMarker}[#{window_index}:#{window_name}] ,`
    + '#{?@echo_codex_waiting, !,#{?@echo_codex_unread, •,}} #{window_index}:#{window_name} }';
  const titleCells = `#{w:${plainTitle}}`;
  const emptyTitle = `#{p/${titleCells}/:@echo_blank}`;
  const tabRule = (left, right) => '#{?window_active,#[list=focus],#[list=on]}'
    + '#[range=window|#{window_index}]'
    + `#{?@echo_tab_outline,#[fg=#{@echo_tab_outline} bg=#17111f]${left}#{s/ /─/g:${emptyTitle}}${right}#[default],${emptyTitle}}`
    + '#[norange list=on]#{?window_end_flag,,#{window-status-separator}}';
  const listStart = '#[list=on align=#{status-justify}]#[list=left-marker]<#[list=right-marker]>#[list=on]';
  const listItem = '#[range=window|#{window_index}]#[push-default]';
  const listEnd = '#[pop-default]#[norange list=on default]#{?window_end_flag,,#{window-status-separator}}';
  const middle = listStart + `#{W:${listItem}#{T:window-status-format}${listEnd},`
    + `${listItem}#[list=focus]#{T:window-status-current-format}${listEnd}}`
    + '#[nolist align=right range=right]#{T;=/#{status-right-length}:status-right}';
  const border = (left, right) => listStart + `#{W:${tabRule(left, right)},${tabRule(left, right)}}`
    + '#[nolist align=right]#{p/#{w:#{T;=/#{status-right-length}:status-right}}/:@echo_blank}';
  return [
    ...['status-style', 'menu-style', 'message-style', 'message-command-style']
      .flatMap(option => ['set-option', '-t', 'echo', option, surface, ';']),
    'set-option', '-t', 'echo', 'menu-selected-style', highlight, ';',
    ...['window-style', 'window-active-style'].flatMap(option =>
      ['set-option', '-w', '-g', option, terminalStyle, ';']),
    'set-option', '-w', '-g', 'mode-style', highlight, ';',
    'set-option', '-gw', 'window-status-format', inactive, ';',
    'set-option', '-gw', 'window-status-current-format', active,
    ';', 'set-option', '-g', '@echo_status_middle', middle,
    ';', 'set-option', '-g', '@echo_status_top', border('┌', '┐'),
    ';', 'set-option', '-g', 'status-format[0]', '#{?#{==:#{status},3},#{E:@echo_status_top},#{E:@echo_status_middle}}',
    ';', 'set-option', '-g', 'status-format[1]', '#{E:@echo_status_middle}',
    ';', 'set-option', '-g', 'status-format[2]', border('└', '┘'),
  ];
}

const channelsOf = color => color.slice(1).match(/../g).map(value => parseInt(value, 16));

function hue(color) {
  const [r, g, b] = channelsOf(color);
  if (Math.max(r, g, b) - Math.min(r, g, b) < 12) return undefined;
  return Math.atan2(Math.sqrt(3) * (g - b), 2 * r - g - b) * 180 / Math.PI;
}

function hueColor(hue, saturation, lightness) {
  const component = offset => {
    const position = ((offset + hue / 30) % 12 + 12) % 12;
    const amplitude = saturation * Math.min(lightness, 1 - lightness);
    return Math.round(255 * (lightness - amplitude * Math.max(-1, Math.min(position - 3, 9 - position, 1))))
      .toString(16).padStart(2, '0');
  };
  return '#' + [0, 8, 4].map(component).join('');
}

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

export function mix(from, to, amount) {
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

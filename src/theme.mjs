import colors from 'blessed/lib/colors.js';
import unicode from 'blessed/lib/unicode.js';

// Echo palettes inspired by VS Code workbench and editor color schemes.
const presets = {
  // Canvas, panel, text, accent, secondary, keyword, string, literal, symbol, comment.
  graphite: ['#1b1c20', '#24262a', '#d2d5dd', '#72a9f9', '#c4a4ef', '#80b6f8', '#e4a68c', '#a8d399', '#f0d797', '#92a289'],
  'blue-hour': ['#101a32', '#182744', '#dae7f8', '#86b9ff', '#91e3db', '#c8b3ff', '#faad93', '#edcc87', '#87d8f6', '#a1acc8'],
  'orchard-night': ['#272822', '#313329', '#f4f3e8', '#b6d66b', '#f69fc6', '#f690bd', '#e9dc8a', '#c4a5fa', '#9cdeef', '#a8aa8a'],
  estuary: ['#002d36', '#073944', '#c3d6d5', '#71c3ea', '#79d9be', '#9fa9f3', '#91d1a2', '#eabc77', '#84cadf', '#99b5b7'],
  'violet-ink': ['#221d31', '#2c253e', '#e9e3f3', '#c0a3f6', '#8dd8cb', '#e3a8df', '#b9df9e', '#f3bb91', '#9cccfa', '#b1a3c6'],
  'ember-glow': ['#22171c', '#302128', '#fae4e6', '#f29d9e', '#dca8e9', '#f5a4ba', '#e8d099', '#d9b6fc', '#9ed3d9', '#c1a8ad'],
  'polar-dusk': ['#252d39', '#303c4b', '#e4edf5', '#93c8e9', '#a9d8bd', '#cdb4e3', '#b4d99e', '#ead4a6', '#a1dadc', '#afbcca'],
  'signal-night': ['#101216', '#181e26', '#f4f7fc', '#65d9ff', '#d8b6ff', '#ffa9df', '#8af0b2', '#ffd77d', '#a9c5ff', '#aeb9ca'],
  porcelain: ['#fbfcff', '#edf1f8', '#253040', '#195ead', '#6846a6', '#2447a6', '#9c3c28', '#166852', '#784a12', '#596778'],
  'paper-ink': ['#fffdf7', '#f4efe5', '#302a24', '#265e76', '#784d80', '#6c328f', '#8a411e', '#286846', '#17598f', '#666353'],
  'coastal-day': ['#f1f8fb', '#e1eff5', '#213742', '#006793', '#236c56', '#684082', '#895025', '#226c61', '#135e93', '#4d6873'],
  'orchard-day': ['#f9fbf3', '#eaf2df', '#263321', '#3e661b', '#873f71', '#8b3172', '#576c0e', '#64499b', '#13616f', '#596653'],
  'signal-day': ['#ffffff', '#eceff4', '#171d2a', '#0043ae', '#722f9c', '#5216a0', '#9a2217', '#086644', '#174ca1', '#475561'],
};

export const defaultTheme = 'graphite';
export const themeLabel = name => name.split('-').map(word => word[0].toUpperCase() + word.slice(1)).join(' ');

export function resolveTheme(name, inverted = false) {
  name = Object.hasOwn(presets, name) ? name : defaultTheme;
  const [base, surface, foreground, primary, secondary, keyword, string, literal, symbol, comment] = presets[name];
  const canvas = inverted ? foreground : base;
  const panel = inverted ? mix(canvas, base, 0.06) : surface;
  const backgrounds = [canvas, panel];
  const text = readable(inverted ? base : foreground, backgrounds);
  const light = contrastText(canvas) === '#000000';
  const accentColor = readable(primary, backgrounds);
  const secondaryColor = readable(secondary, backgrounds);
  const codeCanvas = mix(canvas, light ? '#ffffff' : '#000000', 0.24);
  const syntax = Object.fromEntries(Object.entries({ keyword, string, literal, symbol, comment })
    .map(([kind, color]) => [kind, readable(color, [codeCanvas])]));
  const info = readable(symbol, backgrounds);
  const warning = readable(light ? '#926212' : '#e9bd64', backgrounds);
  const success = readable(light ? '#347b4a' : '#8bd5a0', backgrounds);
  const danger = readable(light ? '#aa3e48' : '#f69ca3', backgrounds);
  const temperature = (light ? ['#a4d5b3', '#e5c462', '#ed935e', '#df6170']
    : ['#3b8c64', '#e6bb54', '#df844e', '#ef4659']).map(color => mix(color, canvas, 0.15));
  const ansi = [base, '#e07880', '#7fbb89', '#dcb46c', primary, secondary, symbol, foreground,
    mix(base, foreground, 0.46), danger, success, warning, accentColor, secondaryColor, info, text]
    .map((color, index) => index === 0 || index === 8 ? color : readable(color, backgrounds));
  ansi[0] = light ? text : canvas;
  ansi[7] = light ? readable(mix(text, canvas, 0.34), backgrounds) : text;
  ansi[15] = light ? readable(mix(text, canvas, 0.20), backgrounds) : '#ffffff';
  return {
    name, canvas, panel, text,
    muted: readable(mix(text, canvas, 0.25), backgrounds),
    accent: accentColor, secondary: secondaryColor, info, warning, success, danger, temperature, ansi,
    codeCanvas, codeText: readable(text, [codeCanvas]), syntax,
  };
}

// Leave headroom for Blessed's conversion to the terminal's indexed palette.
export function buttonColors(color, canvas) {
  const fg = contrastText(canvas) === '#ffffff' ? '#000000' : '#ffffff';
  return { fg, bg: readable(color, [fg], 10, 13) };
}

export function needsNativeContrast(screen, preferred, alternate) {
  let defaultForeground = true;
  let background;
  for (const match of screen.matchAll(/\x1b\[([\d;]*)m|([^\x1b]+)/g)) {
    if (match[2]) {
      if (defaultForeground && background && /\S/.test(match[2]) &&
        contrastRatio(preferred, background) < 4.5 && contrastRatio(alternate, background) >= 4.5) return true;
      continue;
    }
    const codes = match[1].split(';').map(Number);
    for (let index = 0; index < codes.length; index++) {
      const code = codes[index];
      if (code === 0 || code === 39) defaultForeground = true;
      if (code === 0 || code === 49 || (code >= 40 && code <= 47) || (code >= 100 && code <= 107)) background = undefined;
      if (code === 38 || (code >= 30 && code <= 37) || (code >= 90 && code <= 97)) defaultForeground = false;
      if (code === 38 || code === 48 || code === 58) {
        const mode = codes[++index];
        if (code === 48) {
          const rgb = codes.slice(index + 1, index + 4);
          background = mode === 2 && rgb.length === 3 && rgb.every(value => value >= 0 && value <= 255)
            ? '#' + rgb.map(value => value.toString(16).padStart(2, '0')).join('') : undefined;
        }
        index += mode === 2 ? 3 : mode === 5 ? 1 : 0;
      }
    }
  }
  return false;
}

export function savedTheme(get) {
  return resolveTheme(get('workspaceTheme'));
}

// Half-blocks render the top and bottom pixel of each terminal cell.
const cupRows = ['........', '...rr...', '..rccr..', '..rccr..', '...rr...', '........'];

export function themeCup(palette) {
  return {
    rows: cupRows,
    rim: contrastText(palette.panel) === '#ffffff' ? '#ffffff' : '#6941a5',
    coffee: mix('#815343', palette.panel, 0.16),
  };
}

function cupPixels(palette, row, availability) {
  const { rim, coffee } = themeCup(palette);
  const pixel = key => key === 'r' ? rim : key === 'c' ? coffee : palette.panel;
  const muted = key => key === '.' ? palette.panel : mix(palette.panel, palette.muted, key === 'r' ? 0.6 : 0.3);
  return Array.from(cupRows[row * 2], (upper, column) => {
    const lower = cupRows[row * 2 + 1][column];
    if (upper === '.' && lower === '.') return ' ';
    const style = availability
      ? `#{?${availability},#[fg=${pixel(upper)}#,bg=${pixel(lower)}],#[fg=${muted(upper)}#,bg=${muted(lower)}]}`
      : `#[fg=${pixel(upper)} bg=${pixel(lower)}]`;
    return style + '▀#[default]';
  }).join('');
}

export function chatTabStatusCommands(tabs, palette) {
  const active = tabs.find(tab => tab.active);
  const visible = tabs.length > 3
    ? tabs.filter((tab, index) => index === 0 || tab === active) : tabs;
  const colors = buttonColors(palette.accent, palette.canvas);
  const rows = [[], [], []];
  for (const tab of visible) {
    // Exclude tmux format markers and control characters from folder labels.
    const name = tab.name.replace(/[^\p{L}\p{N} ._-]/gu, ' ').trim() || 'Chat';
    const letters = Array.from(name);
    const title = ' ' + letters.slice(0, 12).join('') + (letters.length > 12 ? '…' : '') + ' ';
    const style = tab.active ? `#[fg=${colors.fg} bg=${colors.bg} bold]` : '';
    for (let row = 0; row < rows.length; row++) {
      rows[row].push(`#[range=user|${tab.project ? 'echo' : 'general'}${tab.id}]${style}`
        + (row === 1 ? title : ' '.repeat(unicode.strWidth(title))) + '#[norange default]');
    }
  }
  const tabsWidth = visible.length - 1 + rows[1].reduce((total, cell) =>
    total + unicode.strWidth(cell.replace(/#\[[^\]]*\]/g, '')), 0);
  const dockWidth = '#{P:#{?#{m:*ECHO_DOCK_VIEW=1*,#{pane_start_command}},#{pane_width},}}';
  const labelWidth = cupRows[0].length + 7;
  const gap = `#{e|-:${dockWidth},${tabsWidth + labelWidth}}`;
  return rows.flatMap((cells, row) => {
    const range = '#[range=right]';
    const cup = range + cupPixels(palette, row).replaceAll('#[default]', '#[default]' + range) + '#[norange default]';
    const focus = '#{?#{m:*dock attach-session*,#{pane_start_command}},›, }';
    const label = cup + (row === 1 ? focus + ' Echo ' : '       ');
    const aligned = `#[fg=${palette.muted}]│#[default]${label}#{p/${gap}/:@echo_blank}`;
    const prefix = `#{?#{e|>=:${dockWidth},${tabsWidth + labelWidth}},${aligned},${label}}`;
    return ['set-option', '-t', 'echo', `@echo_chat_row_${row}`,
      '#[nolist align=right]' + prefix + cells.join(' '), ';'];
  }).slice(0, -1);
}

export function tmuxThemeCommands(palette) {
  const selected = buttonColors(palette.accent, palette.canvas);
  const surface = `bg=${palette.panel},fg=${palette.text}`;
  const terminalStyle = `bg=${palette.canvas},fg=${palette.text}`;
  const highlight = `bg=${selected.bg},fg=${selected.fg},bold`;
  const warning = buttonColors(palette.warning, palette.canvas);
  const warningBackground = '#edca77';
  const warningForeground = contrastText(warningBackground);
  const waiting = '#{?@echo_codex_waiting, !,}';
  const dot = '#{?@echo_codex_unread, •,}';
  const normalBackground = `#{?window_active,${selected.bg},${palette.panel}}`;
  const tabBackground = `#{?@echo_codex_waiting,${warningBackground},${normalBackground}}`;
  const outlineBackground = `#{?@echo_codex_waiting,${warningBackground},${palette.panel}}`;
  const outlines = [
    ['violet', '#c3a6ff', palette.secondary],
    ['green', '#88f4ce', palette.success],
    ['blue', '#9de1ed', palette.accent],
    ['rose', '#ffacd5', '#e84c63'],
    ['gold', '#ffc79e', palette.warning],
  ];
  const outline = outlines.reduceRight((fallback, [name, legacy, color]) =>
    `#{?#{||:#{==:#{@echo_tab_outline},${name}},#{==:#{@echo_tab_outline},${legacy}}},#{?@echo_codex_waiting,${readable(color, [warningBackground], 3)},${readable(color, [palette.panel], 3)}},${fallback}}`,
  '#{@echo_tab_outline}');
  const edge = character => `#{?@echo_tab_outline,#[fg=${outline} bg=${outlineBackground}]${character}#[default],}`;
  const activeMarker = '▸ ';
  const style = `#{?@echo_codex_waiting,#[fg=${warningForeground} bg=${warningBackground} bold],`
    + '#{?window_active,#[fg=' + selected.fg + ' bg=' + selected.bg + ' bold],#[default]}}';
  const badge = `#{?@echo_codex_waiting,${dot},#{?@echo_codex_unread,#[fg=${palette.info} bold] •#[default],}}`;
  const title = active => waiting + (active ? ' ' + activeMarker + '[#I:#W] ' : badge + ' #I:#W ');
  const inactive = edge('│') + style + title(false) + '#[default]' + edge('│');
  const active = edge('│') + style + title(true) + '#[default]' + edge('│');

  // Measure the plain title including both badges and the optional outline.
  const plainTitle = `#{?window_active,${waiting} ${activeMarker}[#{window_index}:#{window_name}] ,`
    + `${waiting}${dot} #{window_index}:#{window_name} }`;
  const titleCells = `#{w:${plainTitle}}`;
  const emptyTitle = `#{p/${titleCells}/:@echo_blank}`;
  const tabRule = (left, right) => '#{?window_active,#[list=focus],#[list=on]}'
    + '#[range=window|#{window_index}]'
    + `#{?@echo_tab_outline,#[fg=${outline} bg=${outlineBackground}]${left}#{s/ /─/g:${emptyTitle}}${right},`
    + `#[bg=${tabBackground}]${emptyTitle}}#[norange list=on default]`
    + '#{?window_end_flag,,#{window-status-separator}}';
  const morningButton = row => '#[align=left range=left]'
    + cupPixels(palette, row, '#{E:@echo_morning_available}') + '#[norange default]';
  const listStart = '#[list=on align=#{status-justify}]#[list=left-marker]<#[list=right-marker]>#[list=on]';
  const listItem = '#[range=window|#{window_index}]#[push-default]';
  const listEnd = '#[pop-default]#[norange list=on default]#{?window_end_flag,,#{window-status-separator}}';
  const showWorkTab = content => `#{?#{E:@echo_hide_main},,${content}}`;
  const middle = morningButton(1) + listStart
    + `#{W:${showWorkTab(`${listItem}#{T:window-status-format}${listEnd}`)},`
    + `${showWorkTab(`${listItem}#[list=focus]#{T:window-status-current-format}${listEnd}`)}}`
    + '#{E:@echo_chat_row_1}';
  const border = (left, right, row) => {
    const rule = showWorkTab(tabRule(left, right));
    return morningButton(row) + listStart + `#{W:${rule},${rule}}#{E:@echo_chat_row_${row}}`;
  };
  return [
    ...['status-style', 'menu-style', 'popup-style', 'message-style', 'message-command-style']
      .flatMap(option => ['set-option', '-t', 'echo', option, surface, ';']),
    'set-option', '-t', 'echo', 'menu-selected-style', highlight, ';',
    ...['menu-border-style', 'popup-border-style'].flatMap(option =>
      ['set-option', '-t', 'echo', option, `bg=${palette.panel},fg=${palette.muted}`, ';']),
    ...['mode-style', 'copy-mode-current-match-style', 'copy-mode-mark-style'].flatMap(option =>
      ['set-option', '-gw', option, highlight, ';']),
    'set-option', '-gw', 'copy-mode-match-style', `bg=${warning.bg},fg=${warning.fg}`, ';',
    'set-option', '-gw', 'clock-mode-colour', palette.accent, ';',
    'set-option', '-gw', 'cursor-colour', palette.accent, ';',
    ...palette.ansi.flatMap((color, index) =>
      ['set-option', '-gw', `pane-colours[${index}]`, color, ';']),
    ...['window-style', 'window-active-style'].flatMap(option =>
      ['set-option', '-w', '-g', option, terminalStyle, ';']),
    'set-option', '-gw', 'pane-border-style', `fg=${palette.muted}`, ';',
    'set-option', '-gw', 'pane-active-border-style', `fg=${palette.muted}`, ';',
    'set-option', '-gw', 'pane-border-indicators', 'arrows', ';',
    'set-option', '-gw', 'window-status-format', inactive, ';',
    'set-option', '-gw', 'window-status-current-format', active,
    ';', 'set-option', '-gu', '@echo_status_middle',
    ';', 'set-option', '-gu', '@echo_status_top',
    ';', 'set-option', '-g', 'status-format[0]', border('┌', '┐', 0),
    ';', 'set-option', '-g', 'status-format[1]', middle,
    ';', 'set-option', '-g', 'status-format[2]', border('└', '┘', 2),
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

export const themes = Object.fromEntries(Object.keys(presets).map(name => [name, resolveTheme(name)]));

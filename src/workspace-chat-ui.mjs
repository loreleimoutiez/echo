import blessed from 'blessed';
import terminalColors from 'blessed/lib/colors.js';
import { rippleHeight, rippleWidth, voiceRipple } from './voice-ripple.mjs';
import { highlightCodeBlocks } from './code-highlight.mjs';
import { terminalPaste } from './terminal-paste.mjs';
import { systemDashboard, temperatureBackground } from './system-info.mjs';
import { buttonColors, contrastText, defaultTheme, indexedColor, themeLabel, themes } from './theme.mjs';
import { maxVoiceVolume, resetInstruction, resetWarning } from './workspace-controls.mjs';

const { canvas: defaultCanvas, panel, text, accent: mint, secondary: blue, muted } = themes[defaultTheme];
const clean = value => String(value).toWellFormed()
  .replace(/\r\n?/g, '\n').replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '');
const width = blessed.unicode.strWidth;
const segmenter = new Intl.Segmenter();

function editText(value, cursor, ch, key, limit) {
  const segments = segmenter.segment(value);
  const previous = cursor ? segments.containing(cursor - 1).index : 0;
  const next = cursor + (segments.containing(cursor)?.segment.length ?? 0);
  switch (key.full) {
    case 'left': return [value, previous];
    case 'right': return [value, next];
    case 'home':
    case 'C-a': return [value, 0];
    case 'end':
    case 'C-e': return [value, value.length];
    case 'backspace': return [value.slice(0, previous) + value.slice(cursor), previous];
    case 'delete': return [value.slice(0, cursor) + value.slice(next), cursor];
    case 'C-u': return [value.slice(cursor), 0];
    default:
      if (key.ctrl || key.meta || !ch || value.length + ch.length > limit || ch !== clean(ch) || /[\n\t]/.test(ch)) return;
      value = value.slice(0, cursor) + ch + value.slice(cursor);
      cursor += ch.length;
      const segment = segmenter.segment(value).containing(cursor);
      if (segment && segment.index < cursor) cursor = segment.index + segment.segment.length;
      return [value, cursor];
  }
}

function inputLine(value, cursor, cells) {
  const visible = value.replaceAll('\n', '↵').replaceAll('\t', ' ');
  const segments = segmenter.segment(visible);
  const next = segments.containing(cursor)?.segment ?? ' ';
  const cursorCells = Math.max(1, width(next));
  let start = cursor;
  let used = cursorCells;
  while (start > 0) {
    const { segment, index } = segments.containing(start - 1);
    used += width(segment);
    if (used > cells) break;
    start = index;
  }
  return visible.slice(start, cursor) + '\x1b[7m' + (cursorCells > cells ? ' ' : next)
    + '\x1b[27m' + visible.slice(cursor + next.length);
}

function highlightTemperatures(text, palette) {
  return text.replace(/\b((CPU|GPU)(?: temperature:)? )((-?\d+)°C?)(?=\s|$)/g,
    (match, label, component, reading, degrees) => {
      const background = temperatureBackground(component, Number(degrees), palette.temperature);
      if (!background) return match;
      const foreground = contrastText(terminalColors.colors[indexedColor(background)]);
      return `${label}\x1b[1;38;5;${indexedColor(foreground)};48;5;${indexedColor(background)}m${reading}\x1b[0m`;
    });
}

const settingsDescriptions = {
  Personality: 'Choose how Echo speaks and works with you.',
  Memory: 'Review what Echo remembers and decide how new memories are saved.',
  Lorebooks: 'Import and organize reference material Echo can use when it is relevant.',
  Theme: 'Change the terminal colors or invert the current theme.',
  Voice: 'Control spoken replies, the startup greeting, volume and the Codex completion sound.',
  reset: 'Clear chat history while keeping memories and settings.',
  'Discord activity': 'Choose whether to display Echo activity in Discord.',
  Display: 'Choose what appears below the chat.',
  'display-system': 'Show disk, memory and temperatures in the chat footer.',
  'display-quotas': 'Show Codex, OpenRouter and ElevenLabs usage in the chat footer.',
  'display-shortcuts': 'Show keyboard shortcuts below the chat composer.',
  'display-playback': 'Show clickable voice controls. F7 and F8 still control playback when hidden.',
  'display-status': 'Show Ready while Echo is idle. Messages that need attention are always visible.',
};

const settingsMenus = {
  Settings: [
    ['Personality', 'Personality'],
    ['Memory', 'Memory'],
    ['Lorebooks', 'Lorebooks'],
    ['Theme', 'Theme'],
    ['Voice', 'Voice'],
    ['Reset conversations', 'reset'],
    ['Discord activity', 'Discord activity'],
    ['Display', 'Display'],
  ],
  Display: [
    ['System summary', 'display-system'],
    ['Usage quotas', 'display-quotas'],
    ['Keyboard shortcuts', 'display-shortcuts'],
    ['Voice playback controls', 'display-playback'],
    ['Idle status', 'display-status'],
  ],
  'Discord activity': [
    ['View current activity', 'discord'],
    ['Working with Echo', 'discord', undefined, 'work'],
    ['Working with Echo · Lo-fi', 'discord', undefined, 'lofi'],
    ['Share assigned issue numbers', 'discord-issues', undefined, 'on'],
    ['Hide assigned issue numbers', 'discord-issues', undefined, 'off'],
    ['Turn off activity', 'discord', undefined, 'off'],
  ],
  Theme: [
    ...Object.keys(themes).map(name => [themeLabel(name), 'theme', undefined, name]),
  ],
  Personality: [
    ['View persona', 'identity'],
    ['Set persona', 'identity', 'Working style instructions'],
    ['Preview import', 'persona-import', 'Path to a Markdown or JSON persona'],
    ['Activate preview', 'persona-activate'],
    ['Export JSON', 'persona-export', 'New .json file path'],
  ],
  Voice: [
    ['Toggle voice playback', 'voice-playback'],
    ['Toggle Codex completion chime', 'codex-chime'],
    ['Playback volume', 'Playback volume'],
    ['Startup greeting', 'welcome-voice'],
    ['Generate ElevenLabs greeting', 'welcome-generate'],
    ['View voice ID', 'voice-id'],
    ['Set voice ID', 'voice-id', 'ElevenLabs voice ID'],
  ],
  'Playback volume': [
    ['View current volume', 'volume'],
    ['Mute', 'volume', undefined, '0'],
    ['25%', 'volume', undefined, '25'],
    ['50%', 'volume', undefined, '50'],
    ['75%', 'volume', undefined, '75'],
    ['100%', 'volume', undefined, '100'],
    ['150%', 'volume', undefined, '150'],
    ['200%', 'volume', undefined, '200'],
    ['250%', 'volume', undefined, '250'],
    [`${maxVoiceVolume}%`, 'volume', undefined, String(maxVoiceVolume)],
    ['Custom volume', 'volume', `Enter a volume from 0 to ${maxVoiceVolume}.`],
  ],
  Memory: [
    ['Review memories', 'Review memories'],
    ['Context used', 'Context used'],
    ['Memory saving', 'Memory saving'],
    ['Add project memory', 'remember', 'Memory text for this project'],
    ['Add personal memory', 'personal', 'Memory text for all projects'],
  ],
  'Memory saving': [
    ['View current mode', 'memory-mode'],
    ['Save automatically', 'memory-mode', undefined, 'auto'],
    ['Review before saving', 'memory-mode', undefined, 'review'],
  ],
  Lorebooks: [
    ['Review lorebooks', 'lorebooks'],
    ['Preview import', 'lorebook-import', 'Path to a JSON lorebook'],
    ['Activate preview', 'lorebook-activate'],
    ['Export JSON', 'lorebook-export', 'Book ID followed by a new .json file path'],
    ['Edit book', 'lorebook-edit', 'Book ID, scope (personal or project), then title'],
    ['Edit entry', 'lore-entry-edit', 'Entry ID followed by JSON with title, text and keywords'],
    ['Remove book', 'lorebook-remove', 'Book ID to remove, including its entries'],
    ['Remove entry', 'lore-entry-remove', 'Entry ID to remove'],
  ],
};

export function createWorkspaceChatUI({ cwd, messages, commands, interrupt, shutdown, requestClose, voice, copyText, playbackState, canPlay, voiceButton, dailyRecap, documentLabel, launch, chatTabs, selectChat, workspaceTabs, tabAction, favoritePaths, toggleFavorite, favoriteSessions, workspacePresets, saveWorkspacePreset, removeWorkspacePreset, saveSessionFavorite, removeSessionFavorite, openSessionFavorite, reset, settings, overview, theme, workspaceBackground, memories, contextUsed, watchTabs, watchPreview, watchPrepare, watchPaste, watchSummary, watchHasRequest, watchAttach, watchPending, watchClear, welcomeGenerate }) {
  const input = process.stdin;
  const previousListeners = new Set(input.listeners('data'));
  const screen = blessed.screen({ input, fullUnicode: true, resizeTimeout: 0 });
  const [resizeScreen] = screen.program.listeners('resize');
  const box = options => blessed.box({
    parent: screen, left: 0, right: 0, tags: false, style: { bg: defaultCanvas, fg: text }, ...options,
  });
  const scrollable = {
    scrollable: true, alwaysScroll: true,
    scrollbar: { ch: '│', style: { fg: muted, bg: defaultCanvas } },
  };
  const canvas = box({ top: 0, bottom: 0 });
  const headerBackground = box({ top: 0, height: 3 });
  const header = box({
    top: 0, height: 1, wrap: false, style: { fg: mint, bg: panel, bold: true },
    content: ' Echo  ·  ' + clean(cwd).replace(/[\n\t]/g, ' '),
  });
  const workspace = box({
    valign: 'middle',
    top: 0, left: '100%-11', width: 11, right: undefined, height: 1,
    content: ' Workspace ', style: { fg: defaultCanvas, bg: mint, bold: true },
  });
  const settingsButton = box({
    valign: 'middle',
    top: 0, left: '100%-23', width: 10, right: undefined, height: 1, wrap: false,
    content: ' Settings ', style: { fg: defaultCanvas, bg: blue, bold: true },
  });
  const conversationBar = box({ top: 1, height: 1, wrap: false });
  let conversationHits = [];

  function drawConversationBar(columns) {
    const tabs = chatTabs?.() ?? [];
    const active = Math.max(0, tabs.findIndex(tab => tab.active));
    const maxLabel = Math.max(1, Math.min(20, columns - 14));
    const labels = tabs.map(tab => {
      const name = clean(tab.name).replace(/\s+/g, ' ');
      if (width(name) <= maxLabel) return ' ' + name + ' ';
      let label = '';
      for (const { segment } of segmenter.segment(name)) {
        if (width(label + segment) >= maxLabel) break;
        label += segment;
      }
      return ' ' + label + '… ';
    });
    let start = active || 1;
    let used = width(labels[0] ?? '') + 1 + (active ? width(labels[active]) + 1 : 0);
    while (start > 1 && used + width(labels[start - 1]) + 1 <= columns) {
      used += width(labels[--start]) + 1;
    }
    const selected = buttonColors(palette.accent, palette.canvas);
    const activeStyle = `\x1b[1;38;5;${indexedColor(selected.fg)};48;5;${indexedColor(selected.bg)}m`;
    conversationHits = [];
    let content = '';
    let left = 0;
    for (const index of [0, ...tabs.slice(start).map((_, index) => index + start)]) {
      const label = labels[index];
      const right = left + width(label);
      if (right > columns) break;
      conversationHits.push({ left, right, id: tabs[index].id });
      content += (tabs[index].active ? activeStyle + label + '\x1b[0m' : label) + ' ';
      left = right + 1;
    }
    conversationBar.style.bg = indexedColor(palette.panel);
    conversationBar.style.fg = indexedColor(palette.text);
    conversationBar.setContent(content);
  }

  const overviewBar = box({
    top: 1, height: 1, wrap: false, style: { fg: muted, bg: defaultCanvas },
  });
  const quotaBar = box({ bottom: 0, height: 1, wrap: false });
  const transcript = box({ top: 2, bottom: 4, left: 2, right: 1, ...scrollable });
  const ripple = box({
    hidden: true, bottom: 3, left: 'center', width: rippleWidth, height: rippleHeight, wrap: false,
  });
  const composer = box({ bottom: 2, height: 1, valign: 'middle', wrap: false, style: { fg: text, bg: panel } });
  const status = box({ bottom: 1, height: 1, wrap: false, style: { fg: mint, bg: defaultCanvas } });
  const shortcuts = box({ bottom: 0, height: 1, wrap: false, style: { fg: muted, bg: defaultCanvas } });
  const help = box({
    hidden: true, top: 'center', left: 'center', width: '85%', height: '85%',
    border: 'line', label: ' Echo help ', ...scrollable,
    style: { fg: text, bg: panel, border: { fg: blue } },
    content: [
      'Escape closes help · ↑/↓ or PgUp/PgDn scroll',
      'Menus: ↑/↓ or Tab moves · Enter selects · Esc goes back',
      'Fields: ←/→, Home/End, Backspace and Delete edit at the cursor',
      'F5 Workspace · F6 Settings · F7 Play/Pause · F8 Stop',
      'F9/F10 Chat tabs · F11 Codex recap · F12 Select text',
      '',
      commands,
      '',
      'Ctrl-b then o changes focus · < or > opens tab actions',
      'Ctrl-b then Shift-R opens Daily',
      'Work tab details: K Close · P Save favorite · W Watch',
      'Memory review: A Approve · E Edit · R Reject or remove',
      'Watch preview: Enter attaches · E edits · Esc goes back',
      'Ctrl-R Retry · Alt-E Edit failed message',
      'Keyboard copy: arrows move · Space starts selection · Enter copies',
    ].join('\n'),
  });

  const control = box({ hidden: true, top: 1, bottom: 0, ...scrollable,
    style: { fg: text, bg: panel },
  });
  const workspaceDetail = box({
    hidden: true, top: 1, bottom: 1,
    border: { type: 'line', top: false, right: false, bottom: false },
    padding: { left: 1, right: 1 },
    style: { fg: text, bg: panel, border: { fg: blue } },
  });
  const controlField = box({ hidden: true, bottom: 1, height: 1, wrap: false,
    style: { fg: defaultCanvas, bg: blue },
  });
  const cancel = box({ hidden: true, bottom: 0, height: 1, wrap: false,
    content: ' Escape / Cancel', style: { fg: text, bg: panel },
  });
  const actions = [
    ['New Echo tab', 'assistant'], ['Shell', 'shell'], ['Favorites', 'session-favorites'],
    ['System', 'system'], ['Echo Remote', 'remote'], ['Revoke Remote access', 'remote-revoke'],
    ['Project report', 'project-report'], ['Watch', 'watch'],
  ];
  let dialog;
  let recapController;
  let watchItems;
  const dailySelection = new Set();
  let watchTab;
  let watchPreviewTitle;
  let watchTimer;
  let watchPasteReady = false;
  let watchExcerpt;
  let settingsMenu = 'Settings';
  let selection = 0;
  let settingsPrompt;
  let reviewedMemory;
  let memoryRows = [];
  let memoryMenu;
  let lastContext;
  let settingsResult = false;
  let settingsScroll = 0;
  let settingsFeedback = '';
  let settingsHover;
  let workspaceHover;
  let workspaceItems = [];
  let workspaceRows = [];
  let workspaceSplit = false;
  let tabDetail;
  let tabError = '';
  let field = '';
  let fieldCursor = 0;
  function setField(value) {
    field = value;
    fieldCursor = value.length;
  }
  let launchAction;
  let selectedFavorite;
  let sessionFavorites = [];
  let selectedPreset;
  let selectedFolder;
  let favoriteParent = 'Saved sessions';
  let sessionFavoriteNotice = '';
  let folderFavorites = [];
  let favoriteIndex = -1;
  let favoriteOffset = 0;
  let directoryNotice = '';

  const helpBorder = help.border;
  const entries = messages.slice(-60).map(({ role, text }) => ({ role, text }));
  let draft = '';
  let hasTranscript = false;
  let cursor = 0;
  let message;
  let receive;
  let busy = false;
  let failedTurn;
  const recoveryButtons = ' [ Retry ] [ Edit message ]  Ctrl-R Retry · Alt-E Edit';
  let activity = 'Ready';
  let playing = false;
  let rippleStarted = 0;
  let rippleTimer;
  let voiceActivity = '';
  let closed = false;
  let suspended = false;
  let following = true;
  let pendingDraw;
  let currentOverview = overview?.();
  let palette = theme?.() ?? themes[defaultTheme];
  let hovered;
  let pressed;
  let clickTimer;

  function buttonStyle(button, name) {
    const watchOpen = name === 'settings' && ['Watch', 'Watch tab'].includes(settingsMenu);
    const active = pressed === name || (dialog === name && !watchOpen);
    const hover = hovered === name && !active;
    const { fg, bg } = buttonColors(palette.accent, palette.canvas);
    button.style.fg = indexedColor(active ? fg : hover ? palette.accent : palette.text);
    button.style.bg = indexedColor(active ? bg : palette.panel);
  }

  function applyTheme() {
    for (const widget of [canvas, transcript, ripple, status, shortcuts, overviewBar, quotaBar]) widget.style.bg = workspaceBackground ? 'default' : indexedColor(palette.canvas);
    for (const widget of [headerBackground, header, composer, help, control, cancel]) widget.style.bg = indexedColor(palette.panel);
    for (const widget of [canvas, transcript, composer, help, control, cancel]) widget.style.fg = indexedColor(palette.text);
    header.style.fg = status.style.fg = indexedColor(palette.accent);
    shortcuts.style.fg = indexedColor(palette.muted);
    quotaBar.style.fg = overviewBar.style.fg = indexedColor(palette.text);
    help.style.border.fg = indexedColor(palette.secondary);
    workspaceDetail.style.border.fg = indexedColor(palette.muted);
    workspaceDetail.style.bg = indexedColor(palette.panel);
    workspaceDetail.style.fg = control.style.fg = cancel.style.fg = indexedColor(palette.text);
    for (const widget of [transcript, help, control]) {
      widget.style.scrollbar.fg = indexedColor(palette.muted);
      widget.style.scrollbar.bg = widget.style.bg;
    }
    const { fg, bg } = buttonColors(palette.secondary, palette.canvas);
    const controlColors = { fg: indexedColor(fg), bg: indexedColor(bg) };
    Object.assign(controlField.style, controlColors);
    buttonStyle(workspace, 'workspace');
    buttonStyle(settingsButton, 'settings');
    if (hovered === 'system' || pressed === 'system') {
      Object.assign(overviewBar.style, controlColors);
    }
  }

  function favoriteItem(item) {
    return [
      clean(item.name).replace(/\s+/g, ' ') + ' · ' + clean(item.directory).replace(/\s+/g, ' '),
      'favorite-details', undefined, item,
    ];
  }

  function settingsItems() {
    if (settingsMenu === 'Favorites') return [
      ['Add folder favorite', 'add-folder-favorite', 'Type or paste a folder path, then press Enter.'],
      ['Saved folders', 'Saved folders'],
      ['Saved sessions', 'Saved sessions'],
      ['Saved workspaces', 'Saved workspaces'],
    ];
    if (settingsMenu === 'Saved folders') {
      const paths = favoritePaths();
      return paths.length ? paths.map(folder => [clean(folder), 'folder-details', undefined, folder])
        : [['No saved folders.']];
    }
    if (settingsMenu === 'Folder details') return [
      [clean(selectedFolder)],
      ['Open Shell here', 'favorite-shell'],
      ['Open Echo here', 'favorite-echo'],
      ['Remove folder favorite', 'favorite-remove-folder'],
    ];
    if (settingsMenu === 'Saved sessions') return sessionFavorites.length ? sessionFavorites.map(favoriteItem)
      : [['No saved sessions. Right-click a tab to save it.']];
    if (settingsMenu === 'Saved workspaces') return [
      ['Save current workspace', 'save-workspace', 'Enter a name for this group of tabs.'],
      ...workspacePresets().map(preset => [clean(preset.name), 'preset-details', undefined, preset]),
    ];
    if (settingsMenu === 'Workspace preset') return [
      ['Open whole workspace', 'open-preset'],
      ...selectedPreset.tabs.map(favoriteItem),
      ['Remove saved workspace', 'remove-preset'],
    ];
    if (settingsMenu === 'Favorite details') return [
      ['Open session', 'open-favorite'],
      ...(favoriteParent === 'Saved sessions' ? [['Remove saved session', 'remove-favorite']] : []),
    ];
    if (settingsMenu === 'Watch') return watchItems;
    if (settingsMenu === 'Daily') {
      if (!watchItems.some(([, action]) => action)) return watchItems;
      return [
        [`Run Daily · ${dailySelection.size} selected`, 'daily-run'],
        ...watchItems.map(([label, action, , tab]) => [
          (dailySelection.has(tab.pane) ? '✓ ' : '□ ') + label, action, undefined, tab,
        ]),
      ];
    }
    if (settingsMenu === 'Watch tab') return [
      ['Ask Codex for a summary', 'watch-prepare'],
      ...(watchHasRequest(watchTab.pane) ? [['Check for summary', 'watch-summary']] : []),
      ['Share recent excerpt', 'watch-preview'],
      ['Ask → Paste request → Send'],
      ['Send in Codex. Review here.'],
    ];
    if (settingsMenu === 'Review memories') {
      return memoryRows.length ? memoryRows.map(row => [
        (row.state === 'pending' ? 'Pending' : 'Saved') + ' · ' + row.scope + ' · ' + clean(row.text).replace(/\s+/g, ' '),
        'review-memory', undefined, row,
      ]) : [['No saved or proposed memories.']];
    }
    if (settingsMenu === 'Context used') {
      const items = lastContext.memories.map(row => row.id
        ? ['Memory · ' + row.scope + ' · ' + clean(row.text).replace(/\s+/g, ' '), 'review-memory', undefined, row]
        : ['Removed memory · ' + row.scope]);
      items.push(...lastContext.references.map(row => [
        row.kind + ' · ' + clean(row.title).replace(/\s+/g, ' '), 'read-reference', undefined, row,
      ]));
      if (!lastContext.tracked) items.unshift(['No memory context recorded yet.']);
      return items.length ? items : [['The last reply included no memories or references.']];
    }
    if (settingsMenu === 'Memory details') {
      return [
        ...(reviewedMemory.state === 'pending' ? [['Approve proposal', 'accept']] : []),
        ['Edit memory', 'edit', 'Edit the memory · Ctrl-U clears the field'],
        ['Remove memory', 'forget'],
        ['Read full memory', 'read-memory'],
      ];
    }
    return settingsMenus[settingsMenu];
  }

  function memoryActions() {
    const row = settingsMenu === 'Review memories' && memoryRows[selection];
    if (!row || settingsPrompt || settingsResult) return [];
    return [
      ...(row.state === 'pending' ? [['Approve', 'a', 'accept']] : []),
      ['Edit', 'e', 'edit'],
      [row.state === 'pending' ? 'Reject' : 'Remove', 'r', 'forget'],
    ];
  }

  function memoryActionLabel(label, key) {
    return screen.width >= 55 ? `[ ${label} (${key.toUpperCase()}) ]` : `[${label}]`;
  }

  function reviewMemoryAction(action) {
    reviewedMemory = memoryRows[selection];
    memoryMenu = settingsMenu;
    openSettings('Memory details');
    return chooseSetting(settingsItems().findIndex(([, name]) => name === action));
  }

  function settingLabel([label, action]) {
    if (action?.startsWith('display-')) return label + (showDisplay(action) ? ': on' : ': off');
    return label;
  }

  function menuButton(label, selected, hovered) {
    const { fg, bg } = buttonColors(palette.accent, palette.canvas);
    const selection = `\x1b[1;38;5;${indexedColor(fg)};48;5;${indexedColor(bg)}m`;
    const decoration = selected ? selection : hovered ? `\x1b[1;4;38;5;${indexedColor(palette.accent)}m` : '\x1b[1m';
    return (selected ? '› ' : '  ') + decoration + '[ ' + label + ' ]' + '\x1b[0m';
  }

  function settingButton(item, index, columns) {
    const [, action, , value] = item;
    const active = action === 'theme' && value === palette.name ? '  ✓ Active' : '';
    const label = settingLabel(item);
    let preview = label;
    if (width(label) > columns - 6) {
      preview = '';
      for (const { segment } of segmenter.segment(label)) {
        if (width(preview + segment) > columns - 7) break;
        preview += segment;
      }
      preview += '…';
    }
    if (!action) return '  ' + preview;
    return menuButton(preview, index === selection, index === settingsHover) + active;
  }

  function workspaceDetails(item) {
    const [label, action, tab] = item;
    if (!tab) {
      const description = {
        assistant: 'Open a dedicated Echo conversation in a folder, as a tab in the Echo panel. The desktop shortcut opens or returns to the workspace itself.',
        shell: 'Open a shell in a folder.',
        system: 'See disk space, memory, and temperatures.',
        remote: 'Open the private Tailscale connection and show the phone sign-in details.',
        'project-report': 'Draft a private report from the recent messages in this Echo conversation.',
        watch: 'Share context from a Codex tab with Echo.',
        'remote-revoke': 'Sign out all paired Echo Remote devices and invalidate the current access code.',
        'session-favorites': 'Manage saved folders, sessions, and named workspaces.',
      };
      return clean(label) + '\n\n' + description[action] + '\n\nPress Enter or click the action to open it.';
    }
    return clean(label) + '\n[ Switch ]' + (tab.protected ? '' : '\n[ Close tab ]') + (tab.codex ? '\n[ Watch ]' : '') + '\n[ ☆ Save session ]'
      + '\n\nFolder\n' + clean(tab.directory || 'Unknown')
      + (tab.active ? '\n\nCurrently open' : '') + (tabError ? '\n\n' + clean(tabError) : '');
  }

  function tabHints(tab) {
    return '[ Back ]  Enter Switch' + (tab.protected ? '' : ' · K Close') + ' · P Favorite' + (tab.codex ? ' · W Watch' : '');
  }

  function useTab(action) {
    if (tabDetail.protected && (action === 'close' || action === 'kill')) return;
    if (action === 'watch') {
      watchTab = { pane: tabDetail.pane, label: tabDetail.index + ' · ' + tabDetail.name };
      return openSettings('Watch tab');
    }
    if (action === 'close') return openControl('tab-close');
    if (action === 'favorite') return openControl('favorite-session');
    try {
      tabAction(action, tabDetail.id);
      if (action === 'kill') return openControl('workspace');
      dialog = undefined;
    } catch (error) {
      tabError = error.message;
      dialog = 'tab-detail';
    }
    draw();
  }

  function setControlContent(content, wrap = true) {
    const modeChanged = control.wrap !== wrap;
    control.wrap = wrap;
    // Blessed parses immediately and caches by width and text, independently of wrap.
    if (modeChanged && control.getContent() === content) control.setContent('');
    control.setContent(content);
  }

  function playbackButtons() {
    switch (playbackState?.()) {
      case 'playing': return [['Pause', 'pause'], ['Stop', 'stop']];
      case 'paused': return [['Resume', 'resume'], ['Stop', 'stop']];
      case 'loading': return [['Stop', 'stop']];
      default: return canPlay?.() ? [['Play', 'play']] : [];
    }
  }

  function showDisplay(action) {
    return currentOverview?.display?.[action] ?? ['display-shortcuts', 'display-playback'].includes(action);
  }

  function footerLines(items, columns) {
    const lines = [];
    for (const item of items) {
      const last = lines.at(-1);
      const joined = last ? last + '  ·  ' + item : item;
      if (last && width(joined) <= columns) lines[lines.length - 1] = joined;
      else lines.push(item);
    }
    return lines;
  }

  function draw() {
    if (closed || suspended) return;
    applyTheme();
    const { width: columns, height: rows } = screen;
    header.hidden = rows < 4;
    workspace.hidden = rows < 4 || columns < workspace.width;
    const navWidth = workspace.hidden ? 0 : workspace.width;
    const gap = navWidth && columns >= navWidth + settingsButton.width + 2 ? 2 : 0;
    settingsButton.hidden = !settings || rows < 4 || columns < navWidth + settingsButton.width;
    const settingsOffset = navWidth + gap + settingsButton.width;
    settingsButton.left = '100%-' + settingsOffset;
    header.right = settingsButton.hidden ? navWidth : settingsOffset;
    const chatVisible = !dialog && help.hidden;
    const tallHeader = workspaceBackground && rows >= 12;
    const headerRows = header.hidden ? 0 : tallHeader ? 3 : 1;
    headerBackground.hidden = !tallHeader;
    header.top = tallHeader ? 1 : 0;
    workspace.height = settingsButton.height = headerRows || 1;
    conversationBar.top = headerRows;
    conversationBar.hidden = workspaceBackground || rows < 6 || (chatTabs?.().length ?? 0) <= 1 || !chatVisible;
    if (!conversationBar.hidden) drawConversationBar(columns);
    const folder = clean(cwd).replace(/[\n\t]/g, ' ').split('/').filter(Boolean).at(-1) || '/';
    const chatTitle = workspaceBackground ? '' : folder.toLowerCase() === 'echo' ? 'Echo' : 'Echo  ·  ' + folder;
    const pageTitle = dialog === 'settings' && settingsMenu !== 'Settings' ? settingsMenu : '';
    header.setContent(' ' + (dialog ? pageTitle : chatTitle));

    const attachedFile = documentLabel?.();
    const audioStatus = playbackState?.();
    const buttons = showDisplay('display-playback')
      ? playbackButtons().map(([label]) => `[ ${label} ]`).join(' ') : '';
    const statusText = keyboardCopy ? 'Arrows move · Space starts selection · Enter copies · Esc cancels'
      : audioStatus === 'paused' ? 'Voice paused' : voiceActivity ||
      (audioStatus === 'loading' ? 'Preparing voice…' : playing ? 'Playing voice' : activity);
    const recovery = Boolean(failedTurn && !busy && !voice?.active);
    const showStatus = buttons || statusText !== 'Ready' || showDisplay('display-status') || attachedFile || !following;
    shortcuts.hidden = rows < 3 || (!dialog && help.hidden && !recovery && !showDisplay('display-shortcuts'));
    let footerRows = shortcuts.hidden ? 0 : 1;
    const quotas = (currentOverview?.quotas ?? []).map(clean)
      .filter(label => !/quota (?:unavailable|…)$/.test(label))
      .map(label => label.replace(/ \(account\)$/, ''));
    const quotaLines = footerLines(quotas, columns);
    quotaBar.hidden = !chatVisible || !showDisplay('display-quotas') || !quotaLines.length || rows < 12 || quotaLines.length > 3;
    if (!quotaBar.hidden) {
      quotaBar.bottom = footerRows;
      quotaBar.height = quotaLines.length;
      quotaBar.setContent(quotaLines.join('\n'));
      footerRows += quotaLines.length;
    }
    const metrics = clean(currentOverview?.compact ?? '').split(' · ').filter(Boolean);
    const systemLines = footerLines(metrics, columns);
    overviewBar.hidden = !chatVisible || !showDisplay('display-system') || !systemLines.length || rows < 12 || systemLines.length + footerRows + headerRows > rows - 5;
    if (!overviewBar.hidden) {
      overviewBar.top = rows - footerRows - systemLines.length;
      overviewBar.height = systemLines.length;
      overviewBar.setContent(highlightTemperatures(systemLines.join('\n'), palette));
      footerRows += systemLines.length;
    }
    status.hidden = !chatVisible || rows < 5 || !showStatus;
    status.bottom = footerRows;
    if (!status.hidden) footerRows++;
    composer.bottom = footerRows;
    transcript.top = headerRows + Number(!conversationBar.hidden);
    const spaceAboveFooter = rows - footerRows - transcript.top;
    composer.height = tallHeader && spaceAboveFooter >= headerRows + 3 ? headerRows : 1;
    const composerTop = footerRows + composer.height;
    ripple.hidden = !playing || !chatVisible || rows - composerTop < 15 || columns < rippleWidth + 2;
    ripple.bottom = composerTop;
    transcript.bottom = composerTop + (ripple.hidden ? 0 : rippleHeight);
    if (!ripple.hidden) ripple.setContent(voiceRipple(performance.now() - rippleStarted, palette));
    transcript.hidden = rows <= 2 || !chatVisible;
    composer.hidden = !chatVisible;
    transcript.left = columns >= 30 ? 2 : 0;
    transcript.right = columns >= 30 ? 1 : 0;
    help.border = rows >= 5 && columns >= 16 ? helpBorder : null;
    help.width = columns >= 32 ? '85%' : '100%';
    help.height = rows >= 12 ? '85%' : '100%';

    const prefix = columns >= 10 ? ' You › ' : '';
    composer.setContent(prefix + inputLine(draft, cursor, Math.max(1, columns - width(prefix))));
    status.setContent(' ' + [buttons, statusText === 'Ready' && !showDisplay('display-status') ? '' : statusText]
      .filter(Boolean).join('  ')
      + (attachedFile ? '  ·  PDF: ' + clean(attachedFile).replace(/\s+/g, ' ') : '')
      + (following ? '' : '  ·  Viewing earlier messages'));
    const hints = columns >= 90
      ? ' F1 Help   F2 Mic   F3 Call   F4 Dictate & send   F5 Workspace   F6 Settings'
      : ' F1 Help  F6 Settings  F5 Workspace  F2 Mic  F3 Call  F4 Send';
    shortcuts.setContent(help.hidden
      ? (failedTurn && !busy && !voice?.active ? recoveryButtons : hints)
      : ' Esc Close   ↑/↓ PgUp/PgDn Scroll');
    const inSettings = dialog === 'settings';
    const editing = dialog === 'project-report' || dialog === 'reset' || dialog === 'directory' || dialog === 'favorite-session' || (inSettings && settingsPrompt);
    const menu = inSettings && !settingsPrompt && !settingsResult;
    const workspaceMenu = dialog === 'workspace';
    const tabMenu = dialog === 'tab-detail';
    workspaceSplit = workspaceMenu && columns >= 64;
    const settingDescription = menu ? settingsDescriptions[settingsItems()[selection]?.[1]] : undefined;
    const split = workspaceSplit || (Boolean(settingDescription) && columns >= 64);
    const leftWidth = Math.min(36, Math.floor(columns * 0.46));
    workspaceDetail.hidden = !split;
    workspaceDetail.top = headerRows;
    workspaceDetail.left = leftWidth + 1;
    control.right = split ? columns - leftWidth : 0;
    canvas.style.bg = dialog ? indexedColor(palette.panel) : canvas.style.bg;
    const footer = inSettings || editing || dialog === 'recap' || dialog === 'system' || workspaceMenu || tabMenu || dialog === 'tab-close' || dialog === 'remote-revoke' || dialog === 'watch-preview';
    control.hidden = !dialog;
    control.top = headerRows;
    control.bottom = footer ? Math.min(editing ? 2 : 1, rows - 1) : 0;
    if (workspaceMenu) {
      const capacity = Math.max(1, rows - control.top - control.bottom);
      workspaceRows = [{ title: 'Workspace actions' }, ...actions.map((_, index) => ({ index }))];
      if (workspaceItems.length > actions.length) {
        workspaceRows.push({}, { title: 'Open tabs' }, ...workspaceItems
          .slice(actions.length).map((_, index) => ({ index: actions.length + index })));
      }
      const selectedRow = workspaceRows.findIndex(row => row.index === selection);
      const offset = Math.max(0, selectedRow - capacity + 1, Math.min(selectedRow, control.getScroll()));
      const buttons = workspaceRows.map(({ title, index }) => {
        if (title) return '  \x1b[1m' + title + '\x1b[0m';
        if (index === undefined) return '';
        const [label, , tab] = workspaceItems[index];
        const limit = (workspaceSplit ? leftWidth : columns) - (tab ? 6 : 9);
        let visible = clean(label).replace(/\s+/g, ' ');
        if (width(visible) > limit) visible = Array.from(visible).slice(0, Math.max(1, limit - 1)).join('') + '…';
        return menuButton(visible, index === selection, index === workspaceHover) + (tab ? '' : '  ' + (index + 1));
      });
      setControlContent(buttons.join('\n'), false);
      if (workspaceSplit) workspaceDetail.setContent('Details\n\n' + workspaceDetails(workspaceItems[selection]));
      control.setScroll(offset);
    }
    if (dialog === 'directory') {
      const capacity = Math.max(0, rows - control.top - control.bottom - 4);
      favoriteOffset = Math.max(0, favoriteIndex - capacity + 1, Math.min(favoriteOffset, favoriteIndex));
      const entries = folderFavorites.slice(favoriteOffset, favoriteOffset + capacity).map((folder, index) => {
        const label = clean(folder).replace(/\s/g, ' ');
        const visible = width(label) > columns - 6 ? '…' + label.slice(-Math.max(1, columns - 7)) : label;
        return menuButton(visible, favoriteOffset + index === favoriteIndex, false);
      });
      setControlContent(`Open ${launchAction[1] === 'assistant' ? 'Echo' : launchAction[0]} in which folder?\n`
        + (directoryNotice ? clean(directoryNotice).replace(/\s+/g, ' ') : 'Enter opens the tab. Blank uses current folder.')
        + '\n' + clean(cwd).replace(/\s+/g, ' ') + '\nFavorites' + (entries.length ? '\n' + entries.join('\n') : ''), false);
      control.setScroll(0);
    }
    if (tabMenu) setControlContent(workspaceDetails([tabDetail.index + ' · ' + tabDetail.name, 'tab', tabDetail]));
    if (dialog === 'system' && currentOverview?.info) {
      const offset = control.getScroll();
      const quotas = currentOverview.quotas?.length
        ? '\n\nUsage quotas\n' + currentOverview.quotas.join('\n') : '';
      setControlContent('System\n\n' + highlightTemperatures(systemDashboard(currentOverview.info, columns), palette) + quotas);
      control.setScroll(offset);
    }
    if (menu) {
      const capacity = Math.max(1, rows - control.top - control.bottom);
      const items = settingsItems();
      settingsScroll = Math.max(0, selection - capacity + 1,
        Math.min(selection, settingsScroll, items.length - capacity));
      setControlContent(items.slice(settingsScroll, settingsScroll + capacity).map((item, index) =>
        settingButton(item, index + settingsScroll, split ? leftWidth : columns)).join('\n'), false);
      if (split) workspaceDetail.setContent('Details\n\n' + clean(settingLabel(items[selection])) + '\n\n' + settingDescription);
      control.setScroll(0);
    }
    controlField.hidden = !editing || rows < 2;
    controlField.bottom = rows >= 3 ? 1 : 0;
    controlField.setContent(inputLine(field, fieldCursor, Math.max(1, columns)));
    cancel.hidden = !footer || rows < (editing ? 3 : 2);
    const reviewActions = menu ? memoryActions() : [];
    const reviewHints = reviewActions.map(([label, key]) => memoryActionLabel(label, key)).join(' ');
    cancel.setContent(inSettings
      ? (watchPasteReady ? '[ Back ] [ Paste request ]' : editing ? 'Esc Back · Enter Apply' : menu ? '[ Back ]  ' + (settingsMenu === 'Theme'
        ? (settingsFeedback || themeLabel(palette.name) + ' · Active')
        : ([reviewHints, settingsFeedback].filter(Boolean).join('  ') || (!split && settingDescription) || '↑/↓ · Enter')) : 'Esc Back · ↑/↓ Scroll')
      : dialog === 'recap' ? '[ Cancel ]  Esc'
      : dialog === 'watch-preview' ? '[ Back ] [ Attach ] [ Edit ]'
      : workspaceSplit && workspaceItems[selection]?.[2] ? tabHints(workspaceItems[selection][2])
      : workspaceMenu ? `[ Back ]  ${!workspaceSplit && workspaceItems[selection] && !workspaceItems[selection][2]
        ? workspaceDetails(workspaceItems[selection]).split('\n\n')[1] : `↑/↓ · Enter · 1–${actions.length}`}`
      : tabMenu ? tabHints(tabDetail)
      : dialog === 'tab-close' ? '[ Back ] [ Confirm close ]'
      : dialog === 'directory' ? '[ Back ] [ ☆ Save/remove folder ]'
      : dialog === 'favorite-session' ? '[ Back ]  Enter saves'
        : dialog === 'system' ? ' Escape / Close' : ' Escape / Cancel');
    if (following && !transcript.hidden) transcript.setScrollPerc(100);
    screen.render();
  }

  function renderEntries() {
    transcript.setContent(entries.map(entry => {
      const role = entry.role === 'user' ? `\x1b[1;38;5;${indexedColor(palette.secondary)}mYou\x1b[0m`
        : entry.role === 'assistant' ? `\x1b[1;38;5;${indexedColor(palette.accent)}mEcho\x1b[0m` : '';
      const text = clean(entry.text);
      return (role ? role + '\n' : '') + (entry.role === 'assistant' ? highlightCodeBlocks(text, palette) : text);
    }).join('\n\n'));
    draw();
  }

  function append(value, role) {
    if (closed) return;
    entries.push({ role, text: value });
    if (entries.length > 200 && following) entries.splice(0, entries.length - 200);
    renderEntries();
  }

  function openControl(kind) {
    help.hide();
    if (kind === 'system') currentOverview = overview?.();
    dialog = kind;
    workspaceHover = undefined;
    if (kind === 'workspace') {
      selection = 0;
      tabError = '';
      let tabs = [];
      try {
        tabs = workspaceTabs();
        if (tabs.some(tab => !tab.protected)) tabs = tabs.filter(tab => !tab.protected);
      } catch { /* The launcher also works without a tab list. */ }
      workspaceItems = [...actions, ...tabs.map(tab => [
        tab.index + ' · ' + tab.name + (tab.active ? '  *' : ''), 'tab', tab,
      ])];
    }
    setField(kind === 'favorite-session' ? tabDetail.session || '' : '');
    sessionFavoriteNotice = '';
    if (kind === 'directory') {
      folderFavorites = favoritePaths();
      favoriteIndex = -1;
      favoriteOffset = 0;
      directoryNotice = '';
    }
    setControlContent(kind === 'reset' ? resetWarning + '\n\n' + resetInstruction
      : kind === 'favorite-session' ? favoritePrompt()
      : kind === 'project-report' ? 'Project report\n\nSource: recent messages in this Echo conversation. Enter an optional focus, then press Enter. To use one Codex tab, type /codex-report <tab number>.'
      : kind === 'remote-revoke' ? 'Sign out all Echo Remote devices?\n\nPress Enter to confirm or Esc to go back.'
      : kind === 'tab-close' ? 'Close tab ' + clean(tabDetail.name) + '? Its running processes will stop.\n\nPress Enter to confirm.'
        : kind === 'system' ? clean('System\n\n' + (currentOverview?.details ?? 'Unavailable'))
        : '');
    control.setScroll(0);
    draw();
  }

  function startDailyRecap() {
    if (!dailySelection.size) return;
    const panes = [...dailySelection];
    if (recapController || busy || voice?.active) {
      dialog = undefined;
      append(recapController ? 'Daily is already running.' : 'Wait for the current Echo turn to finish.');
      return;
    }
    const controller = new AbortController();
    recapController = controller;
    openControl('recap');
    const progress = (remaining, total) => {
      if (closed || controller.signal.aborted || dialog !== 'recap') return;
      setControlContent(remaining > 0
        ? `Waiting for ${remaining} of ${total} selected Codex tabs…\n\nKeep Echo open until the recap is saved.`
        : 'Preparing the recap…');
      draw();
    };
    setControlContent('Requesting Daily from the selected Codex tabs…');
    draw();
    void dailyRecap(controller.signal, progress, panes).then(text => {
      if (closed || controller.signal.aborted) return;
      if (dialog === 'recap') dialog = undefined;
      append(text, 'assistant');
    }, error => {
      if (closed || controller.signal.aborted) return;
      if (dialog === 'recap') dialog = undefined;
      append(error.message);
    }).finally(() => {
      if (recapController === controller) recapController = undefined;
    });
  }

  function chooseAction(index) {
    const item = workspaceItems[index];
    if (!item) return;
    const [, action, tab] = item;
    if (tab) {
      selection = index;
      tabDetail = tab;
      if (workspaceSplit) return draw();
      return openControl('tab-detail');
    }
    if (action === 'watch') return openSettings('Watch');
    if (action === 'remote') return launch('remote', cwd);
    if (action === 'remote-revoke') return openControl(action);
    if (action === 'project-report') {
      if (!busy && !voice?.active) return openControl(action);
      return;
    }
    if (action === 'system') return openControl(action);
    if (action === 'session-favorites') return openSettings('Favorites');
    launchAction = item;
    openControl('directory');
  }

  function openSettings(menu = 'Settings', index = 0) {
    clearTimeout(watchTimer);
    watchPasteReady = false;
    help.hide();
    dialog = 'settings';
    settingsMenu = menu;
    if (menu === 'Saved sessions') sessionFavorites = favoriteSessions();
    if (menu === 'Watch' || menu === 'Daily') {
      try {
        watchItems = watchTabs().map(tab => [clean(tab.label), menu === 'Daily' ? 'daily-tab' : 'watch-tab', undefined, tab]);
        if (!watchItems.length) watchItems = [['No Codex tabs are open.']];
      } catch (error) {
        watchItems = [[clean(error.message).replace(/\s+/g, ' ')]];
      }
      if (menu === 'Daily') {
        dailySelection.clear();
        if (watchItems.some(([, action]) => action)) index = 1;
      }
      if (menu === 'Watch' && watchPending()) watchItems.push(['Remove attached excerpt', 'watch-clear']);
    }
    if (menu === 'Context used') lastContext = contextUsed();
    if (menu === 'Review memories') {
      memoryRows = memories().sort((a, b) => Number(b.state === 'pending') - Number(a.state === 'pending'));
    }
    selection = index;
    settingsPrompt = undefined;
    settingsResult = false;
    settingsScroll = 0;
    settingsFeedback = '';
    settingsHover = undefined;
    setField('');
    control.setScroll(0);
    draw();
  }

  function runSettings(name, value) {
    const lines = [];
    let succeeded = false;
    try {
      settings(name, value, line => lines.push(line));
      palette = theme?.() ?? themes[defaultTheme];
      currentOverview = overview?.();
      succeeded = true;
    } catch (error) {
      lines.push(error.message);
    }
    if (dialog !== 'settings') return;
    settingsPrompt = undefined;
    if (succeeded && settingsMenu === 'Memory details') {
      openSettings(memoryMenu);
      settingsFeedback = lines.join(' ');
      return draw();
    }
    if (succeeded && settingsMenu === 'Theme') {
      settingsFeedback = 'Applied: ' + themeLabel(palette.name);
      return renderEntries();
    }
    settingsResult = true;
    setControlContent(clean(lines.join('\n\n')));
    control.setScroll(0);
    renderEntries();
  }

  function chooseSetting(index) {
    const action = settingsItems()[index];
    if (!action) return;
    selection = index;
    const [, name, guidance, value] = action;
    if (!name) return;
    if (name === 'reset') return openControl('reset');
    if (name === 'Review memories' || name === 'Context used') return openSettings(name);
    if (['Saved folders', 'Saved sessions', 'Saved workspaces'].includes(name)) return openSettings(name);
    if (name === 'folder-details') {
      selectedFolder = value;
      return openSettings('Folder details');
    }
    if (name === 'favorite-remove-folder') {
      toggleFavorite(selectedFolder);
      return openSettings('Saved folders');
    }
    if (name === 'favorite-shell' || name === 'favorite-echo') {
      try { launch(name === 'favorite-shell' ? 'shell' : 'assistant', selectedFolder); }
      catch (error) { append(error.message); }
      return;
    }
    if (name === 'preset-details') {
      selectedPreset = value;
      return openSettings('Workspace preset');
    }
    if (name === 'remove-preset') {
      removeWorkspacePreset(selectedPreset.name);
      return openSettings('Saved workspaces');
    }
    if (name === 'favorite-details') {
      selectedFavorite = value;
      favoriteParent = settingsMenu;
      return openSettings('Favorite details');
    }
    if (name === 'open-favorite' || name === 'open-preset') {
      const failed = [];
      const paired = new Set();
      for (const item of name === 'open-favorite' ? [selectedFavorite] : selectedPreset.tabs) {
        try { openSessionFavorite(item, paired); } catch (error) { failed.push(item.name + ': ' + error.message); }
      }
      dialog = undefined;
      append(failed.length ? failed.join('\n') : 'Saved sessions opened.');
      return;
    }
    if (name === 'remove-favorite') {
      removeSessionFavorite(selectedFavorite);
      return openSettings('Saved sessions');
    }
    if (name === 'welcome-generate') {
      settingsResult = true;
      const waiting = 'Generating the ElevenLabs greeting…';
      setControlContent(waiting);
      control.setScroll(0);
      draw();
      const finish = message => {
        if (closed || dialog !== 'settings' || control.getContent() !== waiting) return;
        setControlContent(clean(message));
        draw();
      };
      void welcomeGenerate().then(() => finish('ElevenLabs greeting saved for the next launch.'),
        () => finish('Could not generate the greeting. Check the ElevenLabs key and voice settings.'));
      return;
    }
    if (name === 'watch-clear') {
      watchClear();
      openSettings('Watch');
      settingsFeedback = 'Excerpt removed.';
      return draw();
    }
    if (name === 'daily-tab') {
      if (dailySelection.has(value.pane)) dailySelection.delete(value.pane);
      else dailySelection.add(value.pane);
      return draw();
    }
    if (name === 'daily-run') return startDailyRecap();
    if (name === 'watch-tab') {
      watchTab = value;
      return openSettings('Watch tab');
    }
    if (name === 'watch-prepare' || name === 'watch-summary' || name === 'watch-preview') {
      try {
        if (name === 'watch-prepare') {
          watchPrepare(watchTab.pane);
          settingsResult = true;
          watchPasteReady = true;
          setControlContent('Paste the summary request into the Codex composer when it is empty. Echo then focuses Codex so you can send it.');
          control.setScroll(0);
          return draw();
        } else {
          watchExcerpt = name === 'watch-summary' ? watchSummary(watchTab.pane) : watchPreview(watchTab.pane);
          if (!watchExcerpt) return waitForWatchSummary();
          watchPreviewTitle = name === 'watch-summary' ? 'Codex summary' : 'Codex excerpt';
          return showWatchPreview();
        }
      } catch (error) {
        settingsResult = true;
        setControlContent(clean(error.message));
      }
      control.setScroll(0);
      return draw();
    }
    if (name === 'review-memory') {
      memoryMenu = settingsMenu;
      reviewedMemory = value;
      return openSettings('Memory details');
    }
    if (name === 'read-memory' || name === 'read-reference') {
      settingsResult = true;
      setControlContent(clean(name === 'read-memory' ? reviewedMemory.text : value.title + '\n\n' + value.text));
      control.setScroll(0);
      return draw();
    }
    if (settingsMenu === 'Memory details' && !guidance) return runSettings(name, reviewedMemory.id);
    if (Object.hasOwn(settingsMenus, name)) return openSettings(name);
    if (!guidance) return runSettings(name, value ?? '');
    settingsPrompt = name;
    setField(settingsMenu === 'Memory details' ? clean(reviewedMemory.text) : '');
    setControlContent(guidance);
    control.setScroll(0);
    draw();
  }

  function editField(ch, key, limit) {
    const edited = editText(field, fieldCursor, ch, key, limit);
    if (edited) [field, fieldCursor] = edited;
  }

  function settingsKey(ch, key) {
    if (key.name === 'escape' || key.full === 'C-c') {
      if (settingsPrompt || settingsResult) return openSettings(settingsMenu, selection);
      if (settingsMenu === 'Favorite details') return openSettings(favoriteParent);
      if (settingsMenu === 'Folder details') return openSettings('Saved folders');
      if (settingsMenu === 'Workspace preset') return openSettings('Saved workspaces');
      if (['Saved folders', 'Saved sessions', 'Saved workspaces'].includes(settingsMenu)) return openSettings('Favorites');
      if (settingsMenu === 'Watch' || settingsMenu === 'Daily') {
        dialog = undefined;
        return draw();
      }
      if (settingsMenu === 'Favorites') return openControl('workspace');
      if (settingsMenu === 'Watch tab') return openSettings('Watch');
      if (settingsMenu === 'Display') return openSettings();
      if (settingsMenu === 'Playback volume') return openSettings('Voice');
      if (settingsMenu === 'Memory details') return openSettings(memoryMenu);
      if (['Review memories', 'Context used', 'Memory saving'].includes(settingsMenu)) return openSettings('Memory');
      if (settingsMenu !== 'Settings') return openSettings();
      dialog = undefined;
    } else if (watchPasteReady && key.full === 'enter') {
      try {
        watchPaste(watchTab.pane);
        watchPasteReady = false;
        return waitForWatchSummary();
      } catch (error) {
        setControlContent(clean(error.message));
        return draw();
      }
    } else if (settingsPrompt || settingsResult) {
      const page = Math.max(1, control.height - 1);
      const scroll = { up: -1, down: 1, pageup: -page, pagedown: page }[key.name];
      if (scroll) control.scroll(scroll);
      else if (settingsPrompt && key.full === 'enter' && field.trim()) {
        if (settingsPrompt === 'watch-edit') {
          watchExcerpt = field.trim().slice(0, 2500).toWellFormed();
          settingsPrompt = undefined;
          return showWatchPreview();
        }
        if (settingsPrompt === 'save-workspace') {
          try {
            saveWorkspacePreset(field.trim());
            return openSettings('Saved workspaces');
          } catch (error) {
            setControlContent(clean(error.message));
            return draw();
          }
        }
        if (settingsPrompt === 'add-folder-favorite') {
          try {
            const added = toggleFavorite(field.trim(), true);
            settingsPrompt = undefined;
            settingsResult = true;
            setControlContent(added ? 'Folder added to favorites. Find it when you open a Shell or Echo tab.'
              : 'This folder is already a favorite.');
          } catch (error) {
            setControlContent(clean(error.message));
          }
          return draw();
        }
        return runSettings(settingsPrompt, settingsMenu === 'Memory details'
          ? reviewedMemory.id + ' ' + field.trim() : field.trim());
      } else if (settingsPrompt) editField(ch, key, 32064);
    } else {
      const action = memoryActions().find(([, shortcut]) => shortcut === ch?.toLowerCase());
      if (action) return reviewMemoryAction(action[2]);
      const count = settingsItems().length;
      if (key.full === 'enter') return chooseSetting(selection);
      if (key.name === 'up' || key.full === 'S-tab') selection = (selection + count - 1) % count;
      if (key.name === 'down' || key.full === 'tab') selection = (selection + 1) % count;
    }
    draw();
  }

  function waitForWatchSummary() {
    clearTimeout(watchTimer);
    settingsResult = true;
    setControlContent('Waiting for Codex\n\nSend the pasted request in Codex. '
      + 'The summary will appear here when ready.');
    control.setScroll(0);
    const deadline = Date.now() + 180000;
    function check() {
      if (closed || suspended || dialog !== 'settings' || settingsMenu !== 'Watch tab' || !settingsResult) return;
      try {
        watchExcerpt = watchSummary(watchTab.pane);
        if (watchExcerpt) {
          watchPreviewTitle = 'Codex summary';
          return showWatchPreview();
        }
        if (Date.now() < deadline) {
          watchTimer = setTimeout(check, 1000).unref();
          return;
        }
        setControlContent('Still waiting for Codex. Go back and choose Check for summary when it is ready.');
      } catch (error) {
        setControlContent(clean(error.message));
      }
      control.setScroll(0);
      draw();
    }
    watchTimer = setTimeout(check, 1000).unref();
    draw();
  }

  function showWatchPreview() {
    dialog = 'watch-preview';
    setControlContent(watchPreviewTitle + ' · ' + clean(watchTab.label) + '\n\n' + watchExcerpt);
    control.setScroll(0);
    draw();
  }

  function changeFavorite() {
    try {
      const added = toggleFavorite(field);
      folderFavorites = favoritePaths();
      favoriteIndex = -1;
      favoriteOffset = 0;
      directoryNotice = added ? 'Favorite saved.' : 'Favorite removed.';
    } catch (error) {
      directoryNotice = error.message;
    }
    draw();
  }

  function favoritePrompt() {
    return 'Favorite · ' + clean(tabDetail.name) + '\n' + clean(tabDetail.directory)
      + (tabDetail.codex ? '\nOptional Codex session UUID. Blank opens the resume picker.' : '\nPress Enter to save this tab.')
      + (sessionFavoriteNotice ? '\n\n' + clean(sessionFavoriteNotice) : '');
  }

  function controlKey(ch, key) {
    if (dialog === 'settings') return settingsKey(ch, key);
    if (dialog === 'watch-preview') {
      if (key.name === 'escape' || key.full === 'C-c') return openSettings('Watch tab', selection);
      if (ch === 'e') {
        dialog = 'settings';
        settingsPrompt = 'watch-edit';
        setField(watchExcerpt);
        setControlContent('Edit context · Ctrl-U clears the field · Enter previews the result');
        control.setScroll(0);
        return draw();
      }
      if (key.full === 'enter') {
        watchAttach(watchExcerpt);
        watchExcerpt = undefined;
        dialog = undefined;
        append(watchPreviewTitle + ' attached to your next message.');
        return;
      }
      const page = Math.max(1, control.height - 1);
      const scroll = { up: -1, down: 1, pageup: -page, pagedown: page }[key.name];
      if (scroll) control.scroll(scroll);
      return draw();
    }
    if (key.name === 'escape' || key.full === 'C-c') {
      if (dialog === 'recap') {
        recapController?.abort();
        recapController = undefined;
        dialog = undefined;
        return append('Daily cancelled.');
      }
      if (dialog === 'tab-close' || dialog === 'favorite-session') return openControl('tab-detail');
      if (dialog === 'directory' || dialog === 'tab-detail') return openControl('workspace');
      dialog = undefined;
    } else if (dialog === 'directory' && key.full === 'C-s') {
      return changeFavorite();
    } else if (dialog === 'directory' && ['up', 'down'].includes(key.name)) {
      if (folderFavorites.length) {
        const step = key.name === 'up' ? -1 : 1;
        favoriteIndex = Math.max(0, Math.min(folderFavorites.length - 1, favoriteIndex + step));
        setField(folderFavorites[favoriteIndex]);
        directoryNotice = '';
      }
    } else if (dialog === 'favorite-session' && key.full === 'enter') {
      try {
        saveSessionFavorite(tabDetail, field.trim());
        return openSettings('Saved sessions');
      } catch (error) {
        sessionFavoriteNotice = error.message;
        setControlContent(favoritePrompt());
      }
    } else if (dialog === 'remote-revoke') {
      if (key.full === 'enter') {
        try {
          launch('remote-revoke', cwd);
          setControlContent('Remote access revoked. Restart the Echo Remote tab to pair again.\n\nPress Esc to close.');
          dialog = 'remote-revoked';
        } catch (error) {
          setControlContent(clean(error.message));
        }
      }
    } else if (dialog === 'tab-close') {
      if (key.full === 'enter') return useTab('kill');
    } else if (dialog === 'tab-detail') {
      if (key.full === 'enter') return useTab('switch');
      if (ch === 'k') return useTab('close');
      if (ch === 'p') return useTab('favorite');
      if (ch === 'w' && tabDetail.codex) return useTab('watch');
    } else if (dialog === 'workspace') {
      const tab = workspaceItems[selection]?.[2];
      if (tab && workspaceSplit && (key.full === 'enter' || ch === 'k' || ch === 'p' || (ch === 'w' && tab.codex))) {
        tabDetail = tab;
        return useTab(ch === 'k' ? 'close' : ch === 'p' ? 'favorite' : ch === 'w' ? 'watch' : 'switch');
      }
      if (/^[1-9]$/.test(ch) && Number(ch) <= actions.length) return chooseAction(Number(ch) - 1);
      if (key.full === 'enter') return chooseAction(selection);
      if (key.name === 'up' || key.full === 'S-tab') selection = (selection + workspaceItems.length - 1) % workspaceItems.length;
      if (key.name === 'down' || key.full === 'tab') selection = (selection + 1) % workspaceItems.length;
    } else if (key.name === 'up' || key.name === 'down') {
      control.scroll(key.name === 'up' ? -1 : 1);
    } else if (dialog === 'system') {
      if (key.full === 'enter') dialog = undefined;
    } else if (key.full === 'enter') {
      if (dialog === 'project-report') {
        dialog = undefined;
        if (!busy && !voice?.active) sendEntry({ text: '/project-report ' + field.trim() });
        return draw();
      }
      if (dialog === 'directory') {
        try {
          launch(launchAction[1], field);
          dialog = undefined;
        } catch (error) {
          directoryNotice = error.message;
        }
        return draw();
      }
      const confirmation = field;
      dialog = undefined;
      try {
        if (!reset(confirmation)) activity = 'Reset cancelled.';
      } catch (error) {
        append(error.message);
      }
    } else {
      editField(ch, key, 4096);
    }
    draw();
  }

  screen.enableMouse();
  function targetAt(x, y) {
    if (!dialog && help.hidden && !overviewBar.hidden && y >= overviewBar.top && y < overviewBar.top + overviewBar.height) return 'system';
    if (y >= workspace.height) return;
    if (!workspace.hidden && x >= workspace.aleft) return 'workspace';
    if (!settingsButton.hidden && x >= settingsButton.aleft
      && x < settingsButton.aleft + settingsButton.width) return 'settings';
  }

  function settingAt(x, y) {
    if (dialog !== 'settings' || settingsPrompt || settingsResult || y < control.top
      || y >= screen.height - control.bottom) return undefined;
    if (!workspaceDetail.hidden && x >= workspaceDetail.left) return undefined;
    const index = y - control.top + settingsScroll;
    const item = settingsItems()[index];
    if (item?.[1] && x < width(settingLabel(item)) + 6) return index;
  }

  function actionAt(x, y) {
    if (dialog !== 'workspace' || y < control.top || y >= screen.height - control.bottom) return undefined;
    const row = y - control.top + control.getScroll();
    const index = workspaceRows[row]?.index;
    if (index === undefined) return undefined;
    if (workspaceSplit && x >= workspaceDetail.left - 1) return undefined;
    const action = workspaceItems[index];
    if (action && x < width(action[0]) + 6) return index;
  }

  let dragStart;
  let dragEnd;
  function transcriptBounds() {
    if (dialog || !help.hidden || transcript.hidden || !transcript.lpos) return;
    const { xi, xl, yi, yl, base } = transcript.lpos;
    return { left: xi, right: xl - 2, top: yi, bottom: yl - 1, base };
  }

  function eachSelectedRow(bounds, visit) {
    const before = dragStart.y < dragEnd.y || (dragStart.y === dragEnd.y && dragStart.x <= dragEnd.x);
    const [start, end] = before ? [dragStart, dragEnd] : [dragEnd, dragStart];
    for (let row = start.y; row <= end.y; row++) {
      visit(row, row === start.y ? start.x : bounds.left, row === end.y ? end.x : bounds.right);
    }
  }

  // Blessed's rendered cell grid preserves wide characters and widget boundaries.
  screen.on('render', () => {
    const bounds = transcriptBounds();
    if (!dragStart || !dragEnd || !bounds) return;
    eachSelectedRow(bounds, (row, from, to) => {
      if (row < bounds.top || row > bounds.bottom) return;
      const line = screen.lines[row];
      for (let column = Math.max(from, bounds.left); column <= Math.min(to, bounds.right); column++) {
        line[column][0] ^= 8 << 18; // Blessed's inverse-video attribute bit.
      }
      line.dirty = true;
      screen.draw(row, row);
    });
  });

  function copySelection(bounds) {
    let selected = '';
    let previousLine;
    eachSelectedRow(bounds, (row, from, to) => {
      const line = bounds.base + row - bounds.top;
      const rendered = transcript._clines[line];
      if (rendered === undefined) return;
      const logicalLine = transcript._clines.rtof[line];
      if (previousLine !== undefined && logicalLine !== previousLine) selected += '\n';
      previousLine = logicalLine;
      const columns = width(rendered.replace(/\x1b\[[0-9;]*m|\x03/g, ''));
      const end = Math.min(to + 1, bounds.left + columns);
      if (from < end) {
        selected += screen.lines[row].slice(from, end)
          .map(cell => cell[1]).join('').replaceAll('\x03', '');
      }
    });
    if (selected.trim()) {
      try {
        activity = copyText(selected) ? 'Selection copied to clipboard' : 'Selection copied to tmux buffer';
      } catch (error) {
        activity = error.message;
      }
    }
  }

  function handleSelection(event) {
    if (!copyText) return false;
    if (keyboardCopy) {
      if (event.action !== 'mousedown') return true;
      keyboardCopy = false;
      following = copyFollowing;
      dragStart = dragEnd = undefined;
    }
    const bounds = transcriptBounds();
    const { x, y, action, button } = event;
    const inside = bounds && x >= bounds.left && x <= bounds.right && y >= bounds.top && y <= bounds.bottom;
    const motion = action === 'mousemove' || (event.type === 'sgr' && (event.raw[0] & 32) !== 0);
    if (dragStart && bounds && (motion || action === 'mouseup')) {
      dragEnd = {
        x: Math.max(bounds.left, Math.min(bounds.right, x)),
        y: Math.max(bounds.top, Math.min(bounds.bottom, y)),
      };
      if (action === 'mouseup') {
        if (dragStart.x !== dragEnd.x || dragStart.y !== dragEnd.y) {
          copySelection(bounds);
        }
        dragStart = dragEnd = undefined;
      }
      draw();
      return true;
    }
    if (action === 'mousedown' && button === 'left' && !motion) {
      dragStart = dragEnd = undefined;
      if (inside) {
        dragStart = { x, y };
        return true;
      }
    }
    return false;
  }

  let keyboardCopy = false;
  let keyboardAnchor = false;
  let copyFollowing = false;
  function selectTranscript(key) {
    const bounds = transcriptBounds();
    if (!bounds) {
      if (keyboardCopy) {
        keyboardCopy = false;
        following = copyFollowing;
        dragStart = dragEnd = undefined;
        draw();
      }
      return;
    }
    if (!keyboardCopy) {
      keyboardCopy = true;
      keyboardAnchor = false;
      copyFollowing = following;
      following = false;
      dragStart = dragEnd = { x: bounds.left, y: bounds.top };
    } else if (['escape', 'f12', 'C-c', 'enter'].includes(key.full)) {
      if (key.full === 'enter') copySelection(bounds);
      keyboardCopy = false;
      following = copyFollowing;
      dragStart = dragEnd = undefined;
    } else if (key.full === 'space') {
      keyboardAnchor = true;
      dragStart = dragEnd;
    } else {
      const { x, y } = dragEnd;
      dragEnd = {
        x: key.name === 'home' ? bounds.left : key.name === 'end' ? bounds.right
          : Math.max(bounds.left, Math.min(bounds.right, x + Number(key.name === 'right') - Number(key.name === 'left'))),
        y: Math.max(bounds.top, Math.min(bounds.bottom, y + Number(key.name === 'down') - Number(key.name === 'up'))),
      };
      if (!keyboardAnchor) dragStart = dragEnd;
    }
    draw();
  }

  function scrollView(view, delta) {
    dragStart = dragEnd = undefined;
    view.scroll(delta);
    if (view === transcript) {
      const percent = view.getScrollPerc(true);
      following = percent === -1 || percent >= 100;
    }
    draw();
  }

  function sendEntry(entry) {
    busy = true;
    following = true;
    activity = 'Running command…';
    if (receive) receive(entry);
    else message = entry;
  }

  function recover(action) {
    if (!failedTurn || busy || voice?.active) return false;
    if (action === 'retry') {
      sendEntry({ text: '', retry: true });
    } else if (draft) {
      activity = 'Clear the current draft before editing the failed message.';
    } else {
      draft = failedTurn.text;
      hasTranscript = failedTurn.hasTranscript;
      cursor = draft.length;
      activity = 'Edit the failed message, then press Enter.';
    }
    draw();
    return true;
  }

  function recoverClick(x, y) {
    if (dialog || !help.hidden || y !== shortcuts.atop) return false;
    if (x >= 1 && x <= 9) return recover('retry');
    if (x >= 11 && x < 27) return recover('edit');
    return false;
  }

  screen.on('mouse', event => {
    if (closed || suspended || handleSelection(event)) return;
    const { x, y } = event;
    const target = targetAt(x, y);
    if (event.action === 'mousemove') {
      const previous = hovered;
      hovered = target;
      const previousSetting = settingsHover;
      settingsHover = settingAt(x, y);
      const previousAction = workspaceHover;
      workspaceHover = actionAt(x, y);
      if (previous !== hovered || previousSetting !== settingsHover || previousAction !== workspaceHover) draw();
      return;
    }
    if (event.action === 'wheelup' || event.action === 'wheeldown') {
      const delta = event.action === 'wheelup' ? -1 : 1;
      if (!dialog) {
        const view = help.hidden ? transcript : help;
        if (y >= view.atop && y < view.atop + view.height) scrollView(view, delta * 3);
        return;
      }
      if (dialog === 'settings' && !settingsPrompt && !settingsResult) {
        return settingsKey('', { name: delta < 0 ? 'up' : 'down' });
      }
      if (dialog === 'workspace') return controlKey('', { name: delta < 0 ? 'up' : 'down' });
      control.scroll(delta);
      return draw();
    }
    if (event.action !== 'mousedown' || event.button !== 'left') return;
    if (recoverClick(x, y)) return;
    if (!conversationBar.hidden && y === conversationBar.top) {
      const tab = conversationHits.find(tab => x >= tab.left && x < tab.right);
      if (tab) return selectChat(tab.id);
    }
    if (!dialog && help.hidden && !status.hidden && showDisplay('display-playback') && y === status.atop) {
      let offset = 1;
      for (const [label, action] of playbackButtons()) {
        const end = offset + label.length + 4;
        if (x >= offset && x < end) return voiceButton(action);
        offset = end + 1;
      }
    }
    if (target) {
      pressed = target;
      clearTimeout(clickTimer);
      clickTimer = setTimeout(() => { pressed = undefined; draw(); }, 160).unref();
      if (target === 'settings') return openSettings();
      return openControl(target);
    }
    if (dialog === 'settings' && !cancel.hidden && y === screen.height - 1) {
      let offset = 10; // "[ Back ]  "
      for (const [label, key, action] of memoryActions()) {
        const end = offset + width(memoryActionLabel(label, key));
        if (offset <= x && x < end) return reviewMemoryAction(action);
        offset = end + 1;
      }
    }
    if (dialog === 'settings' && watchPasteReady && !cancel.hidden && y === screen.height - 1 && x >= 9 && x < 26) {
      return settingsKey('', { full: 'enter' });
    }
    if (dialog === 'watch-preview' && !cancel.hidden && y === screen.height - 1) {
      if (x >= 9 && x < 19) return controlKey('', { full: 'enter' });
      if (x >= 20 && x < 28) return controlKey('e', {});
    }
    if (dialog === 'directory') {
      if (!cancel.hidden && y === screen.height - 1 && x >= 9 && x < 33) return changeFavorite();
      if (y >= control.top + 4 && y < screen.height - control.bottom) {
        const index = favoriteOffset + y - control.top - 4;
        if (folderFavorites[index]) {
          favoriteIndex = index;
          setField(folderFavorites[index]);
          directoryNotice = '';
          return draw();
        }
      }
    }
    if (dialog === 'tab-close' && !cancel.hidden && y === screen.height - 1 && x >= 9 && x < 26) {
      return useTab('kill');
    }
    if (!cancel.hidden && y === screen.height - 1 && x < (['settings', 'workspace', 'watch-preview', 'tab-detail', 'tab-close', 'directory', 'favorite-session'].includes(dialog) ? 8 : 16)) {
      return controlKey('', { name: 'escape' });
    }
    const focusedTab = workspaceSplit ? workspaceItems[selection]?.[2] : dialog === 'tab-detail' ? tabDetail : undefined;
    if (focusedTab) {
      const inset = workspaceSplit ? 1 : 0;
      const left = workspaceSplit ? workspaceDetail.left + inset : 0;
      const top = control.top + inset;
      const buttons = ['switch', ...(focusedTab.protected ? [] : ['close']), ...(focusedTab.codex ? ['watch'] : []), 'favorite'];
      const button = buttons[y - top - 1];
      if (button && x >= left && x < left + (button === 'favorite' ? 18 : button === 'close' ? 13 : 10)) {
        tabDetail = focusedTab;
        return useTab(button);
      }
    }
    const setting = settingAt(x, y);
    if (setting !== undefined) {
      if (settingsMenu === 'Review memories' && setting !== selection) {
        selection = setting;
        return draw();
      }
      return chooseSetting(setting);
    }
    const action = actionAt(x, y);
    if (action !== undefined) return chooseAction(action);
  });

  function openHelp() {
    help.show();
    help.setFront();
    help.setScroll(0);
    draw();
  }

  function close() {
    if (closed) return;
    closed = true;
    recapController?.abort();
    clearImmediate(pendingDraw);
    clearTimeout(clickTimer);
    clearTimeout(watchTimer);
    clearInterval(rippleTimer);
    screen.program.resetMode('?2004');
    paste.close();
    screen.destroy();
    receive?.(null);
  }

  screen.on('resize', draw);
  process.stdin.once('end', shutdown);
  screen.on('destroy', () => process.stdin.off('end', shutdown));
  screen.on('keypress', (ch, key) => {
    if (closed || suspended) return;
    if (keyboardCopy || (!dialog && help.hidden && copyText && key.name === 'f12')) return selectTranscript(key);
    if (!dialog && help.hidden && key.full === 'C-r' && recover('retry')) return;
    if (!dialog && help.hidden && key.full === 'M-e' && recover('edit')) return;
    if (key.name === 'f1') {
      if (help.hidden) return openHelp();
      help.hide();
      return draw();
    }
    if (!help.hidden && ['escape', 'C-c'].includes(key.full)) {
      help.hide();
      return draw();
    }
    if (!help.hidden && dialog && !['f5', 'f6'].includes(key.name)) {
      const page = Math.max(1, help.height - help.iheight - 1);
      const scroll = { up: -1, down: 1, pageup: -page, pagedown: page }[key.name];
      if (scroll) scrollView(help, scroll);
      return;
    }
    if (key.name === 'f7' || key.name === 'f8') {
      const button = playbackButtons().find(([, action]) => key.name === 'f8' ? action === 'stop' : action !== 'stop');
      if (button) voiceButton(button[1]);
      return;
    }
    if (key.name === 'f5') return openControl('workspace');
    if (settings && key.name === 'f6') return openSettings();
    if (dialog) return controlKey(ch, key);
    if (key.name === 'f11' && dailyRecap) return openSettings('Daily');
    if (key.name === 'f9' || key.name === 'f10') {
      const tabs = chatTabs?.() ?? [];
      if (tabs.length < 2) return;
      const active = Math.max(0, tabs.findIndex(tab => tab.active));
      const step = key.name === 'f9' ? -1 : 1;
      return selectChat(tabs[(active + step + tabs.length) % tabs.length].id);
    }
    if (key.full === 'C-c') return interrupt();
    if (key.name === 'escape' && voice?.cancel()) {
      if (!help.hidden) help.hide();
      return draw();
    }
    if (key.name === 'f2') return voice?.mic(busy);
    if (key.name === 'f3') return voice?.call(busy);
    if (key.name === 'f4') return voice?.mic(busy, true);
    if (key.name === 'escape' && !help.hidden) {
      help.hide();
      return draw();
    }
    const view = help.hidden ? transcript : help;
    const page = Math.max(1, view.height - view.iheight - 1);
    const scroll = { up: -1, down: 1, pageup: -page, pagedown: page }[key.name];
    if (scroll) return scrollView(view, scroll);
    if (!help.hidden) return;

    switch (key.full) {
      case 'enter': {
        const command = hasTranscript || draft.includes('\n') ? '' : draft.trim();
        if (command === '/watch') {
          draft = '';
          cursor = 0;
          return openSettings('Watch');
        }
        if (settings && command === '/settings') {
          draft = '';
          cursor = 0;
          return openSettings();
        }
        if (['/reset-conversations', '/workspace', '/system'].includes(command)) {
          draft = '';
          cursor = 0;
          return openControl(command === '/reset-conversations' ? 'reset' : command.slice(1));
        }
        if (command === '/help' || (voice && /^\/(mic|call) help$/.test(command))) {
          draft = '';
          cursor = 0;
          return openHelp();
        }
        if (voice && ['/mic', '/mic-send', '/call'].includes(command)) {
          draft = '';
          cursor = 0;
          if (command === '/call') voice.call(busy);
          else voice.mic(busy, command === '/mic-send');
          return draw();
        }
        if (voice?.active) {
          if (command === '/quit') requestClose();
          return;
        }
        if (busy || !draft.trim()) return;
        sendEntry({ text: draft, hasTranscript });
        hasTranscript = false;
        draft = '';
        cursor = 0;
        break;
      }
      default: {
        const edited = editText(draft, cursor, ch, key, 16001);
        if (!edited) return;
        [draft, cursor] = edited;
      }
    }
    if (!draft) hasTranscript = false;
    pendingDraw ??= setImmediate(() => {
      pendingDraw = undefined;
      draw();
    });
  });

  const blessedListeners = input.listeners('data').filter(listener => !previousListeners.has(listener));
  const paste = terminalPaste(input, blessedListeners, value => {
    if (closed || suspended || !help.hidden) return;
    let content = clean(value);
    if (dialog) {
      if (!['directory', 'favorite-session'].includes(dialog) && !(dialog === 'settings' && settingsPrompt)) return;
      if (!['edit', 'watch-edit'].includes(settingsPrompt)) content = content.replace(/[\n\t]+/g, ' ').trimEnd();
      const limit = dialog === 'directory' ? 4096 : 32064;
      const pasted = content.slice(0, Math.max(0, limit - field.length)).toWellFormed();
      field = field.slice(0, fieldCursor) + pasted + field.slice(fieldCursor);
      fieldCursor += pasted.length;
    } else {
      content = content.slice(0, Math.max(0, 16000 - draft.length)).toWellFormed();
      draft = draft.slice(0, cursor) + content + draft.slice(cursor);
      cursor += content.length;
      if (cursor < draft.length) {
        const part = segmenter.segment(draft).containing(cursor);
        if (part.index < cursor) cursor = part.index + part.segment.length;
      }
    }
    draw();
  });
  screen.program.setMode('?2004');
  renderEntries();
  return {
    get closed() { return closed; },
    get suspended() { return suspended; },
    append,
    help: openHelp,
    describeSettings(menu) {
      return menu + '. ' + settingsMenus[menu].map(([label, action]) =>
        settingsDescriptions[action] ? label + ': ' + settingsDescriptions[action] : label + '.').join(' ');
    },
    openWorkspaceTool(action) {
      help.hide();
      if (action === 'watch') return openSettings('Watch');
      if (action === 'recap' && dailyRecap) return openSettings('Daily');
    },
    showFavoriteDialog(tab, kind) {
      if (kind === 'session') {
        tabDetail = tab;
        openControl('favorite-session');
      } else {
        launchAction = [tab.codex ? 'Codex' : 'Shell', tab.codex ? 'codex' : 'shell'];
        openControl('directory');
        setField(tab.directory);
        directoryNotice = 'Click ☆ Save/remove folder to save this path.';
        draw();
      }
    },
    clearDisplay() {
      entries.length = 0;
      following = true;
      transcript.setScroll(0);
      renderEntries();
    },
    clearConversation() {
      recapController?.abort();
      recapController = undefined;
      failedTurn = undefined;
      clearTimeout(watchTimer);
      entries.length = 0;
      message = undefined;
      draft = '';
      cursor = 0;
      hasTranscript = false;
      following = true;
      dialog = undefined;
      help.hide();
      activity = 'Echo conversations reset.';
      renderEntries();
    },
    close,
    refreshTheme() {
      palette = theme?.() ?? themes[defaultTheme];
      renderEntries();
    },
    refreshOverview() {
      currentOverview = overview?.();
      if (dialog === 'system') setControlContent(clean('System\n\n' + (currentOverview?.details ?? 'Unavailable')));
      draw();
    },
    recoverTurn(value) { failedTurn = value; draw(); },
    status(value) { activity = value; draw(); },
    voiceStatus(value) { voiceActivity = value; draw(); },
    refreshPlaybackControls: draw,
    insertTranscript(value) {
      const spoken = clean(value).replace(/\s+/g, ' ').trim();
      if (!spoken) return;
      hasTranscript = true;
      draft += (draft && !/\s$/.test(draft) ? ' ' : '') + spoken;
      cursor = draft.length;
      activity = 'Transcript ready · Edit or press Enter to send';
      draw();
    },
    playback(active) {
      if (playing === active) return;
      playing = active;
      clearInterval(rippleTimer);
      rippleStarted = performance.now();
      if (playing) rippleTimer = setInterval(() => {
        if (closed || suspended || ripple.hidden) return;
        ripple.setContent(voiceRipple(performance.now() - rippleStarted, palette));
        screen.render();
      }, 55).unref();
      draw();
    },
    prompt() { busy = false; activity = 'Ready'; draw(); },
    pause() {
      suspended = true;
      // Blessed's resize handler clears the screen even outside the alternate buffer.
      screen.program.removeListener('resize', resizeScreen);
      screen.program.resetMode('?2004');
      paste.reset();
      screen.leave();
      process.stdin.pause();
    },
    resume() {
      if (closed) return;
      suspended = false;
      screen.program.on('resize', resizeScreen);
      screen.enter();
      screen.program.setMode('?2004');
      screen.program.enableMouse();
      process.stdin.resume();
      draw();
    },
    async *[Symbol.asyncIterator]() {
      while (!closed) {
        const line = message ?? await new Promise(resolve => { receive = resolve; });
        message = receive = undefined;
        if (line === null || closed) return;
        yield line;
      }
    },
  };
}

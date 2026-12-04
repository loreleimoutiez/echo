import blessed from 'blessed';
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

function highlightTemperatures(text) {
  return text.replace(/\b((CPU|GPU)(?: temperature:)? )((-?\d+)°C?)(?=\s|$)/g,
    (match, label, component, reading, degrees) => {
      const background = temperatureBackground(component, Number(degrees));
      if (!background) return match;
      const foreground = contrastText(background);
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
  Display: 'Choose which system measurements and provider quotas are visible while you work.',
  'display-system': 'Show disk, memory and temperatures below the chat header.',
  'display-quotas': 'Show Codex, OpenRouter and ElevenLabs usage in the top bar.',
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
  ],
  'Discord activity': [
    ['View current activity', 'discord'],
    ['Working with Echo', 'discord', undefined, 'work'],
    ['Working with Echo · Lo-fi', 'discord', undefined, 'lofi'],
    ['Turn off activity', 'discord', undefined, 'off'],
  ],
  Theme: [
    ['Invert colors', 'theme-invert'],
    ['Custom accent', 'theme-accent', 'Hex color, for example #89c5ee'],
    ['Restore preset accent', 'theme-accent', undefined, 'default'],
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

export function createWorkspaceChatUI({ cwd, messages, commands, interrupt, shutdown, voice, copyText, playbackState, canPlay, voiceButton, dailyRecap, documentLabel, launch, workspaceTabs, leaveWorkspace, tabAction, favoritePaths, toggleFavorite, favoriteSessions, workspacePresets, saveWorkspacePreset, removeWorkspacePreset, saveSessionFavorite, removeSessionFavorite, openSessionFavorite, reset, settings, overview, theme, workspaceBackground, memories, contextUsed, watchTabs, watchPreview, watchPrepare, watchPaste, watchSummary, watchHasRequest, watchAttach, watchPending, watchClear, welcomeGenerate }) {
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
  const header = box({
    top: 0, height: 1, wrap: false, style: { fg: mint, bg: panel, bold: true },
    content: ' Echo  ·  ' + clean(cwd).replace(/[\n\t]/g, ' '),
  });
  const workspace = box({
    top: 0, left: '100%-11', width: 11, right: undefined, height: 1,
    content: ' Workspace ', style: { fg: defaultCanvas, bg: mint, bold: true },
  });
  const settingsButton = box({
    top: 0, left: '100%-20', width: 9, right: undefined, height: 1, wrap: false,
    content: ' Settings', style: { fg: defaultCanvas, bg: blue, bold: true },
  });
  const overviewBar = box({
    top: 1, height: 1, wrap: false, style: { fg: muted, bg: defaultCanvas },
  });
  const transcript = box({ top: 2, bottom: 4, left: 2, right: 1, ...scrollable });
  const ripple = box({
    hidden: true, bottom: 3, left: 'center', width: rippleWidth, height: rippleHeight, wrap: false,
  });
  const composer = box({ bottom: 2, height: 1, wrap: false, style: { fg: text, bg: panel } });
  const status = box({ bottom: 1, height: 1, wrap: false, style: { fg: mint, bg: defaultCanvas } });
  const shortcuts = box({ bottom: 0, height: 1, wrap: false, style: { fg: muted, bg: defaultCanvas } });
  const help = box({
    hidden: true, top: 'center', left: 'center', width: '85%', height: '85%',
    border: 'line', label: ' Echo help ', ...scrollable,
    style: { fg: text, bg: panel, border: { fg: blue } },
    content: 'Escape closes help · ↑/↓ or PgUp/PgDn scroll\n'
      + 'Enter sends · Ctrl-C cancels work or closes Echo\n\n' + commands,
  });

  const control = box({ hidden: true, top: 1, bottom: 0, ...scrollable,
    style: { fg: text, bg: panel },
  });
  const workspaceDetail = box({
    hidden: true, top: 1, bottom: 1, border: 'line', label: ' Details ',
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
    ['Watch', 'watch'], ['System', 'system'],
    ...(leaveWorkspace ? [['Leave Echo', 'leave']] : []),
    ...(dailyRecap ? [['End-of-day recap', 'recap']] : []),
  ];
  let dialog;
  let recapController;
  let watchItems;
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
  let workspaceSplit = false;
  let tabDetail;
  let tabError = '';
  let field = '';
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
  const recoveryButtons = ' [ Retry ] [ Edit message ]';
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

  function buttonStyle(button, color, name) {
    const active = pressed === name || dialog === name;
    const hover = hovered === name && !active;
    const { fg, bg } = buttonColors(color, palette.canvas);
    button.style.fg = indexedColor(active ? bg : fg);
    button.style.bg = indexedColor(active ? fg : bg);
    button.style.underline = hover;
  }

  function applyTheme() {
    for (const widget of [canvas, transcript, ripple, status, shortcuts, overviewBar]) widget.style.bg = workspaceBackground ? 'default' : indexedColor(palette.canvas);
    for (const widget of [header, composer, help, control, cancel]) widget.style.bg = indexedColor(palette.panel);
    for (const widget of [canvas, transcript, composer, help, control, cancel]) widget.style.fg = indexedColor(palette.text);
    header.style.fg = status.style.fg = indexedColor(palette.accent);
    shortcuts.style.fg = overviewBar.style.fg = indexedColor(palette.muted);
    help.style.border.fg = indexedColor(palette.secondary);
    workspaceDetail.style.border.fg = indexedColor(palette.secondary);
    workspaceDetail.style.bg = indexedColor(palette.panel);
    workspaceDetail.style.fg = indexedColor(palette.text);
    for (const widget of [transcript, help, control]) {
      widget.style.scrollbar.fg = indexedColor(palette.muted);
      widget.style.scrollbar.bg = widget.style.bg;
    }
    const { fg, bg } = buttonColors(palette.secondary, palette.canvas);
    const controlColors = { fg: indexedColor(fg), bg: indexedColor(bg) };
    Object.assign(controlField.style, controlColors);
    buttonStyle(workspace, palette.accent, 'workspace');
    buttonStyle(settingsButton, palette.secondary, 'settings');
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
    if (action === 'theme-invert') return label + (palette.inverted ? ': on' : ': off');
    if (action === 'display-system' || action === 'display-quotas') {
      const shown = action === 'display-system' ? currentOverview?.showSystem : currentOverview?.showQuotas;
      return label + (shown ? ': on' : ': off');
    }
    return label;
  }

  function menuButton(label, selected, hovered) {
    const decoration = hovered ? '\x1b[1;4;7m' : selected ? '\x1b[1;7m' : '\x1b[1m';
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
        assistant: 'Open a dedicated Echo conversation in a folder, as a new tab in this workspace. The desktop shortcut opens or returns to the workspace itself.',
        shell: 'Open a shell in a folder.',
        leave: 'Close the interface and keep all tabs running.',
        recap: 'Collect short Codex updates and save a handover in this Echo chat.',
        system: 'See disk space, memory, and temperatures.',
        watch: 'Share a summary or excerpt from a Codex tab.',
        'session-favorites': 'Manage saved folders, sessions, and named workspaces.',
      };
      return clean(label) + '\n\n' + description[action] + '\n\nPress Enter or click the action to open it.';
    }
    return clean(label) + '\n[ Switch ]\n[ Close tab ]' + (tab.codex ? '\n[ Watch ]' : '') + '\n[ ☆ Save session ]'
      + '\n\nFolder\n' + clean(tab.directory || 'Unknown')
      + (tab.active ? '\n\nCurrently open' : '') + (tabError ? '\n\n' + clean(tabError) : '');
  }

  function tabHints(tab) {
    return '[ Back ]  Enter Switch · K Close · P Favorite' + (tab.codex ? ' · W Watch' : '');
  }

  function useTab(action) {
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

  function draw() {
    if (closed || suspended) return;
    applyTheme();
    const { width: columns, height: rows } = screen;
    header.hidden = rows < 4;
    workspace.hidden = rows < 4 || columns < 12;
    settingsButton.hidden = !settings || rows < 4 || columns < 9 || (!workspace.hidden && columns < 20);
    settingsButton.left = workspace.hidden ? '100%-9' : '100%-20';
    header.right = (workspace.hidden ? 0 : 11) + (settingsButton.hidden ? 0 : 9);
    const folder = clean(cwd).replace(/[\n\t]/g, ' ').split('/').filter(Boolean).at(-1) || '/';
    header.setContent(' ' + (dialog === 'settings' ? 'Settings' + (settingsMenu === 'Settings' ? '' : ' / ' + settingsMenu)
      : dialog === 'workspace' ? 'Workspace' : folder.toLowerCase() === 'echo' ? 'Echo' : 'Echo  ·  ' + folder));
    overviewBar.hidden = !currentOverview?.showSystem || rows < 9 || Boolean(dialog) || !help.hidden;
    if (currentOverview) {
      const profile = clean(`Profile: ${currentOverview.profile}`).replace(/[\n\t]/g, ' ');
      const full = '  ' + profile + '  ·  ' + clean(currentOverview.summary);
      const compact = currentOverview.compact ?? currentOverview.summary;
      const metrics = width(compact) > columns ? compact.split(' · ').reduce((lines, item) => {
        const last = lines.at(-1);
        if (last && width(last + ' · ' + item) <= columns) lines[lines.length - 1] = last + ' · ' + item;
        else lines.push(item);
        return lines;
      }, []) : [compact];
      const lines = width(full) <= columns ? [full]
        : rows >= 12 ? ['  ' + profile, ...metrics] : [compact];
      overviewBar.height = lines.length;
      overviewBar.setContent(highlightTemperatures(lines.join('\n')));
    }
    status.hidden = rows < 5;
    shortcuts.hidden = rows < 3;
    transcript.top = rows >= 9 ? 1 + (overviewBar.hidden ? 0 : overviewBar.height) : rows >= 4 ? 1 : 0;
    ripple.hidden = !playing || Boolean(dialog) || !help.hidden || rows < 18 || columns < rippleWidth + 2;
    transcript.bottom = (rows >= 9 ? 4 : rows >= 5 ? 3 : 2) + (ripple.hidden ? 0 : rippleHeight);
    if (!ripple.hidden) ripple.setContent(voiceRipple(performance.now() - rippleStarted, palette));
    transcript.hidden = rows <= 2 || Boolean(dialog) || !help.hidden;
    composer.hidden = Boolean(dialog) || !help.hidden;
    status.hidden ||= Boolean(dialog) || !help.hidden;
    transcript.left = columns >= 30 ? 2 : 0;
    transcript.right = columns >= 30 ? 1 : 0;
    composer.bottom = rows >= 5 ? 2 : rows >= 3 ? 1 : 0;
    help.border = rows >= 5 && columns >= 16 ? helpBorder : null;
    help.width = columns >= 32 ? '85%' : '100%';
    help.height = rows >= 12 ? '85%' : '100%';

    const prefix = columns >= 10 ? ' You › ' : '';
    const cells = Math.max(1, columns - width(prefix));
    const visibleDraft = draft.replaceAll('\n', '↵').replaceAll('\t', ' ');
    const segments = segmenter.segment(visibleDraft);
    const next = segments.containing(cursor)?.segment ?? ' ';
    const cursorCells = Math.max(1, width(next));
    let left = '';
    let used = 0;
    for (let end = cursor; end > 0;) {
      const { segment, index } = segments.containing(end - 1);
      const size = width(segment);
      if (used + size + cursorCells > cells) break;
      left = segment + left;
      used += size;
      end = index;
    }
    const after = visibleDraft.slice(cursor);
    const cursorText = cursorCells > cells ? ' ' : next;
    composer.setContent(prefix + left + '\x1b[7m' + cursorText + '\x1b[27m' + after.slice(next.length));
    const attachedFile = documentLabel?.();
    const audioStatus = playbackState?.();
    const buttons = playbackButtons().map(([label]) => `[ ${label} ]`).join(' ');
    status.setContent(' ' + (buttons ? buttons + '  ' : '')
      + (audioStatus === 'paused' ? 'Voice paused' : voiceActivity ||
        (audioStatus === 'loading' ? 'Preparing voice…' : playing ? 'Playing voice' : activity))
      + (attachedFile ? '  ·  PDF: ' + clean(attachedFile).replace(/\s+/g, ' ') : '')
      + (following ? '' : '  ·  Viewing earlier messages'));
    const hints = columns >= 90
      ? ' F1 Help   F2 Mic   F3 Call   F4 Dictate & send   F5 Workspace   F6 Settings'
      : ' F1 Help  F6 Settings  F5 Workspace  F2 Mic  F3 Call  F4 Send';
    shortcuts.setContent(help.hidden
      ? (failedTurn && !busy && !voice?.active ? recoveryButtons : hints)
      : ' Esc Close   ↑/↓ PgUp/PgDn Scroll');
    const inSettings = dialog === 'settings';
    const editing = dialog === 'reset' || dialog === 'directory' || dialog === 'favorite-session' || (inSettings && settingsPrompt);
    const menu = inSettings && !settingsPrompt && !settingsResult;
    const workspaceMenu = dialog === 'workspace';
    const tabMenu = dialog === 'tab-detail';
    workspaceSplit = workspaceMenu && columns >= 64;
    const settingDescription = menu ? settingsDescriptions[settingsItems()[selection]?.[1]] : undefined;
    const split = workspaceSplit || (Boolean(settingDescription) && columns >= 64);
    const leftWidth = Math.min(36, Math.floor(columns * 0.46));
    workspaceDetail.hidden = !split;
    workspaceDetail.top = header.hidden ? 0 : 1;
    workspaceDetail.left = leftWidth + 1;
    control.right = split ? columns - leftWidth : 0;
    canvas.style.bg = dialog ? indexedColor(palette.panel) : canvas.style.bg;
    const footer = inSettings || editing || dialog === 'recap' || dialog === 'system' || workspaceMenu || tabMenu || dialog === 'tab-close' || dialog === 'watch-preview';
    control.hidden = !dialog;
    control.top = header.hidden ? 0 : 1;
    control.bottom = footer ? Math.min(editing ? 2 : 1, rows - 1) : 0;
    if (workspaceMenu) {
      const capacity = Math.max(1, rows - control.top - control.bottom);
      const selectedRow = selection + Number(selection >= actions.length);
      const offset = Math.max(0, selectedRow - capacity + 1, Math.min(selectedRow, control.getScroll()));
      const buttons = workspaceItems.map(([label, , tab], index) => {
        const limit = (workspaceSplit ? leftWidth : columns) - (tab ? 6 : 9);
        let visible = clean(label).replace(/\s+/g, ' ');
        if (width(visible) > limit) visible = Array.from(visible).slice(0, Math.max(1, limit - 1)).join('') + '…';
        return menuButton(visible, index === selection, index === workspaceHover) + (tab ? '' : '  ' + (index + 1));
      });
      if (workspaceItems.length > actions.length) buttons.splice(actions.length, 0, '  \x1b[1mOpen tabs\x1b[0m');
      setControlContent(buttons.join('\n'), false);
      if (workspaceSplit) workspaceDetail.setContent(workspaceDetails(workspaceItems[selection]));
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
      setControlContent('System\n\n' + highlightTemperatures(systemDashboard(currentOverview.info, columns)) + quotas);
      control.setScroll(offset);
    }
    if (menu) {
      const capacity = Math.max(1, rows - control.top - control.bottom);
      const items = settingsItems();
      settingsScroll = Math.max(0, selection - capacity + 1,
        Math.min(selection, settingsScroll, items.length - capacity));
      setControlContent(items.slice(settingsScroll, settingsScroll + capacity).map((item, index) =>
        settingButton(item, index + settingsScroll, split ? leftWidth : columns)).join('\n'), false);
      if (split) workspaceDetail.setContent(clean(settingLabel(items[selection])) + '\n\n' + settingDescription);
      control.setScroll(0);
    }
    controlField.hidden = !editing || rows < 2;
    controlField.bottom = rows >= 3 ? 1 : 0;
    controlField.setContent(Array.from(field.replace(/\s/g, ' ')).slice(-Math.max(1, columns - 1)).join('') + '▏');
    cancel.hidden = !footer || rows < (editing ? 3 : 2);
    const reviewActions = menu ? memoryActions() : [];
    const reviewHints = reviewActions.map(([label, key]) => memoryActionLabel(label, key)).join(' ');
    cancel.setContent(inSettings
      ? (watchPasteReady ? '[ Back ] [ Paste request ]' : editing ? 'Esc Back · Enter Apply' : menu ? '[ Back ]  ' + (settingsMenu === 'Theme'
        ? (settingsFeedback || themeLabel(palette.name) + (palette.inverted ? ' · Inverted' : ' · Active'))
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
      try { tabs = workspaceTabs(); } catch { /* The launcher also works without a tab list. */ }
      workspaceItems = [...actions, ...tabs.map(tab => [
        tab.index + ' · ' + tab.name + (tab.active ? '  *' : ''), 'tab', tab,
      ])];
    }
    field = kind === 'favorite-session' ? tabDetail.session || '' : '';
    sessionFavoriteNotice = '';
    if (kind === 'directory') {
      folderFavorites = favoritePaths();
      favoriteIndex = -1;
      favoriteOffset = 0;
      directoryNotice = '';
    }
    setControlContent(kind === 'reset' ? resetWarning + '\n\n' + resetInstruction
      : kind === 'favorite-session' ? favoritePrompt()
      : kind === 'tab-close' ? 'Close tab ' + clean(tabDetail.name) + '? Its running processes will stop.\n\nPress Enter to confirm.'
        : kind === 'system' ? clean('System\n\n' + (currentOverview?.details ?? 'Unavailable'))
        : '');
    control.setScroll(0);
    draw();
  }

  function startDailyRecap() {
    if (recapController || busy || voice?.active) {
      dialog = undefined;
      append(recapController ? 'An end-of-day recap is already running.' : 'Wait for the current Echo turn to finish.');
      return;
    }
    const controller = new AbortController();
    recapController = controller;
    openControl('recap');
    const progress = (remaining, total) => {
      if (closed || controller.signal.aborted || dialog !== 'recap') return;
      setControlContent(remaining > 0
        ? `Waiting for ${remaining} of ${total} Codex tabs…\n\nKeep Echo open until the recap is saved.`
        : 'Preparing the recap…');
      draw();
    };
    setControlContent('Requesting recaps from Codex…');
    draw();
    void dailyRecap(controller.signal, progress).then(text => {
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
    if (action === 'recap') return startDailyRecap();
    if (action === 'system') return openControl(action);
    if (action === 'leave') {
      dialog = undefined;
      draw();
      try { leaveWorkspace(); } catch (error) { append(error.message); }
      return;
    }
    if (action === 'watch') return openSettings('Watch');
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
    if (menu === 'Watch') {
      try {
        watchItems = watchTabs().map(tab => [clean(tab.label), 'watch-tab', undefined, tab]);
        if (!watchItems.length) watchItems = [['No Codex tabs are open.']];
      } catch (error) {
        watchItems = [[clean(error.message).replace(/\s+/g, ' ')]];
      }
      if (watchPending()) watchItems.push(['Remove attached excerpt', 'watch-clear']);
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
    field = '';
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
      settingsFeedback = 'Applied: ' + themeLabel(palette.name) + (palette.inverted ? ' · Inverted' : '');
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
    field = settingsMenu === 'Memory details' ? clean(reviewedMemory.text) : '';
    setControlContent(guidance);
    control.setScroll(0);
    draw();
  }

  function editField(ch, key, limit) {
    if (key.full === 'backspace') {
      field = field.slice(0, segmenter.segment(field).containing(field.length - 1)?.index ?? 0);
    } else if (key.full === 'C-u') {
      field = '';
    } else if (!key.ctrl && !key.meta && ch && ch === clean(ch) && !/[\n\t]/.test(ch)
      && field.length + ch.length <= limit) {
      field += ch;
    }
  }

  function settingsKey(ch, key) {
    if (key.name === 'escape' || key.full === 'C-c') {
      if (settingsPrompt || settingsResult) return openSettings(settingsMenu, selection);
      if (settingsMenu === 'Favorite details') return openSettings(favoriteParent);
      if (settingsMenu === 'Folder details') return openSettings('Saved folders');
      if (settingsMenu === 'Workspace preset') return openSettings('Saved workspaces');
      if (['Saved folders', 'Saved sessions', 'Saved workspaces'].includes(settingsMenu)) return openSettings('Favorites');
      if (settingsMenu === 'Watch' || settingsMenu === 'Favorites') return openControl('workspace');
      if (settingsMenu === 'Watch tab') return openSettings('Watch');
      if (settingsMenu === 'Display') return openSettings();
      if (settingsMenu === 'Playback volume') return openSettings('Voice');
      if (settingsMenu === 'Memory details') return openSettings(memoryMenu);
      if (['Review memories', 'Context used', 'Memory saving'].includes(settingsMenu)) return openSettings('Memory');
      if (settingsMenu !== 'Settings') return openSettings();
      dialog = undefined;
    } else if (watchPasteReady && key.full === 'enter') {
      watchPasteReady = false;
      try {
        watchPaste(watchTab.pane);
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
        field = watchExcerpt;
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
        return append('End-of-day recap cancelled.');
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
        field = folderFavorites[favoriteIndex];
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
    if (!dialog && help.hidden && !overviewBar.hidden && y >= 1 && y < 1 + overviewBar.height) return 'system';
    if (y !== 0) return;
    if (!workspace.hidden && x >= screen.width - 11) return 'workspace';
    if (!settingsButton.hidden && x >= screen.width - (workspace.hidden ? 9 : 20)) return 'settings';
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
    if (row === actions.length) return undefined;
    const index = row - Number(row > actions.length);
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

  function handleSelection(event) {
    if (!copyText) return false;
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

  function recoverClick(x, y) {
    if (dialog || !help.hidden || !failedTurn || busy || voice?.active || y !== shortcuts.atop) return false;
    if (x >= 1 && x <= 9) {
      sendEntry({ text: '', retry: true });
    } else if (x >= 11 && x < recoveryButtons.length) {
      if (draft) {
        activity = 'Clear the current draft before editing the failed message.';
      } else {
        draft = failedTurn.text;
        hasTranscript = failedTurn.hasTranscript;
        cursor = draft.length;
        activity = 'Edit the failed message, then press Enter.';
      }
    } else {
      return false;
    }
    draw();
    return true;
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
    if (!dialog && help.hidden && !status.hidden && y === status.atop) {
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
          field = folderFavorites[index];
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
      const buttons = ['switch', 'close', ...(focusedTab.codex ? ['watch'] : []), 'favorite'];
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
    if (key.name === 'f7' || key.name === 'f8') {
      const button = playbackButtons().find(([, action]) => key.name === 'f8' ? action === 'stop' : action !== 'stop');
      if (button) voiceButton(button[1]);
      return;
    }
    if (key.name === 'f5') return openControl('workspace');
    if (settings && key.name === 'f6') return openSettings();
    if (dialog) return controlKey(ch, key);
    if (key.full === 'C-c') return interrupt();
    if (key.name === 'escape' && voice?.cancel()) {
      if (!help.hidden) help.hide();
      return draw();
    }
    if (key.name === 'f2') return voice?.mic(busy);
    if (key.name === 'f3') return voice?.call(busy);
    if (key.name === 'f4') return voice?.mic(busy, true);
    if (key.name === 'f1') return openHelp();
    if (key.name === 'escape' && !help.hidden) {
      help.hide();
      return draw();
    }
    const view = help.hidden ? transcript : help;
    const page = Math.max(1, view.height - view.iheight - 1);
    const scroll = { up: -1, down: 1, pageup: -page, pagedown: page }[key.name];
    if (scroll) return scrollView(view, scroll);
    if (!help.hidden) return;

    const graphemes = segmenter.segment(draft);
    const previous = cursor ? graphemes.containing(cursor - 1).index : 0;
    const next = cursor + (graphemes.containing(cursor)?.segment.length ?? 0);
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
          if (command === '/quit') shutdown();
          return;
        }
        if (busy || !draft.trim()) return;
        sendEntry({ text: draft, hasTranscript });
        hasTranscript = false;
        draft = '';
        cursor = 0;
        break;
      }
      case 'left': cursor = previous; break;
      case 'right': cursor = next; break;
      case 'home':
      case 'C-a': cursor = 0; break;
      case 'end':
      case 'C-e': cursor = draft.length; break;
      case 'backspace':
        draft = draft.slice(0, previous) + draft.slice(cursor);
        cursor = previous;
        break;
      case 'delete': draft = draft.slice(0, cursor) + draft.slice(next); break;
      case 'C-u': draft = draft.slice(cursor); cursor = 0; break;
      default:
        if (key.ctrl || key.meta || !ch || draft.length + ch.length > 16001 || ch !== clean(ch)
          || /[\n\t]/.test(ch)) return;
        draft = draft.slice(0, cursor) + ch + draft.slice(cursor);
        cursor += ch.length;
        // Insertion can join a grapheme across the cursor.
        if (cursor < draft.length) {
          const part = segmenter.segment(draft).containing(cursor);
          if (part.index < cursor) cursor = part.index + part.segment.length;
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
      field += content.slice(0, Math.max(0, limit - field.length)).toWellFormed();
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
    showFavoriteDialog(tab, kind) {
      if (kind === 'session') {
        tabDetail = tab;
        openControl('favorite-session');
      } else {
        launchAction = [tab.codex ? 'Codex' : 'Shell', tab.codex ? 'codex' : 'shell'];
        openControl('directory');
        field = tab.directory;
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

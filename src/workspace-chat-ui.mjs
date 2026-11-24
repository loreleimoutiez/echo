import blessed from 'blessed';
import { rippleHeight, rippleWidth, voiceRipple } from './voice-ripple.mjs';
import { terminalPaste } from './terminal-paste.mjs';
import { systemDashboard } from './system-info.mjs';
import { buttonColors, defaultTheme, indexedColor, themeGroups, themeLabel, themes } from './theme.mjs';
import { resetInstruction, resetWarning } from './workspace-controls.mjs';

const { canvas: defaultCanvas, panel, text, accent: mint, secondary: blue, muted } = themes[defaultTheme];
const clean = value => String(value).toWellFormed()
  .replace(/\r\n?/g, '\n').replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '');
const width = blessed.unicode.strWidth;
const segmenter = new Intl.Segmenter();

const settingsMenus = {
  Settings: [
    ['Personality', 'Personality'],
    ['Memory', 'Memory'],
    ['Lorebooks', 'Lorebooks'],
    ['Theme', 'Theme'],
  ],
  Theme: [
    ['Invert colors', 'theme-invert'],
    ['Custom accent', 'theme-accent', 'Hex color, for example #89c5ee'],
    ['Restore preset accent', 'theme-accent', undefined, 'default'],
    ...Object.entries(themeGroups).flatMap(([group, names]) =>
      names.map(name => [themeLabel(name) + ' · ' + group, 'theme', undefined, name])),
  ],
  Personality: [
    ['View persona', 'identity'],
    ['Set persona', 'identity', 'Working style instructions'],
    ['Preview import', 'persona-import', 'Path to a Markdown or JSON persona'],
    ['Activate preview', 'persona-activate'],
    ['Export JSON', 'persona-export', 'New .json file path'],
    ['Startup greeting', 'welcome-voice'],
    ['Generate ElevenLabs greeting', 'welcome-generate'],
    ['View voice ID', 'voice-id'],
    ['Set voice ID', 'voice-id', 'ElevenLabs voice ID'],
  ],
  Memory: [
    ['Review memories', 'Review memories'],
    ['Context used', 'Context used'],
    ['Add project memory', 'remember', 'Memory text for this project'],
    ['Add personal memory', 'personal', 'Memory text for all projects'],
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

export function createWorkspaceChatUI({ cwd, messages, commands, interrupt, shutdown, voice, launch, workspaceTabs, tabAction, reset, settings, overview, theme, workspaceBackground, memories, contextUsed, watchTabs, watchPreview, watchPrepare, watchSummary, watchHasRequest, watchAttach, watchPending, watchClear, welcomeGenerate }) {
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
    ['Echo', 'assistant'], ['Shell', 'shell'], ['Codex', 'codex'],
    ['Help', 'help'], ['Reset conversations', 'reset'],
    ['Settings', 'settings'], ['System', 'system'], ['Watch', 'watch'],
  ];
  let dialog;
  let watchItems;
  let watchTab;
  let watchPreviewTitle;
  let watchTimer;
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

  const helpBorder = help.border;
  const entries = messages.slice(-60).map(({ role, text }) => ({ role, text }));
  let draft = '';
  let hasTranscript = false;
  let cursor = 0;
  let message;
  let receive;
  let busy = false;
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

  function settingsItems() {
    if (settingsMenu === 'Watch') return watchItems;
    if (settingsMenu === 'Watch tab') return [
      ['Ask Codex for a summary', 'watch-prepare'],
      ...(watchHasRequest(watchTab.pane) ? [['Check for summary', 'watch-summary']] : []),
      ['Share recent excerpt', 'watch-preview'],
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

  function settingLabel([label, action]) {
    return action === 'theme-invert' ? label + (palette.inverted ? ': on' : ': off') : label;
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
        assistant: 'Open a dedicated Echo conversation in a folder.',
        shell: 'Open a shell in a folder.',
        codex: 'Open a native Codex session in a folder.',
        help: 'Look up keyboard shortcuts and chat commands.',
        reset: 'Clear saved conversations after confirmation.',
        settings: 'Manage the persona, memory, lorebooks, and theme.',
        system: 'See disk space, memory, and temperatures.',
        watch: 'Share a summary or excerpt from a Codex tab.',
      };
      return clean(label) + '\n\n' + description[action] + '\n\nPress Enter or click the action to open it.';
    }
    return clean(label) + '\n[ Switch ]\n[ Close tab ]' + (tab.codex ? '\n[ Watch ]' : '')
      + '\n\nFolder\n' + clean(tab.directory || 'Unknown')
      + (tab.active ? '\n\nCurrently open' : '') + (tabError ? '\n\n' + clean(tabError) : '');
  }

  function tabHints(tab) {
    return '[ Back ]  Enter Switch · K Close' + (tab.codex ? ' · W Watch' : '');
  }

  function useTab(action) {
    if (action === 'watch') {
      watchTab = { pane: tabDetail.pane, label: tabDetail.index + ' · ' + tabDetail.name };
      return openSettings('Watch tab');
    }
    if (action === 'close') return openControl('tab-close');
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

  function draw() {
    if (closed || suspended) return;
    applyTheme();
    const { width: columns, height: rows } = screen;
    header.hidden = rows < 4;
    workspace.hidden = rows < 4 || columns < 12;
    settingsButton.hidden = !settings || rows < 4 || columns < 9 || (!workspace.hidden && columns < 20);
    settingsButton.left = workspace.hidden ? '100%-9' : '100%-20';
    header.right = (workspace.hidden ? 0 : 11) + (settingsButton.hidden ? 0 : 9);
    overviewBar.hidden = !currentOverview || rows < 9 || Boolean(dialog);
    if (currentOverview) overviewBar.setContent('  ' + clean(
      `Profile: ${currentOverview.profile}  ·  ${currentOverview.summary}`,
    ).replace(/[\n\t]/g, ' '));
    status.hidden = rows < 5;
    shortcuts.hidden = rows < 3;
    transcript.top = rows >= 9 ? 2 : rows >= 4 ? 1 : 0;
    ripple.hidden = !playing || Boolean(dialog) || !help.hidden || rows < 18 || columns < rippleWidth + 2;
    transcript.bottom = (rows >= 9 ? 4 : rows >= 5 ? 3 : 2) + (ripple.hidden ? 0 : rippleHeight);
    if (!ripple.hidden) ripple.setContent(voiceRipple(performance.now() - rippleStarted, palette));
    transcript.hidden = rows <= 2;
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
    status.setContent(' ' + (voiceActivity || (playing ? 'Playing voice' : activity))
      + (following ? '' : '  ·  Viewing earlier messages'));
    const hints = columns >= 90
      ? ' F1 Help   F2 Mic   F3 Call   F4 Dictate & send   F5 Workspace   F6 Settings'
      : ' F1 Help  F6 Settings  F5 Workspace  F2 Mic  F3 Call  F4 Send';
    shortcuts.setContent(help.hidden ? hints : ' Esc Close   ↑/↓ PgUp/PgDn Scroll');
    const inSettings = dialog === 'settings';
    const editing = dialog === 'reset' || dialog === 'directory' || (inSettings && settingsPrompt);
    const menu = inSettings && !settingsPrompt && !settingsResult;
    const workspaceMenu = dialog === 'workspace';
    const tabMenu = dialog === 'tab-detail';
    workspaceSplit = workspaceMenu && columns >= 64;
    const leftWidth = Math.min(36, Math.floor(columns * 0.46));
    workspaceDetail.hidden = !workspaceSplit;
    workspaceDetail.top = header.hidden ? 0 : 1;
    workspaceDetail.left = leftWidth + 1;
    control.right = workspaceSplit ? columns - leftWidth : 0;
    const footer = inSettings || editing || dialog === 'system' || workspaceMenu || tabMenu || dialog === 'tab-close' || dialog === 'watch-preview';
    control.hidden = !dialog;
    control.top = header.hidden ? 0 : 1;
    control.bottom = footer ? Math.min(editing ? 2 : 1, rows - 1) : 0;
    control.wrap = !menu && !workspaceMenu;
    if (workspaceMenu) {
      const capacity = Math.max(1, rows - control.top - control.bottom);
      const offset = Math.max(0, selection - capacity + 1, Math.min(selection, control.getScroll()));
      const buttons = workspaceItems.map(([label, , tab], index) => {
        const limit = (workspaceSplit ? leftWidth : columns) - (tab ? 6 : 9);
        let visible = clean(label).replace(/\s+/g, ' ');
        if (width(visible) > limit) visible = Array.from(visible).slice(0, Math.max(1, limit - 1)).join('') + '…';
        return menuButton(visible, index === selection, index === workspaceHover) + (tab ? '' : '  ' + (index + 1));
      });
      control.setContent(buttons.join('\n'));
      if (workspaceSplit) workspaceDetail.setContent(workspaceDetails(workspaceItems[selection]));
      control.setScroll(offset);
    }
    if (tabMenu) control.setContent(workspaceDetails([tabDetail.index + ' · ' + tabDetail.name, 'tab', tabDetail]));
    if (dialog === 'system' && currentOverview?.info) {
      const offset = control.getScroll();
      control.setContent('System\n\n' + systemDashboard(currentOverview.info, columns));
      control.setScroll(offset);
    }
    if (menu) {
      const capacity = Math.max(1, rows - control.top - control.bottom);
      const items = settingsItems();
      settingsScroll = Math.max(0, selection - capacity + 1,
        Math.min(selection, settingsScroll, items.length - capacity));
      control.setContent(items.slice(settingsScroll, settingsScroll + capacity).map((item, index) =>
        settingButton(item, index + settingsScroll, columns)).join('\n'));
      control.setScroll(0);
    }
    controlField.hidden = !editing || rows < 2;
    controlField.bottom = rows >= 3 ? 1 : 0;
    controlField.setContent(Array.from(field.replace(/\s/g, ' ')).slice(-Math.max(1, columns - 1)).join('') + '▏');
    cancel.hidden = !footer || rows < (editing ? 3 : 2);
    cancel.setContent(inSettings
      ? (editing ? 'Esc Back · Enter Apply' : menu ? '[ Back ]  ' + (settingsMenu === 'Theme'
        ? (settingsFeedback || themeLabel(palette.name) + (palette.inverted ? ' · Inverted' : ' · Active'))
        : (settingsFeedback || '↑/↓ · Enter')) : 'Esc Back · ↑/↓ Scroll')
      : dialog === 'watch-preview' ? '[ Back ] [ Attach ] [ Edit ]'
      : workspaceSplit && workspaceItems[selection]?.[2] ? tabHints(workspaceItems[selection][2])
      : workspaceMenu ? '[ Back ]  ↑/↓ · Enter · 1–8'
      : tabMenu ? tabHints(tabDetail)
      : dialog === 'tab-close' ? '[ Back ] [ Confirm close ]'
        : dialog === 'system' ? ' Escape / Close' : ' Escape / Cancel');
    if (following && !transcript.hidden) transcript.setScrollPerc(100);
    screen.render();
  }

  function renderEntries() {
    transcript.setContent(entries.map(entry => {
      const role = entry.role === 'user' ? `\x1b[1;38;5;${indexedColor(palette.secondary)}mYou\x1b[0m`
        : entry.role === 'assistant' ? `\x1b[1;38;5;${indexedColor(palette.accent)}mEcho\x1b[0m` : '';
      return (role ? role + '\n' : '') + clean(entry.text);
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
    field = '';
    control.wrap = true;
    control.setContent(kind === 'reset' ? resetWarning + '\n\n' + resetInstruction
      : kind === 'tab-close' ? 'Close tab ' + clean(tabDetail.name) + '? Its running processes will stop.\n\nPress Enter to confirm.'
      : kind === 'directory' ? `Open ${launchAction[0]} in which folder?\nEnter opens the tab. Leave blank to use the current folder.\n\n${clean(cwd)}`
        : kind === 'system' ? clean('System\n\n' + (currentOverview?.details ?? 'Unavailable'))
        : '');
    control.setScroll(0);
    draw();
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
    if (action === 'reset' || action === 'system') return openControl(action);
    if (action === 'watch') return openSettings('Watch');
    if (action === 'settings') return openSettings();
    if (action === 'help') {
      dialog = undefined;
      return openHelp();
    }
    launchAction = item;
    openControl('directory');
  }

  function openSettings(menu = 'Settings', index = 0) {
    clearTimeout(watchTimer);
    help.hide();
    dialog = 'settings';
    settingsMenu = menu;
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
    control.wrap = true;
    control.setContent(clean(lines.join('\n\n')));
    control.setScroll(0);
    renderEntries();
  }

  function chooseSetting(index) {
    const action = settingsItems()[index];
    if (!action) return;
    selection = index;
    const [, name, guidance, value] = action;
    if (!name) return;
    if (name === 'Review memories' || name === 'Context used') return openSettings(name);
    if (name === 'welcome-generate') {
      settingsResult = true;
      const waiting = 'Generating the ElevenLabs greeting…';
      control.setContent(waiting);
      control.setScroll(0);
      draw();
      const finish = message => {
        if (closed || dialog !== 'settings' || control.getContent() !== waiting) return;
        control.setContent(clean(message));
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
          return waitForWatchSummary();
        } else {
          watchExcerpt = name === 'watch-summary' ? watchSummary(watchTab.pane) : watchPreview(watchTab.pane);
          if (!watchExcerpt) return waitForWatchSummary();
          watchPreviewTitle = name === 'watch-summary' ? 'Codex summary' : 'Codex excerpt';
          return showWatchPreview();
        }
      } catch (error) {
        settingsResult = true;
        control.setContent(clean(error.message));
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
      control.setContent(clean(name === 'read-memory' ? reviewedMemory.text : value.title + '\n\n' + value.text));
      control.setScroll(0);
      return draw();
    }
    if (settingsMenu === 'Memory details' && !guidance) return runSettings(name, reviewedMemory.id);
    if (Object.hasOwn(settingsMenus, name)) return openSettings(name);
    if (!guidance) return runSettings(name, value ?? '');
    settingsPrompt = name;
    field = settingsMenu === 'Memory details' ? clean(reviewedMemory.text) : '';
    control.wrap = true;
    control.setContent(guidance);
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
      if (settingsMenu === 'Watch') return openControl('workspace');
      if (settingsMenu === 'Watch tab') return openSettings('Watch');
      if (settingsMenu === 'Memory details') return openSettings(memoryMenu);
      if (settingsMenu === 'Review memories' || settingsMenu === 'Context used') return openSettings('Memory');
      if (settingsMenu !== 'Settings') return openSettings();
      dialog = undefined;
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
        return runSettings(settingsPrompt, settingsMenu === 'Memory details'
          ? reviewedMemory.id + ' ' + field.trim() : field.trim());
      } else if (settingsPrompt) editField(ch, key, 32064);
    } else {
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
    control.setContent('Waiting for Codex\n\nPaste into the empty Codex composer with Ctrl-b then ]. Send the request. '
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
        control.setContent('Still waiting for Codex. Go back and choose Check for summary when it is ready.');
      } catch (error) {
        control.setContent(clean(error.message));
      }
      control.setScroll(0);
      draw();
    }
    watchTimer = setTimeout(check, 1000).unref();
    draw();
  }

  function showWatchPreview() {
    dialog = 'watch-preview';
    control.setContent(watchPreviewTitle + ' · ' + clean(watchTab.label) + '\n\n' + watchExcerpt);
    control.setScroll(0);
    draw();
  }

  function controlKey(ch, key) {
    if (dialog === 'settings') return settingsKey(ch, key);
    if (dialog === 'watch-preview') {
      if (key.name === 'escape' || key.full === 'C-c') return openSettings('Watch tab', selection);
      if (ch === 'e') {
        dialog = 'settings';
        settingsPrompt = 'watch-edit';
        field = watchExcerpt;
        control.setContent('Edit context · Ctrl-U clears the field · Enter previews the result');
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
      if (dialog === 'tab-close') return openControl('tab-detail');
      if (dialog === 'directory' || dialog === 'tab-detail') return openControl('workspace');
      dialog = undefined;
    } else if (dialog === 'tab-close') {
      if (key.full === 'enter') return useTab('kill');
    } else if (dialog === 'tab-detail') {
      if (key.full === 'enter') return useTab('switch');
      if (ch === 'k') return useTab('close');
      if (ch === 'w' && tabDetail.codex) return useTab('watch');
    } else if (dialog === 'workspace') {
      const tab = workspaceItems[selection]?.[2];
      if (tab && workspaceSplit && (key.full === 'enter' || ch === 'k' || (ch === 'w' && tab.codex))) {
        tabDetail = tab;
        return useTab(ch === 'k' ? 'close' : ch === 'w' ? 'watch' : 'switch');
      }
      if (/^[1-8]$/.test(ch)) return chooseAction(Number(ch) - 1);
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
          control.setContent(clean(error.message) + '\n\nChoose a folder and press Enter to retry.');
          control.setScroll(0);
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
    if (!dialog && help.hidden && !overviewBar.hidden && y === 1) return 'system';
    if (y !== 0) return;
    if (!workspace.hidden && x >= screen.width - 11) return 'workspace';
    if (!settingsButton.hidden && x >= screen.width - (workspace.hidden ? 9 : 20)) return 'settings';
  }

  function settingAt(x, y) {
    if (dialog !== 'settings' || settingsPrompt || settingsResult || y < control.top
      || y >= screen.height - control.bottom) return undefined;
    const index = y - control.top + settingsScroll;
    const item = settingsItems()[index];
    if (item?.[1] && x < width(settingLabel(item)) + 6) return index;
  }

  function actionAt(x, y) {
    if (dialog !== 'workspace' || y < control.top || y >= screen.height - control.bottom) return undefined;
    const index = y - control.top + control.getScroll();
    if (workspaceSplit && x >= workspaceDetail.left - 1) return undefined;
    const action = workspaceItems[index];
    if (action && x < width(action[0]) + 6) return index;
  }

  screen.on('mouse', event => {
    if (closed || suspended) return;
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
    if (dialog && (event.action === 'wheelup' || event.action === 'wheeldown')) {
      const delta = event.action === 'wheelup' ? -1 : 1;
      if (dialog === 'settings' && !settingsPrompt && !settingsResult) {
        return settingsKey('', { name: delta < 0 ? 'up' : 'down' });
      }
      if (dialog === 'workspace') return controlKey('', { name: delta < 0 ? 'up' : 'down' });
      control.scroll(delta);
      return draw();
    }
    if (event.action !== 'mousedown' || event.button !== 'left') return;
    if (target) {
      pressed = target;
      clearTimeout(clickTimer);
      clickTimer = setTimeout(() => { pressed = undefined; draw(); }, 160).unref();
      if (target === 'settings') return openSettings();
      return openControl(target);
    }
    if (dialog === 'watch-preview' && !cancel.hidden && y === screen.height - 1) {
      if (x >= 9 && x < 19) return controlKey('', { full: 'enter' });
      if (x >= 20 && x < 28) return controlKey('e', {});
    }
    if (dialog === 'tab-close' && !cancel.hidden && y === screen.height - 1 && x >= 9 && x < 26) {
      return useTab('kill');
    }
    if (!cancel.hidden && y === screen.height - 1 && x < (['settings', 'workspace', 'watch-preview', 'tab-detail', 'tab-close'].includes(dialog) ? 8 : 16)) {
      return controlKey('', { name: 'escape' });
    }
    const focusedTab = workspaceSplit ? workspaceItems[selection]?.[2] : dialog === 'tab-detail' ? tabDetail : undefined;
    if (focusedTab) {
      const inset = workspaceSplit ? 1 : 0;
      const left = workspaceSplit ? workspaceDetail.left + inset : 0;
      const top = control.top + inset;
      const buttons = ['switch', 'close', ...(focusedTab.codex ? ['watch'] : [])];
      const button = buttons[y - top - 1];
      if (button && x >= left && x < left + (button === 'close' ? 13 : 10)) {
        tabDetail = focusedTab;
        return useTab(button);
      }
    }
    const setting = settingAt(x, y);
    if (setting !== undefined) return chooseSetting(setting);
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
    if (scroll) {
      view.scroll(scroll);
      if (view === transcript) {
        const percent = view.getScrollPerc(true);
        following = percent === -1 || percent >= 100;
      }
      return draw();
    }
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
        busy = true;
        following = true;
        activity = 'Running command…';
        const entry = { text: draft, hasTranscript };
        if (receive) receive(entry);
        else message = entry;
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
      if (dialog !== 'directory' && !(dialog === 'settings' && settingsPrompt)) return;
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
    clearDisplay() {
      entries.length = 0;
      following = true;
      transcript.setScroll(0);
      renderEntries();
    },
    clearConversation() {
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
      if (dialog === 'system') control.setContent(clean('System\n\n' + (currentOverview?.details ?? 'Unavailable')));
      draw();
    },
    status(value) { activity = value; draw(); },
    voiceStatus(value) { voiceActivity = value; draw(); },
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

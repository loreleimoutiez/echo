import blessed from 'blessed';

const slate = '#182431';
const panel = '#223346';
const text = '#dce7f2';
const mint = '#a4d7c5';
const blue = '#a9cafa';
const muted = '#a7bacd';
const clean = value => String(value).toWellFormed()
  .replace(/\r\n?/g, '\n').replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '');
const width = blessed.unicode.strWidth;
const segmenter = new Intl.Segmenter();

export function createWorkspaceChatUI({ cwd, messages, commands, interrupt, shutdown }) {
  const screen = blessed.screen({ fullUnicode: true, resizeTimeout: 0 });
  const [resizeScreen] = screen.program.listeners('resize');
  const box = options => blessed.box({
    parent: screen, left: 0, right: 0, tags: false, style: { bg: slate, fg: text }, ...options,
  });
  const scrollable = {
    scrollable: true, alwaysScroll: true,
    scrollbar: { ch: '│', style: { fg: '#54728b', bg: slate } },
  };
  box({ top: 0, bottom: 0 });
  const header = box({
    top: 0, height: 1, wrap: false, style: { fg: mint, bg: panel, bold: true },
    content: ' Echo  ·  ' + clean(cwd).replace(/[\n\t]/g, ' '),
  });
  const transcript = box({ top: 2, bottom: 4, left: 2, right: 1, ...scrollable });
  const composer = box({ bottom: 2, height: 1, wrap: false, style: { fg: text, bg: panel } });
  const status = box({ bottom: 1, height: 1, wrap: false, style: { fg: mint, bg: slate } });
  const shortcuts = box({ bottom: 0, height: 1, wrap: false, style: { fg: muted, bg: slate } });
  const help = box({
    hidden: true, top: 'center', left: 'center', width: '85%', height: '85%',
    border: 'line', label: ' Echo help ', ...scrollable,
    style: { fg: text, bg: panel, border: { fg: blue } },
    content: 'Escape closes help · ↑/↓ or PgUp/PgDn scroll\n'
      + 'Enter sends · Ctrl-C cancels work or closes Echo\n\n' + commands,
  });

  const helpBorder = help.border;
  const entries = messages.slice(-60).map(({ role, text }) => ({ role, text }));
  let draft = '';
  let cursor = 0;
  let message;
  let receive;
  let busy = false;
  let activity = 'Ready';
  let playing = false;
  let closed = false;
  let suspended = false;
  let following = true;
  let pendingDraw;

  function draw() {
    if (closed || suspended) return;
    const { width: columns, height: rows } = screen;
    header.hidden = rows < 4;
    status.hidden = rows < 5;
    shortcuts.hidden = rows < 3;
    transcript.top = rows >= 9 ? 2 : rows >= 4 ? 1 : 0;
    transcript.bottom = rows >= 9 ? 4 : rows >= 5 ? 3 : 2;
    transcript.hidden = rows <= 2;
    transcript.left = columns >= 30 ? 2 : 0;
    transcript.right = columns >= 30 ? 1 : 0;
    composer.bottom = rows >= 5 ? 2 : rows >= 3 ? 1 : 0;
    help.border = rows >= 5 && columns >= 16 ? helpBorder : null;
    help.width = columns >= 32 ? '85%' : '100%';
    help.height = rows >= 12 ? '85%' : '100%';

    const prefix = columns >= 10 ? ' You › ' : '';
    const cells = Math.max(1, columns - width(prefix));
    const segments = segmenter.segment(draft);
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
    const after = draft.slice(cursor);
    const cursorText = cursorCells > cells ? ' ' : next;
    composer.setContent(prefix + left + '\x1b[7m' + cursorText + '\x1b[27m' + after.slice(next.length));
    status.setContent(' ' + (playing ? 'Playing voice' : activity)
      + (following ? '' : '  ·  Viewing earlier messages'));
    shortcuts.setContent(help.hidden
      ? (columns >= 53 ? ' F1 Help   ↑/↓ PgUp/PgDn Scroll   Enter Send   Ctrl-C' : ' F1 Help  ↑/↓ Scroll  Enter Send')
      : ' Esc Close   ↑/↓ PgUp/PgDn Scroll');
    if (following && !transcript.hidden) transcript.setScrollPerc(100);
    screen.render();
  }

  function renderEntries() {
    transcript.setContent(entries.map(entry => {
      const role = entry.role === 'user' ? '\x1b[1;38;2;169;202;250mYou\x1b[0m'
        : entry.role === 'assistant' ? '\x1b[1;38;2;164;215;197mEcho\x1b[0m' : '';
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

  function openHelp() {
    help.show();
    help.setScroll(0);
    draw();
  }

  function close() {
    if (closed) return;
    closed = true;
    clearImmediate(pendingDraw);
    screen.destroy();
    receive?.(null);
  }

  screen.on('resize', draw);
  process.stdin.once('end', shutdown);
  screen.on('destroy', () => process.stdin.off('end', shutdown));
  screen.on('keypress', (ch, key) => {
    if (closed || suspended) return;
    if (key.full === 'C-c') return interrupt();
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
      case 'enter':
        if (draft.trim() === '/help') {
          draft = '';
          cursor = 0;
          return openHelp();
        }
        if (busy || !draft.trim()) return;
        busy = true;
        following = true;
        activity = 'Running command…';
        if (receive) receive(draft);
        else message = draft;
        draft = '';
        cursor = 0;
        break;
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
    pendingDraw ??= setImmediate(() => {
      pendingDraw = undefined;
      draw();
    });
  });

  renderEntries();
  return {
    get closed() { return closed; },
    get suspended() { return suspended; },
    append,
    help: openHelp,
    close,
    status(value) { activity = value; draw(); },
    playback(active) { playing = active; draw(); },
    prompt() { busy = false; activity = 'Ready'; draw(); },
    pause() {
      suspended = true;
      // Blessed's resize handler clears the screen even outside the alternate buffer.
      screen.program.removeListener('resize', resizeScreen);
      screen.leave();
      process.stdin.pause();
    },
    resume() {
      if (closed) return;
      suspended = false;
      screen.program.on('resize', resizeScreen);
      screen.enter();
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

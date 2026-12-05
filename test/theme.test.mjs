import assert from 'node:assert/strict';
import test from 'node:test';
import blessed from 'blessed';
import { highlightCodeBlocks } from '../src/code-highlight.mjs';
import { buttonColors, contrastRatio, indexedColor, needsNativeContrast, resolveTheme, themes, tmuxThemeCommands } from '../src/theme.mjs';

const terminalColor = color => blessed.colors.colors[indexedColor(color)];

test('preset theme pairs and their inverses keep every foreground readable', () => {
  assert.equal(contrastRatio('#000000', '#ffffff'), 21);
  assert.equal(Object.keys(themes).length, 13);
  assert.equal(themes.graphite.canvas, '#1b1c20');
  assert.equal(resolveTheme('graphite', true).canvas, '#d2d5dd');
  assert.equal(resolveTheme('removed-preset').name, 'graphite');
  assert.notDeepEqual(themes.graphite.syntax, themes['orchard-night'].syntax);
  for (const [name, base] of Object.entries(themes)) {
    const flipped = resolveTheme(name, true);
    assert.notEqual(flipped.canvas, base.canvas);
    for (const inverted of [false, true]) {
      const theme = resolveTheme(name, inverted);
      const terminalStyle = `bg=${theme.canvas},fg=${theme.text}`;
      const commands = tmuxThemeCommands(theme);
      assert.ok(commands.includes(terminalStyle));
      assert.equal(theme.ansi.length, 16);
      assert.deepEqual(theme.ansi, Array.from({ length: 16 }, (_, index) =>
        commands[commands.indexOf(`pane-colours[${index}]`) + 1]));
      assert.equal(new Set(theme.temperature.map(indexedColor)).size, 4);
      for (const foreground of [theme.text, theme.muted, theme.accent, theme.secondary]) {
        for (const background of [theme.canvas, theme.panel]) {
          assert.ok(contrastRatio(terminalColor(foreground), terminalColor(background)) >= 4.5,
            `${name}: ${foreground} on ${background}`);
        }
      }
      const syntaxColors = Object.values(theme.syntax);
      assert.ok(new Set(syntaxColors.map(indexedColor)).size >= 3, name);
      for (const foreground of [theme.codeText, ...syntaxColors]) {
        assert.ok(contrastRatio(terminalColor(foreground), terminalColor(theme.codeCanvas)) >= 4.5, name);
      }
      for (const color of [theme.accent, theme.secondary]) {
        const { fg, bg } = buttonColors(color, theme.canvas);
        assert.ok(contrastRatio(terminalColor(fg), terminalColor(bg)) >= 10, `${name}: ${fg} on ${bg}`);
      }
    }
  }
});


test('Theme colors highlight supported fenced code without changing the code text', () => {
  const source = ['```js', '// Note', 'const count = 42;', 'console.log("rose");', '```'].join('\n');
  const rendered = highlightCodeBlocks(source, themes['ember-glow']);
  const colors = [...rendered.matchAll(/\x1b\[38;5;(\d+)m/g)].map(match => match[1]);
  assert.ok(new Set(colors).size >= 4);
  assert.equal(rendered.replace(/\x1b\[[\d;]+m/g, ''), source);
  const unknown = source.replace('```js', '```made-up-language');
  assert.equal(highlightCodeBlocks(unknown, themes['ember-glow']), unknown);
});

test('native contrast fallback detects default foreground on a fixed RGB background', () => {
  const block = '\x1b[48;2;73;40;100mNative prompt\x1b[0m';
  assert.equal(needsNativeContrast(block, themes.porcelain.text, '#fbfcff'), true);
  assert.equal(needsNativeContrast(block, themes.graphite.text, '#1b1c20'), false);
  assert.equal(needsNativeContrast('\x1b[38;2;255;255;255m' + block, themes.porcelain.text, '#fbfcff'), false);
});

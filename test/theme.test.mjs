import assert from 'node:assert/strict';
import test from 'node:test';
import blessed from 'blessed';
import { highlightCodeBlocks } from '../src/code-highlight.mjs';
import { buttonColors, contrastRatio, indexedColor, resolveTheme, themes, tmuxThemeCommands } from '../src/theme.mjs';

const terminalColor = color => blessed.colors.colors[indexedColor(color)];

test('preset theme pairs and their inverses keep every foreground readable', () => {
  assert.equal(contrastRatio('#000000', '#ffffff'), 21);
  assert.equal(Object.keys(themes).length, 26);
  assert.equal(themes.honey.canvas, '#713f12');
  assert.equal(resolveTheme('honey', '', true).canvas, '#fef9c3');
  assert.equal(resolveTheme('honey', '', true).text, '#713f12');
  assert.notDeepEqual(themes.honey.syntax, themes['electric-blue'].syntax);
  for (const [name, base] of Object.entries(themes)) {
    const flipped = resolveTheme(name, '', true);
    assert.notEqual(flipped.canvas, base.canvas);
    for (const inverted of [false, true]) {
      for (const custom of ['', '#777777', '#ffffff', '#000000', base.panel]) {
        const theme = resolveTheme(name, custom, inverted);
        const terminalStyle = `bg=${theme.canvas},fg=${theme.text}`;
        assert.ok(tmuxThemeCommands(theme).includes(terminalStyle));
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
  }
});


test('Theme colors highlight supported fenced code without changing the code text', () => {
  const source = ['```js', '// Note', 'const count = 42;', 'console.log("rose");', '```'].join('\n');
  const rendered = highlightCodeBlocks(source, themes.garnet);
  const colors = [...rendered.matchAll(/\x1b\[38;5;(\d+)m/g)].map(match => match[1]);
  assert.ok(new Set(colors).size >= 4);
  assert.equal(rendered.replace(/\x1b\[[\d;]+m/g, ''), source);
  const unknown = source.replace('```js', '```made-up-language');
  assert.equal(highlightCodeBlocks(unknown, themes.garnet), unknown);
});

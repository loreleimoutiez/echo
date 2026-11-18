import assert from 'node:assert/strict';
import test from 'node:test';
import blessed from 'blessed';
import { buttonColors, contrastRatio, resolveTheme, themeGroups, themes } from '../src/theme.mjs';

const terminalColor = color => blessed.colors.colors[blessed.colors.match(color)];

test('generated theme pairs and their inverses keep every foreground readable', () => {
  assert.equal(contrastRatio('#000000', '#ffffff'), 21);
  assert.equal(themeGroups['Dark themes'].length, 8);
  assert.equal(themeGroups['Light themes'].length, 5);
  assert.deepEqual(new Set(Object.values(themeGroups).flat()), new Set(Object.keys(themes)));
  for (const [name, base] of Object.entries(themes)) {
    const flipped = resolveTheme(name, '', true);
    assert.equal(flipped.canvas, base.text);
    assert.equal(flipped.text, base.canvas);
    assert.ok(contrastRatio(base.canvas, base.text) >= 10, name);
    for (const inverted of [false, true]) {
      for (const custom of ['', '#777777', '#ffffff', '#000000', base.panel]) {
        const theme = resolveTheme(name, custom, inverted);
        for (const foreground of [theme.text, theme.muted, theme.accent, theme.secondary]) {
          for (const background of [theme.canvas, theme.panel]) {
            assert.ok(contrastRatio(terminalColor(foreground), terminalColor(background)) >= 4.5,
              `${name}: ${foreground} on ${background}`);
          }
        }
        for (const color of [theme.accent, theme.secondary]) {
          const { fg, bg } = buttonColors(color, theme.canvas);
          assert.ok(contrastRatio(terminalColor(fg), terminalColor(bg)) >= 10, `${name}: ${fg} on ${bg}`);
        }
      }
    }
  }
});

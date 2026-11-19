import assert from 'node:assert/strict';
import test from 'node:test';
import blessed from 'blessed';
import { buttonColors, contrastRatio, indexedColor, resolveTheme, themeGroups, themes, tmuxThemeCommands } from '../src/theme.mjs';

const terminalColor = color => blessed.colors.colors[indexedColor(color)];

test('preset theme pairs and their inverses keep every foreground readable', () => {
  assert.equal(contrastRatio('#000000', '#ffffff'), 21);
  assert.equal(themeGroups.Dark.length, 5);
  assert.equal(themeGroups.Light.length, 5);
  assert.deepEqual(new Set(Object.values(themeGroups).flat()), new Set(Object.keys(themes)));
  const invertedBackgrounds = ['#c40c6f', '#776f1c', '#1a1207', '#29362a', '#6e64e9',
    '#daee4b', '#faffc4', '#feff99', '#97ffea', '#f5ea32'];
  assert.deepEqual(Object.values(themeGroups).flat().map(name => resolveTheme(name, '', true).canvas), invertedBackgrounds);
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
        for (const color of [theme.accent, theme.secondary]) {
          const { fg, bg } = buttonColors(color, theme.canvas);
          assert.ok(contrastRatio(terminalColor(fg), terminalColor(bg)) >= 10, `${name}: ${fg} on ${bg}`);
        }
      }
    }
  }
});

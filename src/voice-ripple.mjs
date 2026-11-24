import { indexedColor, mix } from './theme.mjs';

export const rippleHeight = 7;
export const rippleWidth = 17;

// A Braille cell provides eight independently lit dots. At normal terminal
// proportions its dot grid is close to square, even though the cell is tall.
const dotBits = [[1, 8], [2, 16], [4, 32], [64, 128]];
const cells = Array.from({ length: rippleHeight }, (_, row) =>
  Array.from({ length: rippleWidth }, (_, column) =>
    dotBits.flatMap((bits, y) => bits.map((bit, x) => ({
      bit,
      distance: Math.hypot(column * 2 + x - (rippleWidth - 0.5),
        row * 4 + y - (rippleHeight * 2 - 0.5)),
    })))));

export function voiceRipple(elapsed, { canvas, accent }) {
  const shades = Array.from({ length: 8 }, (_, index) =>
    indexedColor(mix(canvas, accent, 0.19 + index * 0.08)));
  const period = 860;
  const pulses = [0, 1, 2].map(index => ((elapsed % period) + index * period) / 2200)
    .filter(age => age < 1 && elapsed >= age * 2200 - 0.01);
  return cells.map(row => row.map(dots => {
    let pattern = 0;
    let brightness = 0;
    for (const { bit, distance } of dots) {
      const light = Math.max(0, ...pulses.map(age => {
        const radius = 1.2 + 15 * age;
        const edge = Math.abs(distance - radius) / 1.1;
        const fade = Math.min(1, age * 14) * (1 - age) ** 1.4;
        return Math.max(0, 1 - edge) * fade;
      }));
      if (light < 0.075) continue;
      pattern |= bit;
      brightness = Math.max(brightness, light);
    }
    if (!pattern) return ' ';
    const shade = shades[Math.min(shades.length - 1, Math.floor(brightness * 10))];
    return `\x1b[38;5;${shade}m${String.fromCharCode(0x2800 + pattern)}\x1b[0m`;
  }).join('')).join('\n');
}

// Character sets. Each is ordered from empty to full by the ink its glyphs actually put on screen,
// measured from the font in use (see atlas.ts), so a set can be typed in any order.

export interface Charset {
  id: string;
  label: string;
  chars: string;
  /** Width of a cell as a fraction of its height. Text glyphs are tall; blocks are near square. */
  aspect: number;
}

export const CHARSETS: Charset[] = [
  { id: 'classic', label: 'Classic', chars: ' .:-=+*#%@', aspect: 0.6 },
  { id: 'detailed', label: 'Detailed', chars: " .'`^\",:;Il!i><~+_-?][}{1)(|/tfjrxnuvczXYUJCLQ0OZmwqpdbkhao*#MW&8%B@$", aspect: 0.6 },
  { id: 'blocks', label: 'Blocks', chars: ' ░▒▓█', aspect: 0.6 },
  { id: 'dots', label: 'Dots', chars: ' ·•●', aspect: 0.6 },
  { id: 'binary', label: 'Binary', chars: ' 01', aspect: 0.6 },
  { id: 'matrix', label: 'Matrix', chars: ' .:ｰｨｦｱｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾂﾃﾅﾆﾇﾈﾊﾋﾎﾏﾐﾑﾒﾓﾔﾕﾗﾘﾜ012345789', aspect: 0.6 },
];

/** Glyphs drawn for strong edges, by direction: horizontal, rising, vertical, falling. */
export const EDGE_GLYPHS = ['-', '/', '|', '\\'];

/** Unique characters, keeping the first of each (so a custom set can't double up). */
export function uniqueChars(s: string): string[] {
  const out: string[] = [];
  for (const c of Array.from(s)) if (!out.includes(c)) out.push(c);
  return out;
}

/**
 * Orders glyphs from least to most ink. The blank, if present, always comes first so empty areas stay
 * empty. Ties keep their typed order, so a set with equal-ink glyphs (like digits) stays readable.
 */
export function rankByInk(chars: string[], ink: number[]): string[] {
  if (chars.length !== ink.length) throw new Error('one ink value per glyph');
  return chars
    .map((c, i) => ({ c, i, ink: c === ' ' ? -1 : ink[i] }))
    .sort((a, b) => a.ink - b.ink || a.i - b.i)
    .map((g) => g.c);
}

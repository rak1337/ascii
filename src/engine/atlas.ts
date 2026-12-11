// Glyph atlas: every glyph of the set drawn once into a strip, one cell each, at the size it will be
// drawn on screen (so it stays crisp), plus each glyph's measured ink for ordering.
import { EDGE_GLYPHS, rankByInk, uniqueChars } from './charsets';

export const FONT = '"IBM Plex Mono", ui-monospace, "SF Mono", Menlo, Consolas, "Hiragino Sans", "Noto Sans JP", "MS Gothic", monospace';

/** Fraction of a cell each glyph covers, measured at a fixed size. */
export function measureInk(chars: string[], aspect: number): number[] {
  const H = 48, W = Math.round(H * aspect);
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d', { willReadFrequently: true })!;
  x.font = `400 ${Math.round(H * 0.84)}px ${FONT}`; x.textAlign = 'center'; x.textBaseline = 'middle';
  return chars.map((ch) => {
    x.clearRect(0, 0, W, H); x.fillStyle = '#fff'; x.fillText(ch, W / 2, H * 0.54);
    const d = x.getImageData(0, 0, W, H).data; let s = 0;
    for (let i = 3; i < d.length; i += 4) s += d[i];
    return s / (255 * W * H);
  });
}

export interface Atlas {
  /** Ramp glyphs in ink order, then the four edge glyphs. Index 0 is the blank. */
  glyphs: string[];
  ramp: number;
  canvas: HTMLCanvasElement;
  cw: number;
  ch: number;
}

/** Draws the atlas for a set at a cell size in device pixels (one row, ramp then edge glyphs). */
export function buildAtlas(set: string, aspect: number, cellH: number): Atlas {
  const chars = uniqueChars(set.includes(' ') ? set : ' ' + set);
  const ramp = rankByInk(chars, measureInk(chars, aspect));
  const glyphs = [...ramp, ...EDGE_GLYPHS];
  // Draw at least 24 px tall so small cells still sample a clean, filtered shape.
  const ch = Math.max(24, Math.min(128, Math.round(cellH))), cw = Math.max(8, Math.round(ch * aspect));
  const canvas = document.createElement('canvas'); canvas.width = cw * glyphs.length; canvas.height = ch;
  const x = canvas.getContext('2d')!;
  x.fillStyle = '#000'; x.fillRect(0, 0, canvas.width, ch);
  x.fillStyle = '#fff'; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.font = `400 ${Math.round(ch * 0.84)}px ${FONT}`;
  glyphs.forEach((g, i) => x.fillText(g, i * cw + cw / 2, ch * 0.54));
  return { glyphs, ramp: ramp.length, canvas, cw, ch };
}

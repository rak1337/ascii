// Grid and output sizing. The picture is the same at any output size: the number of columns is set by
// the cell size on screen, and an export scales the cells with the pixels rather than adding more.

export interface Size { w: number; h: number }

export interface Grid {
  cols: number;
  rows: number;
  /** Cell size in output pixels (may be fractional; the shader works in floats). */
  cw: number;
  ch: number;
}

/** Columns and rows that fill `out` with cells `cellH` tall and `aspect` × as wide. */
export function gridFor(out: Size, cellH: number, aspect: number): Grid {
  const ch0 = Math.max(2, cellH), cw0 = Math.max(1, ch0 * aspect);
  const cols = Math.max(1, Math.round(out.w / cw0));
  const rows = Math.max(1, Math.round(out.h / ch0));
  return { cols, rows, cw: out.w / cols, ch: out.h / rows };
}

/** The same grid drawn into a larger (or smaller) output: identical columns and rows, scaled cells. */
export function scaleGrid(g: Grid, out: Size): Grid {
  return { cols: g.cols, rows: g.rows, cw: out.w / g.cols, ch: out.h / g.rows };
}

export const EXPORT_HEIGHTS = [
  { id: '720', label: '720p', h: 720 },
  { id: '1080', label: '1080p', h: 1080 },
  { id: '1440', label: '1440p', h: 1440 },
  { id: '2160', label: '4K', h: 2160 },
] as const;

/** Output size at a given height with the view's aspect ratio, even-sized (video encoders want even). */
export function exportSize(view: Size, h: number, maxSide = 8192): Size {
  const aspect = view.w / view.h;
  let H = h, W = Math.round(H * aspect);
  const over = Math.max(W, H) / maxSide;
  if (over > 1) { W = Math.floor(W / over); H = Math.floor(H / over); }
  return { w: W - (W % 2), h: H - (H % 2) };
}

/**
 * How a source of size `src` sits in a view of size `view`: `cover` fills and crops, `contain` fits
 * and letterboxes. Returns the scale and offset that map view UV (0..1) to source UV.
 */
export function fit(src: Size, view: Size, mode: 'cover' | 'contain'): [number, number, number, number] {
  const sa = src.w / src.h, va = view.w / view.h;
  let sx = 1, sy = 1;
  const wider = sa > va;
  if (mode === 'cover') { if (wider) sx = va / sa; else sy = sa / va; }
  else { if (wider) sy = sa / va; else sx = va / sa; }
  return [sx, sy, (1 - sx) / 2, (1 - sy) / 2];
}

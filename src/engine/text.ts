// Plain-text export. The cell pass writes each cell's glyph index into its alpha channel; reading that
// texture back gives the picture as text, one line per row.

/**
 * `cells` is RGBA bytes for a cols × rows texture as WebGL reads it (bottom row first). Index 0 is the
 * blank. Trailing blanks are trimmed from each line.
 */
export function cellsToText(cells: Uint8Array, cols: number, rows: number, glyphs: string[]): string {
  const lines: string[] = [];
  for (let r = rows - 1; r >= 0; r--) {
    let line = '';
    for (let c = 0; c < cols; c++) line += glyphs[cells[(r * cols + c) * 4 + 3]] ?? ' ';
    lines.push(line.replace(/\s+$/, ''));
  }
  return lines.join('\n') + '\n';
}

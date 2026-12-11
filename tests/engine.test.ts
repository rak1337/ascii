import { describe, expect, it } from 'vitest';
import { CHARSETS, rankByInk, uniqueChars } from '../src/engine/charsets';
import { exportSize, fit, gridFor, scaleGrid } from '../src/engine/grid';
import { cellsToText } from '../src/engine/text';

describe('charsets', () => {
  it('orders glyphs by ink, blank first, ties in typed order', () => {
    expect(rankByInk(['@', ' ', '.', ':', '1', '7'], [0.5, 0, 0.05, 0.1, 0.2, 0.2])).toEqual([' ', '.', ':', '1', '7', '@']);
  });
  it('keeps the blank first even if it measured some ink', () => {
    expect(rankByInk(['.', ' '], [0.01, 0.3])[0]).toBe(' ');
  });
  it('rejects mismatched ink lists', () => {
    expect(() => rankByInk(['a', 'b'], [1])).toThrow();
  });
  it('dedupes custom sets, keeping order', () => {
    expect(uniqueChars('aab a')).toEqual(['a', 'b', ' ']);
  });
  it('every preset starts with a blank and fits a byte index with room for edge glyphs', () => {
    for (const c of CHARSETS) {
      const u = uniqueChars(c.chars);
      expect(u[0]).toBe(' ');
      expect(u.length + 4).toBeLessThanOrEqual(255);
    }
  });
});

describe('grid', () => {
  it('fills the output with whole cells', () => {
    const g = gridFor({ w: 1920, h: 1080 }, 12, 0.6);
    expect(g.cols).toBe(267);
    expect(g.rows).toBe(90);
    expect(g.cols * g.cw).toBeCloseTo(1920);
    expect(g.rows * g.ch).toBeCloseTo(1080);
  });
  it('an export keeps the same columns and rows, with bigger cells', () => {
    const g = gridFor({ w: 1280, h: 720 }, 10, 0.6);
    const big = scaleGrid(g, { w: 3840, h: 2160 });
    expect([big.cols, big.rows]).toEqual([g.cols, g.rows]);
    expect(big.ch).toBeCloseTo(g.ch * 3);
  });
  it('export sizes keep the aspect and are even', () => {
    expect(exportSize({ w: 1600, h: 900 }, 2160)).toEqual({ w: 3840, h: 2160 });
    const odd = exportSize({ w: 1000, h: 777 }, 1080);
    expect(odd.w % 2).toBe(0);
    expect(odd.h % 2).toBe(0);
  });
  it('export sizes respect the GPU limit', () => {
    const s = exportSize({ w: 4000, h: 1000 }, 2160, 4096);
    expect(Math.max(s.w, s.h)).toBeLessThanOrEqual(4096);
  });
  it('cover crops the wider side, contain letterboxes', () => {
    const [sx, sy, ox, oy] = fit({ w: 2000, h: 1000 }, { w: 1000, h: 1000 }, 'cover');
    expect([sx, sy]).toEqual([0.5, 1]);
    expect([ox, oy]).toEqual([0.25, 0]);
    const c = fit({ w: 2000, h: 1000 }, { w: 1000, h: 1000 }, 'contain');
    expect([c[0], c[1]]).toEqual([1, 2]);
    expect(c[3]).toBe(-0.5);
  });
});

describe('text export', () => {
  it('reads rows top first and trims trailing blanks', () => {
    // 3 × 2 cells, bottom row first as WebGL returns them. Index in alpha.
    const px = new Uint8Array(3 * 2 * 4);
    const set = (c: number, r: number, i: number) => { px[(r * 3 + c) * 4 + 3] = i; };
    set(0, 1, 2); set(1, 1, 1); // top row: "@."
    set(2, 0, 2); // bottom row: "  @"
    expect(cellsToText(px, 3, 2, [' ', '.', '@'])).toBe('@.\n  @\n');
  });
});

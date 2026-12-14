//! Offline driver for the quality benchmark (motion/bench/score.py).
//! Usage: render_cells GLYPHS IMAGE COLS ROWS ASPECT [p=v ...] > cells.bin
//!   GLYPHS: u32 n, w, h, then n*w*h alpha bytes
//!   IMAGE:  u32 w, h, then w*h*4 RGBA bytes
//! Writes the cell buffer (two u32 per cell) for one Still frame to stdout.
use ascii_core::*;
use std::io::{Read, Write};

fn read(path: &str) -> Vec<u8> {
    let mut v = Vec::new();
    std::fs::File::open(path).unwrap().read_to_end(&mut v).unwrap();
    v
}
fn u32at(b: &[u8], i: usize) -> usize {
    u32::from_le_bytes([b[i], b[i + 1], b[i + 2], b[i + 3]]) as usize
}

fn main() {
    let a: Vec<String> = std::env::args().collect();
    let g = read(&a[1]);
    let im = read(&a[2]);
    let (cols, rows): (usize, usize) = (a[3].parse().unwrap(), a[4].parse().unwrap());
    let mut e = Engine::new();
    e.p[P_ASPECT] = a[5].parse().unwrap();
    e.p[P_MODE] = 0.0;
    e.p[P_SHIMMER] = 0.0;
    for kv in &a[6..] {
        let (k, v) = kv.split_once('=').unwrap();
        e.p[k.parse::<usize>().unwrap()] = v.parse().unwrap();
    }
    e.set_glyphs(u32at(&g, 0), u32at(&g, 4), u32at(&g, 8), &g[12..]);
    e.set_image(u32at(&im, 0), u32at(&im, 4), &im[8..]);
    e.layout(cols, rows);
    e.frame(0.0);
    let out: Vec<u8> = e.out().iter().flat_map(|v| v.to_le_bytes()).collect();
    std::io::stdout().write_all(&out).unwrap();
}

# ascii motion

Pictures and video turned into living ASCII art in the browser: characters that follow the picture's edges,
move in ten motion modes, and draw as glyphs, tinted tiles or wind-blown strokes. Nothing is uploaded.

**Live:** https://ascii.rakshak.dev/motion

![Jellyfish drawn as tinted ASCII tiles](docs/prev-jelly-tiles.png)

## Quick start

Open [ascii.rakshak.dev/motion](https://ascii.rakshak.dev/motion) and pick a sample, drop in a picture or video, or start the camera.

## Features

- **Sources:** eight built-in samples (five real photos), any picture or video you open, drop or paste, your camera (front or
  back), or a word you type.
- **Shape-aware glyphs:** each cell picks the character whose ink shape fits it best, so edges read as
  `/`, `_`, `]` and `^` instead of only a brightness ramp. Character sets: Photo (the default, tuned on
  real photos), Full ASCII, Soft, Lines, Minimal, Tiles and Blocks.
- **Photo-grade tone:** adaptive local contrast (CLAHE), a detail boost and a texture-calming gate keep
  faces, skies and highlights readable instead of filling them with `$` and `@`. Three sliders tune them.
- **Styles:** Glyphs; Tiles (each character on its own tinted square over a faint grid, with rare
  accent colours); Strokes (short rounded strokes that follow the picture's grain).
- **Motion:** `1` Still, `2` Breathe, `3` Flow, `4` Ripple (click to drop ripples), `5` Parallax (follows
  the pointer), `6` Decode, `7` Rain, `8` Glitch, `9` Wind, `0` Drift.
- **Looks:** Classic, Tiles and Wind strokes set many controls at once.
- **Colour:** the picture's own colours with a vivid lift, or a three-stop palette.
- **Export:** PNG up to 4K, a video recording (WebM or MP4, up to 60 s), plain text, a `.txt` file or
  coloured HTML. On phones these open the share sheet.
- **Share:** one button copies a link that brings back the same mode, look and sliders.
- **Any device:** works on phones and tablets with touch, pinch to zoom, full screen and 44 px targets,
  and can be added to the home screen. It drops detail by itself to keep slow devices smooth.
- **Robust:** clear messages for empty, broken or unsupported files, huge photos decoded at a safe size,
  and recovery when the GPU resets.

## Usage

Keys: `1` to `9` and `0` pick a motion mode, `Space` pauses, `S` saves a PNG, `R` records, `C` starts the
camera, `F` goes full screen.

## How it works

The engine is a Rust crate with no dependencies, compiled to a 63 KB WebAssembly module with SIMD.

1. **Glyph shapes.** Each character is drawn once in the page's font and its ink is measured on a 2×3
   grid, giving it a six-number shape.
2. **Layout.** The picture is averaged into 2×3 sub-cells per character cell, then tone-mapped: a
   difference-of-Gaussians detail boost, contrast-limited adaptive histogram equalisation over a grid of
   tiles (interpolated between tiles, eased frame to frame for video), and auto-levels. A blurred-luminance
   depth guess and a flow field from a smoothed structure tensor come from the toned picture.
3. **Every frame,** in Rust: the motion mode moves each cell's sample point, six bilinear samples give
   the cell's shape, a Wiener-style gate (s²/(s²+τ²)) calms flat texture, directional contrast sharpens
   edges, and a lazily filled 16M-entry lookup table returns the best glyph.
   The match is the exact squared error at viewing distance: tone is scaled to the densest glyph's
   coverage, and each glyph also pays for the ink detail that its 2×3 shape cannot show (its blurred
   bitmap's energy inside each sub-cell, worked out once per font). That stops flat areas turning into
   letter soup. Colour is added and each cell is packed into two 32-bit words.
4. **GPU.** One full-screen shader reads the packed cells and a glyph atlas. WebGPU first, then WebGL2,
   then Canvas2D, so every browser gets a picture.

JavaScript reads the cells straight out of wasm memory: no copies and no wasm-bindgen glue.

**Speed:** engine time per frame, Flow mode, one thread of a 2.3 GHz Xeon in Node 22.

| Grid | Characters | ms per frame |
|---|---|---|
| 120×40 | 4,800 | 0.91 |
| 240×80 | 19,200 | 3.71 |
| 400×140 | 56,000 | 10.36 |

Wind strokes take 1.88 ms at 240×80, because strokes skip the glyph search.

Video and camera frames update the picture in place instead of re-laying out the grid, which roughly
halves that step (640×360 frames, headless Chromium):

| Grid | Full layout | In-place update |
|---|---|---|
| 120×40 | 1.50 ms | 1.09 ms |
| 240×80 | 3.46 ms | 1.85 ms |
| 400×140 | 10.28 ms | 4.95 ms |

The first visit downloads about 50 KB compressed; the wasm module and samples are cached for good.

## Quality benchmark

`bench/score.py` renders eight public-domain and CC0 photos through the engine offline
(`core/examples/render_cells.rs`), blurs the drawing and the photo to viewing distance and scores them
with SSIM and edge correlation. Mean over the eight photos at 120 columns:

| Engine | SSIM | Edges |
|---|---|---|
| 1.0.0, page defaults | 0.597 | 0.357 |
| 1.1.0, page defaults | 0.669 | 0.601 |

```
cd motion/core && cargo build --release --example render_cells
python3 motion/bench/score.py target/release/examples/render_cells photo1.png photo2.jpg --cols 120
```

## Photo credits

The photo samples come from the scikit-image test data: astronaut Eileen Collins and the rocket launch
(NASA and SpaceX, public domain), the Hubble deep field (NASA, public domain), Chelsea the cat (Stefan
van der Walt, CC0) and the coffee cup (Rachel Michetti, CC0). Moon, Jellyfish and Grass are drawn by
`web/make_samples.py`.

## Development

```
rustup target add wasm32-unknown-unknown
cargo install wasm-opt
python3 motion/web/build.py                          # writes public/motion/
SINGLE=1 DIST=/tmp/one python3 motion/web/build.py   # one self-contained index.html
cd motion/core && cargo test --release
```

`public/motion/` is committed, so the site's normal build serves it at `/motion` with no Rust
toolchain needed on Cloudflare. Rebuild and commit it after changing anything under `motion/`.

Layout: `core/src/lib.rs` is the engine. `web/render.js` holds the three renderers, `web/app.js` the
page logic, `web/page.html` the template, and `web/make_samples.py` draws the Moon, Jellyfish and Grass samples.

## Releases and deployment

- The engine is tagged `motion-vX.Y.Z`, separate from the main app's versions; each release is described in
  [CHANGELOG.md](CHANGELOG.md).
- It ships with the main site: `public/motion/` is committed, and Cloudflare Workers Builds deploys every push to
  `main` to ascii.rakshak.dev.

## Contributing

Issues and pull requests are welcome. Run `cargo test --release` in `motion/core` and rebuild `public/motion/` before
opening one.

## License

MIT, see [LICENSE](../LICENSE).

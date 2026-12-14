# ascii

Pictures, video and the camera turned into ASCII art and ASCII motion, in the browser, up to 4K.
Nothing is uploaded.

**Live:** https://ascii.rakshak.dev/classic (the address https://ascii.rakshak.dev opens the motion engine below)

## What it does

- **Sources:** a built-in demo, any image or video (open, drop or paste), or your camera.
- **Characters:** Classic, Detailed, Blocks, Dots, Binary, Matrix, or your own set in any order. Glyphs
  are ranked by the ink they really put on screen, so tone stays faithful.
- **Colour:** the source's own colours (with saturation and a cell tint), ink on dark or on paper,
  phosphor green or amber.
- **Tone:** contrast, brightness, gamma, ordered dither, edges drawn as `- / | \`, invert, shimmer.
- **Export:** PNG at 720p, 1080p, 1440p or 4K; plain text (copy or `.txt`); video (WebM, or MP4 on Safari).

Keys: `Space` pause, `S` PNG, `C` copy text, `R` record, `H` hide the panel.

## Motion engine

[ascii.rakshak.dev](https://ascii.rakshak.dev) opens the motion engine, a second engine, written in Rust and compiled to
WebAssembly: characters chosen by their shape, ten motion modes, and Tiles and Wind strokes looks. Its source
and README are in [`motion/`](motion/).

## How it works

Two WebGL2 passes. The cell pass runs once per character cell: it averages the source over the cell
(from a mipmap), applies tone and dither, finds edges with a Sobel filter on neighbouring cells, and
writes the colour and the glyph index. The draw pass runs per pixel and only looks the answer up in
a glyph atlas drawn at the on-screen cell size. Per-pixel cost is the same at 720p and 4K, and an
export redraws the same grid at the export size instead of scaling a screenshot.

About 10 KB of JavaScript gzipped, plus one 15 KB font.

## Develop

```
pnpm install
pnpm dev        # http://localhost:5176
pnpm test
pnpm build
```

## License

MIT

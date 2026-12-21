# ascii

Pictures, video and the camera turned into ASCII art and ASCII motion in the browser, up to 4K. Nothing is uploaded.

**Live:** [ascii.rakshak.dev](https://ascii.rakshak.dev) opens the motion engine; the original app is at
[ascii.rakshak.dev/classic](https://ascii.rakshak.dev/classic)

![A sunset drawn in coloured ASCII by the motion engine](motion/docs/prev-sunset.png)

## Quick start

Open [ascii.rakshak.dev](https://ascii.rakshak.dev), then drop in a picture or a video, or start the camera.

To run it locally:

```bash
pnpm install
pnpm dev        # http://localhost:5176
```

## Features

This repository holds two engines.

- **Motion engine** (`/`, source in [`motion/`](motion/)): written in Rust and compiled to WebAssembly. It picks each
  character by its shape, has ten motion modes, and offers Tiles and Wind strokes looks. See
  [`motion/README.md`](motion/README.md).
- **Classic app** (`/classic`, source in `src/`):
  - **Sources:** a built-in demo, any image or video (open, drop or paste), or your camera.
  - **Characters:** Classic, Detailed, Blocks, Dots, Binary, Matrix, or your own set in any order. Glyphs are ranked by
    the ink they really put on screen, so tone stays faithful.
  - **Colour:** the source's own colours (with saturation and a cell tint), ink on dark or on paper, phosphor green or
    amber.
  - **Tone:** contrast, brightness, gamma, ordered dither, edges drawn as `- / | \`, invert, shimmer.
  - **Export:** PNG at 720p, 1080p, 1440p or 4K; plain text (copy or `.txt`); video (WebM, or MP4 on Safari).

## Usage

Classic app keys: `Space` pause, `S` PNG, `C` copy text, `R` record, `H` hide the panel. The motion engine's keys are
listed in [`motion/README.md`](motion/README.md).

## How it works

The classic app uses two WebGL2 passes. The cell pass runs once per character cell: it averages the source over the
cell (from a mipmap), applies tone and dither, finds edges with a Sobel filter on neighbouring cells, and writes the
colour and the glyph index. The draw pass runs per pixel and only looks the answer up in a glyph atlas drawn at the
on-screen cell size. Per-pixel cost is the same at 720p and 4K, and an export redraws the same grid at the export size
instead of scaling a screenshot.

It is about 10 KB of JavaScript gzipped, plus one 15 KB font.

## Development

```bash
pnpm install
pnpm dev        # http://localhost:5176
pnpm test
pnpm typecheck
pnpm build      # also writes dist/version.json for the update notice
```

The motion engine's Rust build is described in [`motion/README.md`](motion/README.md). Its output in
`public/motion/` is committed, so the site build needs no Rust toolchain.

## Releases and deployment

- The classic app's version is in `package.json`. The motion engine is tagged `motion-vX.Y.Z`. Both are described in
  [CHANGELOG.md](CHANGELOG.md) and [motion/CHANGELOG.md](motion/CHANGELOG.md).
- Cloudflare Workers Builds deploys every push to `main` (`./scripts/cloudflare-build.sh`, then `npx wrangler deploy`,
  custom domain ascii.rakshak.dev). `/` redirects to `/motion/` (`public/_redirects`).
- Open pages read `/version.json` and offer a reload when a new version is live.

## Contributing

Issues and pull requests are welcome. Run `pnpm test`, `pnpm typecheck` and `pnpm build` before opening one.

## License

MIT, see [LICENSE](LICENSE).

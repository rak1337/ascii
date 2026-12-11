# ascii — Brief

The source of truth for what this project is, who it is for and how good it has to be.

## The concept (one sentence)

**A light, fast ASCII engine in the browser:** pictures, video and the camera turned into characters,
on screen at the display's full resolution and exported up to 4K, with nothing uploaded anywhere.

## Who it is for

People who want ASCII art or ASCII motion for a post, a site, a video or a poster, and the owner's
portfolio (ascii.rakshak.dev), where it has to feel as considered as the rest of rakshak.dev.

## Quality bar

- **Crisp at any size.** The glyph atlas is drawn at the cell size it is shown at; a 4K export redraws
  the same grid at 4K, it never upscales a screen capture.
- **Faithful tone.** Glyphs are ordered by the ink they actually put on screen in the font in use, not
  by a hand-typed ramp. Dithering blends neighbouring glyphs without lifting true black or white.
- **Light.** About 10 KB of JavaScript gzipped plus one 15 KB font. No framework. First paint before
  the GPU has done anything.
- **Fast.** Work per character cell happens once per cell (cell pass); the per-pixel pass is a texel
  fetch and one atlas sample, so 4K costs only the pixels. Stills render only when something changes.
- **Private.** Files, the camera and exports stay in the browser. No uploads, no accounts.

## What exists (v0.1)

- Sources: built-in demo (a lit torus, after donut.c), image or video file (open, drop, paste), camera.
- Characters: Classic, Detailed, Blocks, Dots, Binary, Matrix, or your own; cell size 4–40 px.
- Colour: source colour (with saturation and a cell tint), ink (dark or paper), phosphor, amber.
- Tone: contrast, brightness, gamma, ordered dither, Sobel edges drawn as - / | \, invert, shimmer.
- Export: PNG at 720p to 4K, plain text (copy or .txt), video recording (WebM, MP4 on Safari).

## Next (in order)

1. Motion for stills beyond shimmer: slow drift and zoom, a scan-line reveal.
2. GIF and image-sequence export; record a fixed duration at a fixed frame rate, frame-exact.
3. Per-region colour palettes (gradient maps), and a duotone mode.
4. Text in, art out: type a word and render it large in characters of a chosen set.
5. A share link that encodes the settings (never the picture).

## Out of scope

Server-side processing, accounts, a gallery, AI generation.

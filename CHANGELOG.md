# Changelog

## 0.1.2 (2026-12-30)

- Recording a still picture gives a video of the full length, not a single frame.
- Space presses the button you reached with Tab. Everywhere else it still pauses.

## 0.1.1 (2026-12-21)

- Hosting: back on Cloudflare Workers; ascii.rakshak.dev opens the motion engine, v0.1 at `/classic`.
- README (and the motion engine's README) rewritten in the standard layout shared by all rakshak.dev projects. The
  repository's website link now points at ascii.rakshak.dev.

## 0.1.0 (2026-12-12)

First version.

- Sources: built-in demo (a lit torus), image or video files (open, drop, paste), the camera.
- Six character sets plus your own, ordered by measured ink; cell size 4–40 px.
- Colour modes: source colour with saturation and cell tint, ink (dark or paper), phosphor, amber.
- Tone: contrast, brightness, gamma, ordered dither that leaves true black and white alone, Sobel
  edges as line glyphs, invert, shimmer for stills.
- Export: PNG up to 4K (the same grid redrawn at export size), plain text, video recording.
- Two-pass WebGL2 renderer; stills only redraw when something changes.
- Settings remembered on the device; update notice when a new version is deployed.

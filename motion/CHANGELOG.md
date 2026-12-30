# Changelog

Releases of the motion engine are tagged `motion-vX.Y.Z`, separate from the main app's versions.

## motion 1.1.1 (2026-12-30)

- Chrome, Edge and Android now say plainly that they cannot read HEIC photos.
- Ctrl and Cmd shortcuts belong to the browser again: Ctrl+C copies your selection, not the art.
- Space presses the button you reached with Tab. Everywhere else it still pauses.
- The coloured HTML export has no stray closing tags.
- A broken share link no longer stops the page from starting.
- Parallax uses the depth of the picture on screen, not of an older video frame.

## motion 1.1.0 (2026-12-14)

Much better ASCII from real photos.

- Adaptive tone mapping: CLAHE local contrast, a detail boost and a texture-calming gate, each with a slider.
- Glyph matching scores the exact error at viewing distance, so bright areas no longer collapse into `$` and `@`
  and flat areas no longer fill with random letters.
- New default Photo character set, tuned on real photos.
- On eight test photos, SSIM rises from 0.597 to 0.669 and edge correlation from 0.357 to 0.601.
- Real photo samples (astronaut, cat, coffee, rocket, Hubble deep field) replace two synthetic ones.
- A quality benchmark: `bench/score.py` with the `render_cells` example.
- Saved settings from 1.0.0 are reset once so the new defaults show.

## motion 1.0.0 (2026-12-12)

First release, served at https://ascii.rakshak.dev/motion.

- Rust engine compiled to a 53 KB SIMD WebAssembly module, with shape-aware glyph matching.
- WebGPU, WebGL2 and Canvas2D renderers.
- Ten motion modes and three looks: Classic, Tiles and Wind strokes.
- Pictures, video, camera and typed text as sources.
- Export to PNG up to 4K, video, text and coloured HTML.
- Shareable settings links and an installable app on phones.
- Works on phones and tablets, adapts detail on slow devices, and recovers from bad files and GPU resets.
- About twice as fast per video and camera frame through in-place updates.
- Fixes a start-up crash when wasm memory grew before the first frame.

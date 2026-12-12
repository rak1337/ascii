# Changelog

Releases of the motion engine are tagged `motion-vX.Y.Z`, separate from the main app's versions.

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

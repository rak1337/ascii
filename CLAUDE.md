# ascii

Read `BRIEF.md` before any work. It holds the concept, the quality bar and what comes next.

## Working rules

- One feature per session. Get it working, measured and shipped before starting the next.
- Pure logic (charsets, grid and export sizing, text export) is test-first in Vitest (`tests/`).
- Visual work is checked by running the app, taking a screenshot (and a full-size crop of a 4K
  export) and critiquing it against `BRIEF.md` before calling it done.
- Performance is measured, not assumed: count drawn frames or time passes with a readPixels sync.
  Counting requestAnimationFrame ticks says nothing about what was drawn.
- Keep it light: no UI framework, no runtime dependencies beyond the font.
- Nothing leaves the browser. No uploads, no analytics.

## Commands

- `pnpm dev`: http://localhost:5176 (port in `.claude/launch.json`).
- `pnpm test`, `pnpm typecheck`, `pnpm build` (stamps `dist/version.json` for the update notice).

## Layout

- `src/engine/`: the engine, no DOM beyond canvases.
  - `charsets.ts`: presets and ink ordering. `atlas.ts`: glyph atlas and ink measurement.
  - `grid.ts`: grid, export and fit maths. `text.ts`: cell texture to text.
  - `shaders.ts`: CELL (per cell: tone, dither, edges, glyph index), DRAW (per pixel), DEMO.
  - `renderer.ts`: WebGL2 resources and the two passes; all picture state is in `Settings`.
- `src/sources.ts`: demo, file (image or video), camera, paste and drop.
- `src/export.ts`: PNG, text, video recording. `src/ui/panel.ts`: control helpers.
- `src/main.ts`: wiring, frame loop, keys.

## Deploy

Vercel, from `main` (`vercel.json`: build `./scripts/cloudflare-build.sh`, output `dist/`, headers from
`public/_headers`), custom domain ascii.rakshak.dev. `/` redirects to the motion app at `/motion/`; the original
v0.1 app is served at `/classic`. Moved from Cloudflare Workers on 2026-12-14 because
Cloudflare's free plan served visitors in India from Paris. `wrangler.toml` stays for a workers.dev
fallback and claims no domain. Version in `package.json`, changes in `CHANGELOG.md`.

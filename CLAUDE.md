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
- Nothing leaves the browser. No uploads, no analytics beyond the Cloudflare beacon.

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

Cloudflare Workers Builds from `main`: build `./scripts/cloudflare-build.sh`, deploy
`npx wrangler deploy` (`wrangler.toml`, custom domain ascii.rakshak.dev). `/` redirects to the motion app at
`/motion/` (`public/_redirects`); the original v0.1 app is served at `/classic`. Version in `package.json`,
changes in `CHANGELOG.md`.

## Merging and CI

- Merge only when every check on the pull request's latest commit has finished and passed. A check that is already red
  on `main` still blocks the merge. If the cause is a clear bug that you can fix and verify, fix it in its own pull
  request first. If the fix would change design, dependencies or anything else nobody asked for, leave this one open
  and say which check is red and what you would change. Do not loosen or skip a check to get there.
- In cloud sessions `gh pr`, `gh issue` and `gh release list` can fail because they need GraphQL. Use REST:
  `gh api repos/{owner}/{repo}/pulls -f title=... -f head=... -f base=main -f body=...`.
- To wait for CI, follow the run itself (`gh run watch <id>`) instead of sleeping for a fixed time.

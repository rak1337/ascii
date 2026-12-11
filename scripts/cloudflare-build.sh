#!/usr/bin/env bash
# Build ascii.rakshak.dev. Used by Cloudflare Workers Builds; also works locally. Output: ./dist
set -euo pipefail
cd "$(dirname "$0")/.."
PNPM="npx -y pnpm@10.28.0"
$PNPM install --frozen-lockfile
$PNPM build

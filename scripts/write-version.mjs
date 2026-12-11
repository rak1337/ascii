#!/usr/bin/env node
// Writes <outDir>/version.json and stamps <meta name="app-build"> into every HTML file in outDir,
// so update-notice.js can tell a stale page from a fresh one.
// Usage: node write-version.mjs <outDir> [version]
// Version comes from the argument, else package.json, else Cargo.toml, else "0.0.0".
import { existsSync, readFileSync, writeFileSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { execSync } from "node:child_process";
import { join } from "node:path";

const out = process.argv[2] || "dist";
let version = process.argv[3];
if (!version && existsSync("package.json")) version = JSON.parse(readFileSync("package.json", "utf8")).version;
if (!version && existsSync("Cargo.toml")) version = readFileSync("Cargo.toml", "utf8").match(/^version\s*=\s*"([^"]+)"/m)?.[1];
version ||= "0.0.0";

let commit = process.env.WORKERS_CI_COMMIT_SHA || process.env.GITHUB_SHA || process.env.CF_PAGES_COMMIT_SHA || "";
if (!commit) {
  try { commit = execSync("git rev-parse HEAD", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim(); } catch {}
}
const builtAt = new Date().toISOString();
const id = /^[0-9a-f]{7,}$/i.test(commit) ? commit.slice(0, 12) : builtAt.replace(/[^0-9]/g, "").slice(0, 14);
const info = { version, commit: commit.slice(0, 12), builtAt, build: `${version}+${id}` };

mkdirSync(out, { recursive: true });
writeFileSync(join(out, "version.json"), JSON.stringify(info, null, 2) + "\n");

const tag = `<meta name="app-build" content="${info.build}">`;
let stamped = 0;
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (name.endsWith(".html")) {
      let html = readFileSync(p, "utf8").replace(/<meta name="app-build"[^>]*>\s*/g, "");
      if (/<\/head>/i.test(html)) { html = html.replace(/<\/head>/i, `  ${tag}\n</head>`); writeFileSync(p, html); stamped++; }
    }
  }
};
walk(out);
console.log(`version.json: ${info.build} (stamped ${stamped} HTML file${stamped === 1 ? "" : "s"})`);

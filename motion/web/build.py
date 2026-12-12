#!/usr/bin/env python3
"""Build the single-file page: compile the Rust core to wasm, optimise it,
inline it (base64) with the JS and the sample images into dist/index.html.

  python3 motion/web/build.py     # from the repo root; writes public/motion/index.html
Needs: rustup target wasm32-unknown-unknown, wasm-opt (cargo install wasm-opt).
"""
import base64, json, os, re, subprocess, sys
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
CORE = os.path.join(ROOT, 'core')
TARGET = os.environ.get('CARGO_TARGET_DIR', os.path.expanduser('~/build/target'))
DIST = os.environ.get('DIST', os.path.join(ROOT, '..', 'public', 'motion'))
WASM_OUT = os.path.join(TARGET, 'ascii_core.opt.wasm')
os.makedirs(DIST, exist_ok=True)

env = dict(os.environ, CARGO_TARGET_DIR=TARGET)
subprocess.run(['cargo', 'build', '--release', '--target', 'wasm32-unknown-unknown'], cwd=CORE, env=env, check=True)
raw = os.path.join(TARGET, 'wasm32-unknown-unknown', 'release', 'ascii_core.wasm')
opt = WASM_OUT
subprocess.run(['wasm-opt', '-O3', '--enable-simd', '--enable-bulk-memory', '--enable-nontrapping-float-to-int',
                '--enable-sign-ext', raw, '-o', opt], check=True)
wasm_b64 = base64.b64encode(open(opt, 'rb').read()).decode()

samples = {}
for n in ['moon', 'sunset', 'spheres', 'jelly', 'grass']:
    p = os.path.join(HERE, f'sample-{n}.jpg')
    samples[n] = 'data:image/jpeg;base64,' + base64.b64encode(open(p, 'rb').read()).decode()

bench_path = os.path.join(HERE, 'bench.json')
bench = json.load(open(bench_path)) if os.path.exists(bench_path) else []

def strip_module(src):
    src = re.sub(r'^import .*?;\s*$', '', src, flags=re.M)
    return re.sub(r'^export ', '', src, flags=re.M)

js = strip_module(open(os.path.join(HERE, 'render.js')).read()) + '\n' + strip_module(open(os.path.join(HERE, 'app.js')).read())
page = open(os.path.join(HERE, 'page.html')).read()
page = (page.replace('%%WASM%%', wasm_b64)
            .replace('%%SAMPLES%%', json.dumps(samples))
            .replace('%%BENCH%%', json.dumps(bench))
            .replace('%%APP%%', js))
out = os.path.join(DIST, 'index.html')
open(out, 'w').write(page)
print(f'wasm {os.path.getsize(opt)} bytes, page {len(page)} bytes -> {out}')

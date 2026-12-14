#!/usr/bin/env python3
"""Build the page: compile the Rust core to wasm, optimise it, and write the site.

  python3 motion/web/build.py            # from the repo root; writes public/motion/
  SINGLE=1 DIST=out python3 motion/web/build.py   # one self-contained index.html

The site is index.html (about 50 KB) plus ascii_core.wasm and samples/*.jpg, each
with a content hash in its URL so browsers can cache them for good.
Needs: rustup target wasm32-unknown-unknown, wasm-opt (cargo install wasm-opt).
"""
import base64, hashlib, json, os, re, shutil, subprocess, sys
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
SINGLE = os.environ.get('SINGLE') == '1'
short = lambda b: hashlib.sha256(b).hexdigest()[:10]
wasm = open(opt, 'rb').read()

samples = {}
if not SINGLE:
    shutil.rmtree(os.path.join(DIST, 'samples'), ignore_errors=True)
    os.makedirs(os.path.join(DIST, 'samples'))
for n in ['astronaut', 'cat', 'coffee', 'rocket', 'hubble', 'moon', 'jelly', 'grass']:
    b = open(os.path.join(HERE, f'sample-{n}.jpg'), 'rb').read()
    if SINGLE:
        samples[n] = 'data:image/jpeg;base64,' + base64.b64encode(b).decode()
    else:
        open(os.path.join(DIST, 'samples', f'{n}.jpg'), 'wb').write(b)
        samples[n] = f'samples/{n}.jpg?v={short(b)}'
if SINGLE:
    wasm_src = 'data:application/wasm;base64,' + base64.b64encode(wasm).decode()
else:
    open(os.path.join(DIST, 'ascii_core.wasm'), 'wb').write(wasm)
    wasm_src = f'ascii_core.wasm?v={short(wasm)}'
    for f in ['manifest.webmanifest', 'icon-192.png', 'icon-512.png']:
        shutil.copy(os.path.join(HERE, f), os.path.join(DIST, f))

bench_path = os.path.join(HERE, 'bench.json')
bench = json.load(open(bench_path)) if os.path.exists(bench_path) else []

def strip_module(src):
    src = re.sub(r'^import .*?;\s*$', '', src, flags=re.M)
    return re.sub(r'^export ', '', src, flags=re.M)

js = strip_module(open(os.path.join(HERE, 'render.js')).read()) + '\n' + strip_module(open(os.path.join(HERE, 'app.js')).read())
page = open(os.path.join(HERE, 'page.html')).read()
if SINGLE:
    page = page.replace('<script defer src="/update-notice.js"></script>\n', '')
page = (page.replace('%%WASM%%', wasm_src)
            .replace('%%SAMPLES%%', json.dumps(samples))
            .replace('%%BENCH%%', json.dumps(bench))
            .replace('%%APP%%', js))
out = os.path.join(DIST, 'index.html')
open(out, 'w').write(page)
print(f'wasm {len(wasm)} bytes, page {len(page.encode())} bytes -> {out}')

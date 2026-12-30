// Page controller: loads the Rust/wasm core, feeds it images and glyph
// shapes, runs the frame loop and hands the cell buffer to the GPU.
import { makeWebGPU, makeWebGL2, makeCanvas2D } from './render.js';

const $ = s => document.querySelector(s);
const P = { MODE: 0, SPEED: 1, AMOUNT: 2, CRISP: 3, CONTRAST: 4, BRIGHT: 5, GAMMA: 6, CMODE: 7, VIVID: 8, BGFILL: 9, INVERT: 10, PX: 11, PY: 12, PACT: 13, STOPS: 14, SHIMMER: 23, AUTO: 24, ASPECT: 25, CAMX: 26, CAMY: 27, STYLE: 28, ACCENT: 29, LEAN: 30, EQ: 31, DETAIL: 32, STRUCT: 33, DIFFUSE: 34, SIMPLE: 35 };

const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => String.fromCharCode(a + i)).join('');
const SETS = {
  // Chosen by measurement (motion/bench): a density ramp plus line glyphs for
  // edges scores best against real photos, and reads as a picture, not as letters.
  photo: { name: 'Photo (sharpest)', chars: ' .,:;-=+*#%@|/\\_()<>^v[]{}`!lLJ' },
  full: { name: 'Full ASCII', chars: range(32, 126) },
  clean: { name: 'Soft', chars: " .,:;'`^-~_=+<>!?|/\\()[]{}icrsvxzoaenumwqpdbkhgyjltfIJLTYZOQCUSXVAKHMNWBRDEPG0123456789#%&$@*" },
  lines: { name: 'Lines', chars: " .,'`-_~=:;!|/\\()<>^vx+*" },
  minimal: { name: 'Minimal', chars: ' .:-=+*#%@' },
  tile: { name: 'Tiles', chars: " .'`:;-to%SX@#8" },
  blocks: { name: 'Blocks', chars: ' ▘▝▀▖▌▞▛▗▚▐▜▄▙▟█░▒▓' },
};
const PALETTES = {
  image: { name: 'Image colour', cmode: 0, bg: [0.027, 0.03, 0.036] },
  phosphor: { name: 'Phosphor', cmode: 1, bg: [0.01, 0.025, 0.018], stops: [[0.0, 0.08, 0.04], [0.12, 0.85, 0.42], [0.85, 1.0, 0.9]] },
  amber: { name: 'Amber', cmode: 1, bg: [0.03, 0.018, 0.0], stops: [[0.12, 0.05, 0.0], [1.0, 0.58, 0.1], [1.0, 0.94, 0.78]] },
  ice: { name: 'Ice', cmode: 1, bg: [0.01, 0.018, 0.04], stops: [[0.02, 0.08, 0.2], [0.32, 0.62, 1.0], [0.92, 0.97, 1.0]] },
  ember: { name: 'Ember', cmode: 1, bg: [0.03, 0.0, 0.05], stops: [[0.25, 0.02, 0.35], [0.95, 0.25, 0.2], [1.0, 0.92, 0.55]] },
  jelly: { name: 'Deep sea', cmode: 1, bg: [0.028, 0.036, 0.05], stops: [[0.05, 0.16, 0.22], [0.36, 0.78, 0.8], [0.84, 0.82, 1.0]] },
  paper: { name: 'Ink on paper', cmode: 1, bg: [0.93, 0.9, 0.84], invert: 1, noglow: 1, stops: [[0.2, 0.18, 0.17], [0.14, 0.12, 0.12], [0.05, 0.05, 0.07]] },
};
const MODES = ['Still', 'Breathe', 'Flow', 'Ripple', 'Parallax', 'Decode', 'Rain', 'Glitch', 'Wind', 'Drift'];
const STYLES = ['Glyphs', 'Tiles', 'Strokes'];
// Looks set several controls at once. They only change settings, never the picture you uploaded.
const LOOKS = {
  classic: { name: 'Classic', hint: 'Coloured characters chosen by shape, with a soft glow.', sample: 'astronaut',
    set: { style: 0, set: 'photo', palette: 'image', mode: 2, size: 11, crisp: 1, contrast: 1, bright: 1.05, gamma: 0.8, vivid: 0.55, bgfill: 0.1, glow: 0.6, vig: 0.35, life: 0.25, amount: 0.6, accent: 0, eq: 0.5, detail: 1.2, struct: 0.8 } },
  tiles: { name: 'Tiles', hint: 'Each character sits on its own tinted square over a faint grid, drifting slowly, with the odd accent colour.', sample: 'jelly',
    set: { style: 1, set: 'tile', palette: 'image', mode: 9, size: 13, crisp: 1.8, contrast: 1.25, bright: 1.2, gamma: 0.6, vivid: 0.7, bgfill: 0, glow: 0.3, vig: 0.25, life: 0.55, amount: 0.7, accent: 0.5, eq: 0.4, detail: 0.8, struct: 0.6 } },
  grass: { name: 'Wind strokes', hint: 'Every cell becomes a short stroke that follows the grain of the picture and sways in rolling gusts.', sample: 'grass',
    set: { style: 2, set: 'full', palette: 'image', mode: 8, size: 9, crisp: 2.2, contrast: 1.4, bright: 1.2, gamma: 0.85, vivid: 0.6, bgfill: 0.35, glow: 0.15, vig: 0.3, life: 0.1, amount: 0.8, accent: 0, lean: 0.15, eq: 0.5, detail: 1, struct: 0.8 } },
};
const FONTS = ['JetBrains Mono', 'IBM Plex Mono', 'Fira Code', 'Space Mono'];
const SAMPLES = window.__SAMPLES__ || {};

const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const DEFAULTS = {
  mode: reduced ? 0 : 2, size: 11, speed: 1, amount: 0.6, crisp: 1, contrast: 1, bright: 1.05, gamma: 0.8,
  vivid: 0.55, bgfill: 0.1, glow: 0.6, vig: 0.35, life: 0.25, set: 'photo', palette: 'image', font: 'JetBrains Mono',
  auto: true, smooth: true, paused: false, sample: 'astronaut', style: 0, accent: 0, lean: 0.15, look: 'classic', eq: 0.5, detail: 1.2, struct: 0.8, simple: 1,
};
let S = { ...DEFAULTS };
try { Object.assign(S, JSON.parse(localStorage.getItem('rust-ascii-2') || '{}')); } catch {}
S.paused = false;
const save = () => { try { localStorage.setItem('rust-ascii-2', JSON.stringify({ ...S, paused: false })); } catch {} };

// ------------------------------------------------------------------ wasm
// Streamed and compiled while it downloads; falls back to a plain fetch when the
// server sends the wrong MIME type, and to bytes for the single-file build.
async function loadWasm(src) {
  if (src.startsWith('data:')) return WebAssembly.instantiate(Uint8Array.from(atob(src.slice(src.indexOf(',') + 1)), c => c.charCodeAt(0)), {});
  const res = await fetch(src);
  if (!res.ok) throw new Error(`the engine file did not load (HTTP ${res.status})`);
  try { return await WebAssembly.instantiateStreaming(res.clone(), {}); }
  catch { return WebAssembly.instantiate(await res.arrayBuffer(), {}); }
}
const { instance } = await loadWasm(window.__WASM__);
const X = instance.exports;
let buf = null, params = null;
// Read the pointer first: the first call allocates the engine and can grow memory,
// which detaches any ArrayBuffer taken before it.
const views = () => {
  const p = X.params_ptr();
  if (buf !== X.memory.buffer || !params || params.byteOffset !== p) { buf = X.memory.buffer; params = new Float32Array(buf, p, 40); }
};

// ------------------------------------------------------------------ DOM
const stage = $('#stage'), statsEl = $('#stats'), drop = $('#drop');
let canvas = $('#view');
let R = null; // renderer
let cols = 0, rows = 0, cw = 8, ch = 16, ox = 0, oy = 0, acols = 16, chars = SETS.full.chars;
let advRatio = 0.6;
let img = null; // { w, h, data } or video
let video = null, vcan = null, lastVT = -1;
let needLayout = true, needGlyphs = true;

const fontStr = (px, f = S.font) => `${px}px "${f}", ui-monospace, monospace`;
const LINE = 1.16;

function measure() {
  const c = document.createElement('canvas').getContext('2d');
  c.font = fontStr(100);
  advRatio = c.measureText('M').width / 100 || 0.6;
}

// Glyph shape vectors are computed by the Rust core from these bitmaps.
function buildGlyphs() {
  chars = SETS[S.set].chars;
  const F = 40, gh = Math.round(F * LINE), gw = Math.max(4, Math.round(F * advRatio));
  const cv = document.createElement('canvas'); cv.width = gw; cv.height = gh * chars.length;
  const c = cv.getContext('2d', { willReadFrequently: true });
  c.fillStyle = '#000'; c.fillRect(0, 0, cv.width, cv.height);
  c.fillStyle = '#fff'; c.font = fontStr(F); c.textAlign = 'center'; c.textBaseline = 'middle';
  [...chars].forEach((g, i) => c.fillText(g, gw / 2, i * gh + gh / 2 + F * 0.04));
  const px = c.getImageData(0, 0, cv.width, cv.height).data;
  const ptr = X.glyph_buf(chars.length, gw, gh);
  views();
  const dst = new Uint8Array(X.memory.buffer, ptr, gw * gh * chars.length);
  for (let i = 0; i < dst.length; i++) dst[i] = px[i * 4];
  X.glyph_commit();
}

function buildAtlas() { R.setAtlas(atlasFor(cw, ch)); }
function atlasFor(cw, ch) {
  acols = 16;
  const n = chars.length, arows = Math.ceil(n / acols);
  const cv = document.createElement('canvas'); cv.width = cw * acols; cv.height = ch * arows;
  const c = cv.getContext('2d', { willReadFrequently: true });
  c.fillStyle = '#000'; c.fillRect(0, 0, cv.width, cv.height);
  const F = ch / LINE;
  c.fillStyle = '#fff'; c.font = fontStr(F); c.textAlign = 'center'; c.textBaseline = 'middle';
  [...chars].forEach((g, i) => c.fillText(g, (i % acols) * cw + cw / 2, Math.floor(i / acols) * ch + ch / 2 + F * 0.04));
  const px = c.getImageData(0, 0, cv.width, cv.height).data;
  const data = new Uint8Array(cv.width * cv.height);
  for (let i = 0; i < data.length; i++) data[i] = px[i * 4];
  return { width: cv.width, height: cv.height, data, chars: [...chars], font: fontStr(F) };
}

function layout() {
  const dpr = Math.min(devicePixelRatio || 1, 2);
  const W = Math.max(1, Math.round(stage.clientWidth * dpr)), H = Math.max(1, Math.round(stage.clientHeight * dpr));
  if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
  let size = S.size + boost;
  ch = Math.max(4, Math.round(size * dpr));
  const cwOf = h => Math.max(2, Math.round(S.style === 2 ? h * 0.72 : h / LINE * advRatio)); // strokes use squarer cells
  cw = cwOf(ch);
  const A = img ? img.w / img.h : 1;
  const fit = () => {
    const cmax = Math.floor(W / cw), rmax = Math.floor(H / ch);
    let c = cmax, r = Math.round(c * cw / (A * ch));
    if (r > rmax) { r = rmax; c = Math.round(r * ch * A / cw); }
    return [Math.max(1, c), Math.max(1, r)];
  };
  [cols, rows] = fit();
  while (cols * rows > 110000) { ch += 1; cw = cwOf(ch); [cols, rows] = fit(); }
  ox = Math.floor((W - cols * cw) / 2); oy = Math.floor((H - rows * ch) / 2);
  views(); params[P.ASPECT] = ch / cw;
  X.layout(cols, rows);
  R.setGrid(cols, rows);
  buildAtlas();
  needLayout = false;
}

function setImageData(w, h, data) {
  const ptr = X.img_buf(w, h);
  views();
  new Uint8Array(X.memory.buffer, ptr, w * h * 4).set(data);
  img = { w, h };
}

async function loadBitmap(src) {
  const MAX = 1600;
  let bm = src instanceof ImageBitmap ? src : await createImageBitmap(src);
  if (bm.width * bm.height > 40e6 && !(src instanceof ImageBitmap)) {
    // Very large photos: let the browser resize while decoding again, to save memory.
    const k = MAX / Math.max(bm.width, bm.height), w = bm.width, h = bm.height;
    bm.close?.();
    bm = await createImageBitmap(src, { resizeWidth: Math.round(w * k), resizeHeight: Math.round(h * k), resizeQuality: 'high' });
  }
  const k = Math.min(1, MAX / Math.max(bm.width, bm.height));
  const w = Math.max(1, Math.round(bm.width * k)), h = Math.max(1, Math.round(bm.height * k));
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  const c = cv.getContext('2d', { willReadFrequently: true });
  c.drawImage(bm, 0, 0, w, h);
  setImageData(w, h, c.getImageData(0, 0, w, h).data);
  stopVideo();
  needLayout = true;
}

let mirror = false, facing = 'user';
function stopVideo() {
  if (!video) return;
  video.pause();
  if (video.srcObject) { video.srcObject.getTracks().forEach(t => t.stop()); video.srcObject = null; }
  else URL.revokeObjectURL(video.src);
  video = null; mirror = false; markCamera(false);
}
function videoCanvas(max) {
  vcan = document.createElement('canvas');
  const k = Math.min(1, max / Math.max(video.videoWidth, video.videoHeight));
  vcan.width = Math.max(1, Math.round(video.videoWidth * k)); vcan.height = Math.max(1, Math.round(video.videoHeight * k));
  lastVT = -1; pumpVideo(true);
}

// Live camera: the front camera is mirrored, like a mirror. Nothing leaves the device.
async function startCamera(face = facing) {
  if (!navigator.mediaDevices?.getUserMedia) { note(isSecureContext ? 'This browser has no camera access.' : 'The camera needs the page to be opened over https.'); return; }
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: face, width: { ideal: 1280 }, height: { ideal: 720 } } });
  } catch (e) {
    note(e.name === 'NotAllowedError' ? 'Camera access was declined. You can allow it in the browser\'s site settings.' : e.name === 'NotFoundError' || e.name === 'OverconstrainedError' ? 'No camera was found.' : 'The camera could not be started.');
    return;
  }
  stopVideo();
  facing = face;
  video = document.createElement('video');
  Object.assign(video, { muted: true, playsInline: true, srcObject: stream });
  try { await video.play(); } catch {}
  if (!video.videoWidth) await new Promise(r => video.addEventListener('loadeddata', r, { once: true }));
  mirror = (stream.getVideoTracks()[0]?.getSettings().facingMode || face) !== 'environment';
  videoCanvas(640);
  S.sample = ''; markSamples(); markCamera(true);
  note('Camera on. Nothing is uploaded.');
}
function markCamera(on) {
  const b = $('#camera'); if (!b) return;
  b.setAttribute('aria-pressed', on); b.textContent = on ? 'Stop camera' : 'Camera';
  $('#flip').hidden = !on;
}

// Plain reasons for files that can't be used, instead of a crash or nothing.
function fileProblem(file) {
  const name = file.name.toLowerCase(), ua = navigator.userAgent;
  const safari = /safari/i.test(ua) && !/chrome|android/i.test(ua); // Chrome's own name ends in "Safari" too
  if (file.size === 0) return 'That file is empty.';
  if (file.size > 1024 ** 3) return 'That file is over 1 GB. Try a smaller copy.';
  if (/\.(heic|heif)$/.test(name) && !safari) return 'This browser cannot read HEIC photos. Save it as JPEG first, or open the page in Safari.';
  if (file.type && !/^(image|video)\//.test(file.type)) return "That isn't a picture or a video.";
  return '';
}

async function loadFile(file) {
  if (!file) return;
  const problem = fileProblem(file);
  if (problem) { note(problem); return; }
  try {
    if (file.type.startsWith('video/') || /\.(mp4|webm|mov|m4v|ogv)$/i.test(file.name)) {
      stopVideo();
      video = document.createElement('video');
      Object.assign(video, { muted: true, loop: true, playsInline: true, src: URL.createObjectURL(file) });
      await Promise.race([video.play(), new Promise((_, no) => setTimeout(() => no(new Error('timeout')), 8000))]);
      if (!video.videoWidth) throw new Error('no picture');
      videoCanvas(720);
      S.sample = '';
    } else {
      await loadBitmap(file);
      S.sample = '';
    }
    note(`Loaded ${file.name}`);
    markSamples();
  } catch (e) {
    stopVideo();
    note(/video/.test(file.type) ? "This browser can't play that video. MP4 (H.264) and WebM work almost everywhere." : "That file couldn't be read as a picture. JPEG, PNG, WebP, GIF and AVIF work.");
  }
}

function pumpVideo(force) {
  if (!video || video.readyState < 2) return;
  if (!force && video.currentTime === lastVT) return;
  lastVT = video.currentTime;
  const c = vcan.getContext('2d', { willReadFrequently: true });
  if (mirror) c.setTransform(-1, 0, 0, 1, vcan.width, 0);
  c.drawImage(video, 0, 0, vcan.width, vcan.height);
  c.setTransform(1, 0, 0, 1, 0, 0);
  const newSize = !img || img.w !== vcan.width || img.h !== vcan.height;
  setImageData(vcan.width, vcan.height, c.getImageData(0, 0, vcan.width, vcan.height).data);
  if (newSize || needLayout) layout(); else X.refresh();
}

async function loadSample(id) {
  const url = SAMPLES[id]; if (!url) return;
  stopVideo();
  const im = new Image(); im.src = url;
  try { await im.decode(); await loadBitmap(im); } catch { note('That sample did not load. Check the connection and try again.'); return; }
  S.sample = id; markSamples(); save();
}

// Text in, art out: words drawn large and bold, then converted like a picture.
async function loadText(text) {
  text = text.trim(); if (!text) return;
  const lines = text.split(/\n/).slice(0, 6).map(l => l.slice(0, 40));
  const F = 220, pad = 60;
  const m = document.createElement('canvas').getContext('2d');
  const font = `800 ${F}px "Space Grotesk", "IBM Plex Sans", system-ui, sans-serif`;
  m.font = font;
  const w = Math.ceil(Math.max(...lines.map(l => m.measureText(l).width))) + pad * 2, lh = F * 1.05;
  const cv = document.createElement('canvas'); cv.width = Math.min(4000, w); cv.height = Math.round(lines.length * lh + pad * 2);
  const c = cv.getContext('2d');
  c.fillStyle = '#000'; c.fillRect(0, 0, cv.width, cv.height);
  const g = c.createLinearGradient(0, 0, cv.width, cv.height);
  g.addColorStop(0, '#ffd27a'); g.addColorStop(0.5, '#ff7a59'); g.addColorStop(1, '#9b7bff');
  c.fillStyle = g; c.font = font; c.textBaseline = 'middle'; c.textAlign = 'center';
  lines.forEach((l, i) => c.fillText(l, cv.width / 2, pad + lh * (i + 0.5), cv.width - pad));
  stopVideo();
  await loadBitmap(await createImageBitmap(cv));
  S.sample = ''; markSamples();
}

// ------------------------------------------------------------------ params
function pushParams() {
  views();
  const pal = PALETTES[S.palette] || PALETTES.image;
  if (S.mode === 4 && params[P.MODE] !== 4) needLayout = true; // the engine only keeps the depth map fresh in Parallax
  params[P.MODE] = S.mode; params[P.SPEED] = 1; params[P.AMOUNT] = S.amount;
  params[P.CRISP] = S.crisp; params[P.CONTRAST] = S.contrast; params[P.BRIGHT] = S.bright; params[P.GAMMA] = S.gamma;
  params[P.CMODE] = pal.cmode; params[P.VIVID] = S.vivid; params[P.BGFILL] = S.bgfill;
  params[P.INVERT] = pal.invert ? 1 : 0; params[P.SHIMMER] = S.life; params[P.AUTO] = S.auto ? 1 : 0;
  params[P.STYLE] = S.style; params[P.ACCENT] = S.accent; params[P.LEAN] = S.lean;
  params[P.EQ] = S.eq; params[P.DETAIL] = S.detail; params[P.STRUCT] = S.struct; params[P.SIMPLE] = S.simple; params[P.DIFFUSE] = 0;
  if (pal.stops) pal.stops.forEach((s, i) => { params[P.STOPS + i * 3] = s[0]; params[P.STOPS + i * 3 + 1] = s[1]; params[P.STOPS + i * 3 + 2] = s[2]; });
  document.documentElement.style.setProperty('--stage', `rgb(${pal.bg.map(v => Math.round(v * 255))})`);
}

// ------------------------------------------------------------------ pointer
const ptr = { x: 0, y: 0, active: false, camx: 0, camy: 0, tx: 0, ty: 0 };
let ripI = 0;
function gridPos(e) {
  const r = canvas.getBoundingClientRect(), dpr = canvas.width / r.width;
  return [((e.clientX - r.left) * dpr - ox) / cw, ((e.clientY - r.top) * dpr - oy) / ch];
}
// Two fingers on the picture pinch the character size; one finger steers and drops ripples.
const touches = new Map();
let pinch = null;
function pinchDist() { const [a, b] = [...touches.values()]; return Math.hypot(a.x - b.x, a.y - b.y) || 1; }
stage.addEventListener('pointerdown', e => {
  touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (touches.size === 2) pinch = { d: pinchDist(), size: S.size };
}, true);
const lift = e => { touches.delete(e.pointerId); if (touches.size < 2 && pinch) { pinch = null; save(); } };
stage.addEventListener('pointerup', lift); stage.addEventListener('pointercancel', lift);
stage.addEventListener('pointermove', e => {
  if (touches.has(e.pointerId)) touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pinch && touches.size === 2) {
    const size = Math.round(Math.max(5, Math.min(28, pinch.size * pinchDist() / pinch.d)));
    if (size !== S.size) { S.size = size; needLayout = true; S.look = ''; markLooks(); syncUI(); }
    return;
  }
  const [x, y] = gridPos(e); ptr.x = x; ptr.y = y; ptr.active = true;
  ptr.tx = Math.max(-1, Math.min(1, (x / cols - 0.5) * 2)); ptr.ty = Math.max(-1, Math.min(1, (y / rows - 0.5) * 2));
});
stage.addEventListener('pointerleave', () => { ptr.active = false; });
stage.addEventListener('pointerdown', e => {
  if (touches.size > 1 || e.target.closest('button')) return;
  const [x, y] = gridPos(e);
  X.set_ripple(ripI++ % 8, x, y, clock);
  if (S.mode !== 3 && S.mode !== 4) { /* ripples only show in Ripple mode */ }
});

// ------------------------------------------------------------------ loop
let switching = false;
let clock = 0, last = performance.now(), ems = 0, fps = 60, frames = 0, fpsT = last, rendererName = '';
let tickErr = 0;
function tick(now) {
  try { step(now); } catch (e) { if (tickErr++ < 3) console.error(e); needLayout = true; }
  requestAnimationFrame(tick);
}
// Keep it smooth: if the frame rate stays low, characters grow a little (fewer
// to draw) until it recovers; when there is headroom again they shrink back.
let boost = 0, slowT = 0, fastT = 0;
function adapt(now, fps) {
  if (!S.smooth || S.paused || document.hidden) { slowT = fastT = 0; return; }
  if (fps < 24) { fastT = 0; if (!slowT) slowT = now; else if (now - slowT > 2500 && boost < 8) { boost++; slowT = 0; needLayout = true; if (boost === 1) note('Characters enlarged a little to keep it smooth'); } }
  else if (fps > 55 && boost > 0) { slowT = 0; if (!fastT) fastT = now; else if (now - fastT > 6000) { boost--; fastT = 0; needLayout = true; } }
  else slowT = fastT = 0;
}
function step(now) {
  const dt = Math.min(0.1, (now - last) / 1000); last = now;
  if (!S.paused) clock += dt * S.speed;
  if (video) pumpVideo(false);
  if (needGlyphs) { measure(); buildGlyphs(); needGlyphs = false; needLayout = true; }
  if (needLayout && img) layout();
  if (img && cols) {
    views();
    ptr.camx += ((ptr.active ? ptr.tx : 0) - ptr.camx) * 0.08;
    ptr.camy += ((ptr.active ? ptr.ty : 0) - ptr.camy) * 0.08;
    params[P.PX] = ptr.x; params[P.PY] = ptr.y; params[P.PACT] = ptr.active ? 1 : 0;
    params[P.CAMX] = ptr.camx; params[P.CAMY] = ptr.camy;
    const t0 = performance.now();
    X.frame(clock);
    const t1 = performance.now();
    ems = ems ? ems * 0.92 + (t1 - t0) * 0.08 : t1 - t0;
    views();
    const cells = new Uint32Array(X.memory.buffer, X.out_ptr(), cols * rows * 2);
    R.draw(cells, drawOpts());
    if (rec) rec.frame();
    if (R.lost && !switching) { switching = true; startRenderer('webgl2').then(() => { switching = false; }); }
  }
  frames++;
  if (now - fpsT > 500) { fps = frames * 1000 / (now - fpsT); frames = 0; fpsT = now; showStats(); adapt(now, fps); }
}
function drawOpts(o = {}) {
  const pal = PALETTES[S.palette] || PALETTES.image;
  return { cw, ch, ox, oy, cols, rows, acols, glow: pal.noglow ? 0 : S.glow, vig: pal.invert ? S.vig * 0.4 : S.vig, time: clock, bg: pal.bg, style: S.style, ...o };
}
function showStats() {
  statsEl.textContent = `${rendererName} · ${cols}×${rows} = ${(cols * rows).toLocaleString()} characters · engine ${ems.toFixed(2)} ms · ${Math.round(fps)} fps${boost ? ` · +${boost}px for smoothness` : ''}`;
}

// ------------------------------------------------------------------ renderer
async function startRenderer(prefer) {
  const order = prefer === 'webgl2' ? ['webgl2', 'canvas'] : ['webgpu', 'webgl2', 'canvas'];
  for (const k of order) {
    try {
      // a canvas can hold one context type, so swap in a fresh element
      rec?.stop();
      if (canvas.dataset.used) { const fresh = canvas.cloneNode(); delete fresh.dataset.used; canvas.replaceWith(fresh); canvas = fresh; }
      canvas.dataset.used = '1';
      R = null;
      R = k === 'webgpu' ? await makeWebGPU(canvas) : k === 'webgl2' ? makeWebGL2(canvas) : makeCanvas2D(canvas);
      rendererName = R.name;
      needLayout = true;
      return;
    } catch (e) { console.warn(k, e); }
  }
}

// ------------------------------------------------------------------ UI
function note(t) { const n = $('#note'); n.textContent = t; n.classList.add('on'); clearTimeout(note.t); note.t = setTimeout(() => n.classList.remove('on'), 2600); }

function markSamples() {
  document.querySelectorAll('[data-sample]').forEach(b => b.setAttribute('aria-pressed', b.dataset.sample === S.sample));
}
function markModes() {
  document.querySelectorAll('[data-mode]').forEach(b => b.setAttribute('aria-pressed', +b.dataset.mode === S.mode));
  $('#modehint').textContent = MODE_HINTS[S.mode];
}
const MODE_HINTS = [
  'Still: the clean conversion, with only the slow twinkle from Life.',
  'Breathe: a slow luminous swell and drift, like the image is alive.',
  'Flow: domain-warped noise moves the picture like heat haze or water.',
  'Ripple: waves from the centre or your pointer. Click to drop a ring.',
  'Parallax: brightness is read as depth and the view sways. Move the pointer to steer.',
  'Decode: characters scramble in along a diagonal front, hold, then scramble out.',
  'Rain: falling streams light the picture as they pass.',
  'Glitch: torn bands and corrupted characters.',
  'Wind: gusts roll across the picture. Best with the Strokes style, where every stroke leans with the wind.',
  'Drift: a slow swim. The subject bobs and pulses and its lower part trails, like a jellyfish.',
];

$('#modes').innerHTML = MODES.map((m, i) => `<button type="button" data-mode="${i}" aria-pressed="false" title="Key ${(i + 1) % 10}">${m}</button>`).join('');
$('#looks').innerHTML = Object.entries(LOOKS).map(([k, v]) => `<button type="button" data-look="${k}" aria-pressed="false">${v.name}</button>`).join('');
$('#style').innerHTML = STYLES.map((n, i) => `<option value="${i}">${n}</option>`).join('');
function markLooks() {
  document.querySelectorAll('[data-look]').forEach(b => b.setAttribute('aria-pressed', b.dataset.look === S.look));
  $('#lookhint').textContent = LOOKS[S.look]?.hint || 'Custom settings.';
}
$('#looks').addEventListener('click', async e => {
  const b = e.target.closest('[data-look]'); if (!b) return;
  const L = LOOKS[b.dataset.look];
  const glyphs = L.set.set !== S.set;
  Object.assign(S, L.set); S.look = b.dataset.look;
  syncUI(); pushParams(); needLayout = true; if (glyphs) needGlyphs = true;
  if (S.sample && SAMPLES[L.sample]) await loadSample(L.sample); // keep an uploaded picture
  save();
});
$('#modes').addEventListener('click', e => { const b = e.target.closest('[data-mode]'); if (!b) return; S.mode = +b.dataset.mode; markModes(); pushParams(); save(); });

$('#set').innerHTML = Object.entries(SETS).map(([k, v]) => `<option value="${k}">${v.name}</option>`).join('');
$('#palette').innerHTML = Object.entries(PALETTES).map(([k, v]) => `<option value="${k}">${v.name}</option>`).join('');
$('#font').innerHTML = FONTS.map(f => `<option>${f}</option>`).join('');

const SLIDERS = [
  ['size', 'Character size', 5, 28, 1, v => `${v}px`],
  ['crisp', 'Edge crispness', 1, 4, 0.05, v => v.toFixed(2)],
  ['contrast', 'Shape contrast', 1, 3, 0.05, v => v.toFixed(2)],
  ['eq', 'Adaptive tone', 0, 1, 0.01, v => v.toFixed(2)],
  ['detail', 'Detail boost', 0, 2.5, 0.01, v => v.toFixed(2)],
  ['struct', 'Texture calm', 0, 1.5, 0.01, v => v.toFixed(2)],
  ['bright', 'Brightness', 0.4, 2, 0.01, v => v.toFixed(2)],
  ['gamma', 'Gamma', 0.3, 2, 0.01, v => v.toFixed(2)],
  ['vivid', 'Colour lift', 0, 1, 0.01, v => v.toFixed(2)],
  ['bgfill', 'Background fill', 0, 0.6, 0.01, v => v.toFixed(2)],
  ['glow', 'Glow', 0, 2, 0.01, v => v.toFixed(2)],
  ['vig', 'Vignette', 0, 1, 0.01, v => v.toFixed(2)],
  ['speed', 'Speed', 0, 3, 0.01, v => v.toFixed(2)],
  ['amount', 'Motion amount', 0, 2, 0.01, v => v.toFixed(2)],
  ['life', 'Life (twinkle)', 0, 1.5, 0.01, v => v.toFixed(2)],
  ['accent', 'Accent glyphs', 0, 1, 0.01, v => v.toFixed(2)],
  ['lean', 'Stroke lean', -1, 1, 0.01, v => v.toFixed(2)],
];
const GROUPS = { shape: ['size', 'eq', 'detail', 'struct', 'crisp', 'contrast', 'bright', 'gamma', 'lean'], colour: ['vivid', 'bgfill', 'glow', 'vig', 'accent'], motion: ['speed', 'amount', 'life'] };
for (const [g, keys] of Object.entries(GROUPS)) {
  $(`#g-${g}`).innerHTML = keys.map(k => {
    const [id, label, min, max, step] = SLIDERS.find(s => s[0] === k);
    return `<label class="sl"><span>${label}<output id="o-${id}"></output></span><input type="range" id="s-${id}" min="${min}" max="${max}" step="${step}"></label>`;
  }).join('');
}
function syncUI() {
  for (const [id, , , , , fmt] of SLIDERS) { $(`#s-${id}`).value = S[id]; $(`#o-${id}`).textContent = fmt(+S[id]); }
  $('#set').value = S.set; $('#palette').value = S.palette; $('#font').value = S.font; $('#style').value = S.style;
  $('#auto').checked = S.auto; $('#smooth').checked = S.smooth; $('#pause').setAttribute('aria-pressed', S.paused); $('#pause').textContent = S.paused ? 'Play' : 'Pause';
  markModes(); markSamples(); markLooks();
}
document.addEventListener('input', e => {
  const m = e.target.id.match(/^s-(\w+)$/); if (!m) return;
  const id = m[1], sl = SLIDERS.find(s => s[0] === id);
  S[id] = +e.target.value; $(`#o-${id}`).textContent = sl[5](S[id]);
  if (id === 'size') boost = 0;
  if (id === 'size' || id === 'lean') needLayout = true;
  S.look = ''; markLooks();
  pushParams(); save();
});
$('#set').addEventListener('change', e => { S.set = e.target.value; needGlyphs = true; S.look = ''; markLooks(); save(); });
$('#style').addEventListener('change', e => { S.style = +e.target.value; needLayout = true; S.look = ''; markLooks(); pushParams(); save(); });
$('#font').addEventListener('change', async e => { S.font = e.target.value; try { await document.fonts.load(fontStr(40)); } catch {} needGlyphs = true; save(); });
$('#palette').addEventListener('change', e => { S.palette = e.target.value; S.look = ''; markLooks(); pushParams(); save(); });
$('#auto').addEventListener('change', e => { S.auto = e.target.checked; pushParams(); save(); });
$('#smooth').addEventListener('change', e => { S.smooth = e.target.checked; if (!S.smooth && boost) { boost = 0; needLayout = true; } save(); });
$('#pause').addEventListener('click', () => { S.paused = !S.paused; syncUI(); });
$('#reset').addEventListener('click', () => { const keep = { sample: S.sample }; S = { ...DEFAULTS, ...keep }; syncUI(); pushParams(); needGlyphs = true; save(); note('Settings reset'); });
$('#file').addEventListener('change', e => { loadFile(e.target.files[0]); e.target.value = ''; });
$('#camera').addEventListener('click', () => (video?.srcObject ? stopVideo() : startCamera()));
$('#flip').addEventListener('click', () => startCamera(facing === 'user' ? 'environment' : 'user'));
document.querySelectorAll('[data-sample]').forEach(b => b.addEventListener('click', () => loadSample(b.dataset.sample)));
$('#copy').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(asText(currentCells())); note(`Copied ${cols}×${rows} characters as text`); } catch { note('Copy was blocked by the browser here.'); }
});
// Real full screen where the browser allows it (not on iPhone); otherwise the
// picture fills the window with an Exit button.
function immersive(on) { document.body.classList.toggle('immersive', on); needLayout = true; }
$('#full').addEventListener('click', async () => {
  try { if (!stage.requestFullscreen) throw 0; await stage.requestFullscreen(); } catch { immersive(true); }
});
$('#exit').addEventListener('click', () => { if (document.fullscreenElement) document.exitFullscreen(); immersive(false); });
addEventListener('keydown', e => { if (e.key === 'Escape') immersive(false); });

// ------------------------------------------------------------------ export
const stamp = () => new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-');
const coarse = matchMedia('(pointer: coarse)').matches;
async function deliver(blob, name) {
  // On phones the share sheet is the natural way to save to Photos or send it on.
  const file = new File([blob], name, { type: blob.type });
  if (coarse && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
function currentCells() { views(); return new Uint32Array(X.memory.buffer, X.out_ptr(), cols * rows * 2).slice(); }
function asText(cells) {
  const cs = [...chars]; let s = '';
  // strokes copy as the nearest of - \ | / by angle
  const ch4 = (a, b) => (b >>> 24) < 13 ? ' ' : '-\\|/'[Math.round((a & 255) / 64) % 4];
  for (let r = 0; r < rows; r++) { let line = ''; for (let c = 0; c < cols; c++) { const i = (r * cols + c) * 2; line += S.style === 2 ? ch4(cells[i], cells[i + 1]) : cs[cells[i] & 255] || ' '; } s += line.replace(/\s+$/, '') + '\n'; }
  return s;
}

// A still at up to 3840 px on its long side: the same grid redrawn with bigger
// cells and a glyph atlas drawn at that size, so it is sharp, not upscaled.
async function savePNG() {
  if (!cols) return;
  const cells = currentCells();
  const k = Math.max(1, Math.min(6, 3840 / Math.max(cols * cw, rows * ch)));
  const cw2 = Math.round(cw * k), ch2 = Math.round(ch * k);
  const c2 = document.createElement('canvas'); c2.width = cols * cw2; c2.height = rows * ch2;
  let R2;
  try { R2 = makeWebGL2(c2); } catch { R2 = makeCanvas2D(c2); }
  R2.setGrid(cols, rows); R2.setAtlas(atlasFor(cw2, ch2));
  R2.draw(cells, drawOpts({ cw: cw2, ch: ch2, ox: 0, oy: 0, vig: 0 }));
  const blob = await new Promise(r => c2.toBlob(r, 'image/png'));
  R2.dispose?.();
  if (!blob) { note('The picture could not be saved here.'); return; }
  await deliver(blob, `ascii-motion-${stamp()}.png`);
  note(`Saved ${c2.width}×${c2.height} PNG`);
}

function saveHTML() {
  const cells = currentCells(), pal = PALETTES[S.palette] || PALETTES.image, txt = asText(cells).split('\n');
  const hex = n => '#' + [n & 255, (n >>> 8) & 255, (n >>> 16) & 255].map(v => v.toString(16).padStart(2, '0')).join('');
  const esc = c => c === '<' ? '&lt;' : c === '>' ? '&gt;' : c === '&' ? '&amp;' : c;
  let body = '';
  for (let r = 0; r < rows; r++) {
    let open = false, col = -1;
    for (let c = 0; c < cols; c++) {
      const g = txt[r][c] || ' ', fg = cells[(r * cols + c) * 2] >>> 8;
      if (g !== ' ' && fg !== col) { body += `${open ? '</span>' : ''}<span style="color:${hex(fg)}">`; open = true; col = fg; }
      body += esc(g);
    }
    body += (open ? '</span>' : '') + '\n';
  }
  const bg = hex(pal.bg.map(v => Math.round(v * 255)).reduce((a, v, i) => a | v << (8 * i), 0));
  const html = `<!doctype html><meta charset="utf-8"><title>ASCII art</title><style>body{margin:0;background:${bg};display:grid;place-items:center;min-height:100vh}pre{font:${Math.max(6, Math.round(ch / (devicePixelRatio || 1) / 1.16))}px/1.16 ui-monospace,Menlo,Consolas,monospace;margin:24px}</style><pre>${body}</pre>`;
  deliver(new Blob([html], { type: 'text/html' }), `ascii-motion-${stamp()}.html`);
}

// Video of the live canvas, up to 60 seconds: WebM where supported, MP4 on Safari.
let rec = null;
function toggleRecord() {
  if (rec) { rec.stop(); return; }
  if (!canvas.captureStream || !window.MediaRecorder) { note('This browser cannot record the canvas.'); return; }
  const type = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4;codecs=avc1', 'video/mp4'].find(t => MediaRecorder.isTypeSupported(t));
  if (!type) { note('This browser cannot record video.'); return; }
  const stream = canvas.captureStream(60), parts = [];
  let mr;
  try { mr = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 16e6 }); } catch { note('Recording could not start.'); return; }
  mr.ondataavailable = e => e.data.size && parts.push(e.data);
  const t0 = performance.now();
  rec = {
    stop() { if (mr.state !== 'inactive') mr.stop(); },
    frame() { if (performance.now() - t0 > 60000) this.stop(); else $('#record').textContent = `Stop (${Math.floor((performance.now() - t0) / 1000)} s)`; },
  };
  mr.onstop = () => {
    stream.getTracks().forEach(t => t.stop());
    rec = null; $('#record').textContent = 'Record video'; $('#record').setAttribute('aria-pressed', 'false');
    if (parts.length) deliver(new Blob(parts, { type: type.split(';')[0] }), `ascii-motion-${stamp()}.${type.includes('mp4') ? 'mp4' : 'webm'}`);
  };
  mr.start(500);
  $('#record').setAttribute('aria-pressed', 'true');
  note('Recording. Press Stop to save.');
}

$('#textform').addEventListener('submit', e => { e.preventDefault(); loadText($('#text').value); });

// Share the settings (never the picture) as a link.
const SHARE_KEYS = ['mode', 'size', 'speed', 'amount', 'eq', 'detail', 'struct', 'crisp', 'contrast', 'bright', 'gamma', 'vivid', 'bgfill', 'glow', 'vig', 'life', 'set', 'palette', 'font', 'auto', 'style', 'accent', 'lean', 'sample'];
$('#share').addEventListener('click', async () => {
  const o = {}; for (const k of SHARE_KEYS) if (S[k] !== DEFAULTS[k]) o[k] = S[k];
  const url = `${location.origin}${location.pathname}#s=${btoa(JSON.stringify(o)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`;
  try {
    if (coarse && navigator.share) await navigator.share({ url, title: 'ASCII motion' });
    else { await navigator.clipboard.writeText(url); note('Link copied. It holds the settings, not your picture.'); }
  } catch (e) { if (e.name !== 'AbortError') prompt('Copy this link', url); }
});
function readShared() {
  const m = location.hash.match(/^#s=([\w-]+)/); if (!m) return;
  try {
    const o = JSON.parse(atob(m[1].replace(/-/g, '+').replace(/_/g, '/')));
    for (const k of SHARE_KEYS) {
      if (!(k in o) || typeof o[k] !== typeof DEFAULTS[k]) continue;
      if (k === 'set' && !Object.hasOwn(SETS, o[k]) || k === 'palette' && !Object.hasOwn(PALETTES, o[k]) || k === 'font' && !FONTS.includes(o[k]) || k === 'sample' && o[k] && !Object.hasOwn(SAMPLES, o[k])) continue;
      if (typeof o[k] === 'number' && !Number.isFinite(o[k])) continue;
      S[k] = o[k];
    }
    const sl = Object.fromEntries(SLIDERS.map(x => [x[0], x]));
    for (const k in sl) S[k] = Math.max(sl[k][2], Math.min(sl[k][3], S[k]));
    S.mode = Math.max(0, Math.min(9, Math.round(S.mode))); S.style = Math.max(0, Math.min(2, Math.round(S.style)));
    S.look = '';
    history.replaceState(null, '', location.pathname);
  } catch {}
}

$('#png').addEventListener('click', savePNG);
$('#html').addEventListener('click', saveHTML);
$('#txt').addEventListener('click', () => deliver(new Blob([asText(currentCells())], { type: 'text/plain' }), `ascii-motion-${stamp()}.txt`));
$('#record').addEventListener('click', toggleRecord);

// drag, drop and paste
let dragN = 0;
addEventListener('dragenter', e => { e.preventDefault(); dragN++; drop.classList.add('on'); });
addEventListener('dragleave', () => { if (--dragN <= 0) { dragN = 0; drop.classList.remove('on'); } });
addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', e => { e.preventDefault(); dragN = 0; drop.classList.remove('on'); loadFile(e.dataTransfer.files[0]); });
addEventListener('paste', e => { const f = [...(e.clipboardData?.files || [])][0]; if (f) loadFile(f); });
// Space pauses, unless someone reached a button with Tab: then it presses that button.
let tabbed = false;
addEventListener('pointerdown', () => { tabbed = false; });
addEventListener('keydown', e => {
  if (e.key === 'Tab') tabbed = true;
  if (e.target.closest('input,select,textarea')) return;
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key >= '0' && e.key <= '9') { S.mode = (+e.key + 9) % 10; markModes(); pushParams(); save(); }
  if (e.key === ' ' && !(tabbed && e.target.closest('button'))) { e.preventDefault(); S.paused = !S.paused; syncUI(); }
  if (e.key === 's' || e.key === 'S') savePNG();
  if (e.key === 'r' || e.key === 'R') toggleRecord();
  if (e.key === 'c' || e.key === 'C') $('#copy').click();
  if (e.key === 'f' || e.key === 'F') $('#full').click();
});
new ResizeObserver(() => { needLayout = true; }).observe(stage);

// ------------------------------------------------------------------ boot
readShared();
try { await Promise.race([document.fonts.load(fontStr(40)), new Promise(r => setTimeout(r, 2500))]); } catch {}
await startRenderer();
syncUI(); pushParams();
measure(); buildGlyphs(); needGlyphs = false;
await loadSample(S.sample && SAMPLES[S.sample] ? S.sample : 'astronaut');
document.body.classList.add('ready');
requestAnimationFrame(t => { last = t; tick(t); });

// measured benchmark bars (numbers baked in at build time)
{
  const B = window.__BENCH__ || [];
  const max = Math.max(16.7, ...B.map(b => b.ms));
  $('#bench').innerHTML = B.map(b => `<div class="bar"><span>${b.label}</span><i style="width:${(b.ms / max * 100).toFixed(1)}%"></i><em>${b.ms.toFixed(1)} ms</em></div>`).join('')
    + `<div class="bar"><span>60 fps budget</span><i class="muted" style="width:${(16.7 / max * 100).toFixed(1)}%"></i><em>16.7 ms</em></div>`;
}

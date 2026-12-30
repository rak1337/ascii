import '@fontsource/ibm-plex-mono/latin-400.css';
import './style.css';
import { CHARSETS } from './engine/charsets';
import { EXPORT_HEIGHTS, exportSize } from './engine/grid';
import { DEFAULTS, Renderer, type ColourMode, type Settings } from './engine/renderer';
import { Recorder, canvasPng, download, recordingType, stamp, textOf } from './export';
import { camera, demo, fileFrom, fromFile, type Live } from './sources';
import { Panel, el } from './ui/panel';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>('view');
const status = $('status'), toastEl = $('toast'), drop = $('drop'), fileInput = $<HTMLInputElement>('file');

let toastT = 0;
function toast(msg: string, ms = 2600) {
  toastEl.textContent = msg; toastEl.classList.add('on');
  clearTimeout(toastT); toastT = window.setTimeout(() => toastEl.classList.remove('on'), ms);
}

let r: Renderer;
try { r = new Renderer(canvas); }
catch (e) {
  document.body.append(el('p', { className: 'hint', style: 'position:fixed;inset:40% 0 auto;text-align:center' }, (e as Error).message));
  throw e;
}

// Settings, remembered on this device.
const KEY = 'ascii.settings.v1';
const st: Settings = { ...DEFAULTS };
try { Object.assign(st, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch { /* fresh */ }
let saveT = 0;
const save = () => { clearTimeout(saveT); saveT = window.setTimeout(() => { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch { /* private mode */ } }, 300); };

// The source, and whether the picture needs drawing.
let live: Live = demo();
let dirty = true, paused = false, exporting = false;
const changed = () => { dirty = true; save(); };

async function use(next: Promise<Live> | Live) {
  try {
    const l = await next;
    live.stop?.(); live = l; dirty = true; paused = false;
    toast(`${l.name} · ${l.source.size.w}×${l.source.size.h}`);
  } catch (e) { toast((e as Error).message || 'Could not open that.'); }
}

// Sizing: the backing store follows the canvas's CSS size × device pixels (capped), except while a
// recording runs at its own resolution.
const screenSize = () => ({ w: canvas.clientWidth, h: canvas.clientHeight });
let recSize: { w: number; h: number } | null = null;
function fitBacking() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const s = recSize ?? { w: Math.round(canvas.clientWidth * dpr), h: Math.round(canvas.clientHeight * dpr) };
  if (canvas.width !== s.w || canvas.height !== s.h) { canvas.width = s.w; canvas.height = s.h; dirty = true; }
}
addEventListener('resize', () => { dirty = true; });

// Frame loop: live sources draw every frame; a still image only when something changed.
let frames = 0, fpsT = performance.now(), fps = 0;
function frame(now: number) {
  requestAnimationFrame(frame);
  if (exporting) return;
  fitBacking();
  const t = now / 1000;
  const moving = (live.live && !paused) || st.shimmer || recorder.active; // a recording needs new frames even of a still
  if (!moving && !dirty) return;
  if (live.live && !paused) r.upload(live.source, t);
  else if (dirty) r.upload(live.source, t);
  r.render(st, screenSize(), t, live.mirror);
  dirty = false; frames++;
  if (now - fpsT > 1000) { fps = Math.round((frames * 1000) / (now - fpsT)); frames = 0; fpsT = now; }
  status.textContent = `${r.grid.cols}×${r.grid.rows} · ${canvas.width}×${canvas.height}${moving ? ` · ${fps} fps` : ''}${recorder.active ? ' · ● recording' : ''}`;
}

// Exports.
const recorder = new Recorder();
let exportH = 2160;
const exportSizeNow = () => exportSize(screenSize(), exportH, r.maxSize);

async function savePng() {
  exporting = true;
  const keep = { w: canvas.width, h: canvas.height }, size = exportSizeNow();
  try {
    canvas.width = size.w; canvas.height = size.h;
    const t = performance.now() / 1000;
    r.upload(live.source, t);
    r.render(st, screenSize(), t, live.mirror);
    const blob = await canvasPng(canvas);
    download(blob, `ascii-${stamp()}-${size.w}x${size.h}.png`);
    toast(`Saved ${size.w}×${size.h} PNG`);
  } catch (e) { toast((e as Error).message); }
  finally { canvas.width = keep.w; canvas.height = keep.h; exporting = false; dirty = true; }
}

function copyText(file: boolean) {
  const t = performance.now() / 1000;
  r.upload(live.source, t);
  r.render(st, screenSize(), t, live.mirror);
  const txt = textOf(r.readCells(), r.grid.cols, r.grid.rows, r.glyphs);
  dirty = true;
  if (file) { download(new Blob([txt], { type: 'text/plain;charset=utf-8' }), `ascii-${stamp()}.txt`); toast(`Saved ${r.grid.cols}×${r.grid.rows} text`); }
  else navigator.clipboard.writeText(txt).then(() => toast(`Copied ${r.grid.cols}×${r.grid.rows} characters`), () => toast('Clipboard not available here; use “.txt”.'));
}

let recBtn: HTMLButtonElement;
async function toggleRecord() {
  if (recorder.active) {
    const { blob, ext } = await recorder.stop();
    recSize = null; dirty = true;
    recBtn.classList.remove('on'); recBtn.textContent = 'Record';
    download(blob, `ascii-${stamp()}.${ext}`);
    toast(`Saved ${(blob.size / 1e6).toFixed(1)} MB video`);
    return;
  }
  try {
    recSize = exportSizeNow(); fitBacking();
    recorder.start(canvas, 60);
    recBtn.classList.add('on'); recBtn.textContent = 'Stop';
    toast(`Recording ${recSize.w}×${recSize.h}. Press R or Stop to finish.`);
  } catch (e) { recSize = null; toast((e as Error).message); }
}

// Panel.
const panelEl = $('panel');
const p = new Panel(panelEl, st, changed);

p.head('Source');
p.buttons(
  el('button', { className: 'btn', type: 'button', onclick: () => use(demo()) }, 'Demo'),
  el('button', { className: 'btn', type: 'button', onclick: () => fileInput.click() }, 'Image or video…'),
  el('button', { className: 'btn', type: 'button', onclick: () => use(camera()) }, 'Camera'),
);
p.seg([['cover', 'Fill'], ['contain', 'Fit']], () => st.fitMode, (v) => { st.fitMode = v; }, 'Framing');

p.head('Characters');
const sel = el('select', { 'aria-label': 'Character set' }, ...CHARSETS.map((c) => el('option', { value: c.id }, c.label)), el('option', { value: 'custom' }, 'Custom…'));
const custom = el('input', { type: 'text', placeholder: 'Your characters, any order', 'aria-label': 'Custom characters' });
sel.addEventListener('change', () => { st.charset = sel.value; custom.hidden = st.charset !== 'custom'; changed(); });
custom.addEventListener('input', () => { st.custom = custom.value; changed(); });
p.add(sel, custom);
p.slider('cell', 'Cell size', 4, 40, 1, (v) => `${v}px`);

p.head('Colour');
p.seg<ColourMode>([['colour', 'Source'], ['ink', 'Ink'], ['phosphor', 'Phosphor'], ['amber', 'Amber']], () => st.mode, (v) => { st.mode = v; }, 'Colour mode');
p.slider('sat', 'Saturation', 0, 2, 0.05);
p.slider('tint', 'Cell tint', 0, 1, 0.02);
p.check('paper', 'Paper background (ink mode)');

p.head('Tone');
p.slider('gain', 'Contrast', 0.3, 3, 0.05);
p.slider('lift', 'Brightness', -0.5, 0.5, 0.01);
p.slider('gamma', 'Gamma', 0.3, 2.5, 0.05);
p.slider('dither', 'Dither', 0, 1, 0.05);
p.slider('edges', 'Edges', 0, 2, 0.05);
p.check('invert', 'Invert');
p.check('shimmer', 'Shimmer (animates stills)');

p.head('Export');
const res = el('select', { 'aria-label': 'Export resolution' }, ...EXPORT_HEIGHTS.map((h) => el('option', { value: String(h.h), selected: h.h === exportH }, h.label)));
res.addEventListener('change', () => { exportH = +res.value; });
p.add(res);
recBtn = el('button', { className: 'btn rec', type: 'button', onclick: toggleRecord, disabled: !recordingType() }, 'Record');
p.buttons(
  el('button', { className: 'btn go', type: 'button', onclick: savePng }, 'PNG'),
  el('button', { className: 'btn', type: 'button', onclick: () => copyText(false) }, 'Copy text'),
  el('button', { className: 'btn', type: 'button', onclick: () => copyText(true) }, '.txt'),
  recBtn,
);
p.buttons(el('button', { className: 'btn', type: 'button', onclick: () => { Object.assign(st, DEFAULTS); sel.value = st.charset; custom.value = st.custom; custom.hidden = true; p.refresh(); changed(); } }, 'Reset'));
p.add(el('p', { className: 'hint' }, 'Drop, paste or open a picture or video. Nothing leaves your browser. ',
  el('kbd', {}, 'Space'), ' pause · ', el('kbd', {}, 'S'), ' PNG · ', el('kbd', {}, 'C'), ' copy text · ', el('kbd', {}, 'R'), ' record · ', el('kbd', {}, 'H'), ' hide panel'));

sel.value = st.charset; custom.value = st.custom; custom.hidden = st.charset !== 'custom';
p.refresh();

// Files: open, drop, paste.
fileInput.addEventListener('change', () => { const f = fileInput.files?.[0]; if (f) use(fromFile(f)); fileInput.value = ''; });
let dragDepth = 0;
addEventListener('dragenter', (e) => { e.preventDefault(); if (++dragDepth === 1) drop.hidden = false; });
addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; drop.hidden = true; } });
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', (e) => {
  e.preventDefault(); dragDepth = 0; drop.hidden = true;
  const f = fileFrom(e.dataTransfer?.items, e.dataTransfer?.files);
  if (f) use(fromFile(f)); else toast('Drop an image or a video.');
});
addEventListener('paste', (e) => { const f = fileFrom(e.clipboardData?.items, e.clipboardData?.files); if (f) use(fromFile(f)); });

// Keys (not while typing in the custom set).
// Space pauses, unless someone reached a button with Tab: then it presses that button.
let tabbed = false;
addEventListener('pointerdown', () => { tabbed = false; });
addEventListener('keydown', (e) => {
  if (e.key === 'Tab') tabbed = true;
  if (e.target instanceof HTMLInputElement && e.target.type === 'text') return;
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const k = e.key.toLowerCase();
  if (k === ' ' && tabbed && e.target instanceof HTMLButtonElement) return;
  if (k === ' ') { paused = !paused; e.preventDefault(); toast(paused ? 'Paused' : 'Playing', 900); }
  else if (k === 's') savePng();
  else if (k === 'c') copyText(false);
  else if (k === 'r') toggleRecord();
  else if (k === 'h') panelEl.classList.toggle('hidden');
});

document.fonts.ready.then(() => { dirty = true; });
requestAnimationFrame(frame);

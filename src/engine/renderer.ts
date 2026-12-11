// WebGL2 renderer: source texture → cell pass → draw pass. Everything the picture depends on is in
// `Settings`; the renderer holds only GPU resources and caches.
import { buildAtlas, type Atlas } from './atlas';
import { CELL, DEMO, DRAW, VS } from './shaders';
import { fit, gridFor, scaleGrid, type Grid, type Size } from './grid';
import { CHARSETS } from './charsets';

export type ColourMode = 'ink' | 'colour' | 'phosphor' | 'amber';

export interface Settings {
  charset: string;          // preset id or 'custom'
  custom: string;
  cell: number;             // cell height in CSS px on screen
  gain: number;             // contrast, 1 = as is
  lift: number;             // brightness offset, -0.5..0.5
  gamma: number;
  invert: boolean;
  edges: number;            // 0 off .. 2 strong
  dither: number;           // 0..1
  shimmer: boolean;
  mode: ColourMode;
  tint: number;             // colour mode: cell background tint 0..1
  sat: number;              // colour mode: saturation 0..2
  fitMode: 'cover' | 'contain';
  paper: boolean;           // light background (ink mode)
}

export const DEFAULTS: Settings = {
  charset: 'detailed', custom: ' .oO@', cell: 12, gain: 1.15, lift: 0, gamma: 1, invert: false,
  edges: 0, dither: 0.6, shimmer: false, mode: 'colour', tint: 0.18, sat: 1.1, fitMode: 'cover', paper: false,
};

/** A source the renderer can sample: an image, a video element, or the built-in demo. */
export type Source =
  | { kind: 'image'; el: TexImageSource; size: Size }
  | { kind: 'video'; el: HTMLVideoElement; size: Size }
  | { kind: 'demo'; size: Size };

const MODES: Record<ColourMode, number> = { ink: 0, colour: 1, phosphor: 2, amber: 3 };

export class Renderer {
  readonly gl: WebGL2RenderingContext;
  private progs: Record<'cell' | 'draw' | 'demo', { p: WebGLProgram; u: (n: string) => WebGLUniformLocation | null }>;
  private src: WebGLTexture;
  private srcSize: Size = { w: 1, h: 1 };
  private srcFlip = true;
  private demoFbo: WebGLFramebuffer | null = null;
  private cells: { t: WebGLTexture; f: WebGLFramebuffer; w: number; h: number } | null = null;
  private atlas: { a: Atlas; t: WebGLTexture; key: string } | null = null;
  grid: Grid = { cols: 1, rows: 1, cw: 1, ch: 1 };

  constructor(readonly canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, preserveDrawingBuffer: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('WebGL2 is not available in this browser.');
    this.gl = gl;
    const sh = (t: number, s: string) => { const x = gl.createShader(t)!; gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(x) || 'shader'); return x; };
    const prog = (fs: string) => {
      const p = gl.createProgram()!; gl.attachShader(p, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs));
      gl.bindAttribLocation(p, 0, 'p'); gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) || 'link');
      const cache = new Map<string, WebGLUniformLocation | null>();
      return { p, u: (n: string) => { if (!cache.has(n)) cache.set(n, gl.getUniformLocation(p, n)); return cache.get(n)!; } };
    };
    this.progs = { cell: prog(CELL), draw: prog(DRAW), demo: prog(DEMO) };
    const vb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, vb);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.src = gl.createTexture()!;
    this.texParams(this.src, gl.LINEAR_MIPMAP_LINEAR, gl.LINEAR);
  }

  get maxSize(): number { const gl = this.gl; return Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE), gl.getParameter(gl.MAX_RENDERBUFFER_SIZE), ...(gl.getParameter(gl.MAX_VIEWPORT_DIMS) as Int32Array)); }

  private texParams(t: WebGLTexture, min: number, mag: number) {
    const gl = this.gl; gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, min); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, mag);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  /** Uploads (or for the demo, draws) the current frame of the source into a mipmapped texture. */
  upload(s: Source, t: number) {
    const gl = this.gl;
    if (s.kind === 'demo') {
      const { w, h } = s.size;
      if (this.srcSize.w !== w || this.srcSize.h !== h || !this.demoFbo) {
        gl.bindTexture(gl.TEXTURE_2D, this.src);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        this.demoFbo ??= gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.demoFbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.src, 0);
      }
      const pr = this.progs.demo; gl.useProgram(pr.p);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.demoFbo); gl.viewport(0, 0, w, h);
      gl.uniform2f(pr.u('R'), w, h); gl.uniform1f(pr.u('T'), t);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      this.srcFlip = false;
    } else {
      if (s.kind === 'video' && s.el.readyState < 2) return;
      gl.bindTexture(gl.TEXTURE_2D, this.src);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, s.el);
      this.srcFlip = true;
    }
    this.srcSize = { ...s.size };
    gl.bindTexture(gl.TEXTURE_2D, this.src); gl.generateMipmap(gl.TEXTURE_2D);
  }

  private glyphsFor(st: Settings, cellPx: number): Atlas {
    const preset = CHARSETS.find((c) => c.id === st.charset);
    const set = preset ? preset.chars : st.custom || ' .:#@';
    const aspect = preset ? preset.aspect : 0.6;
    // Atlas height in steps of 8 px so small changes in cell size reuse it.
    const h = Math.max(24, Math.ceil(cellPx / 8) * 8);
    const key = `${set}|${aspect}|${h}|${document.fonts.check('16px "IBM Plex Mono"')}`;
    if (this.atlas?.key !== key) {
      const gl = this.gl, a = buildAtlas(set, aspect, h);
      if (this.atlas) gl.deleteTexture(this.atlas.t);
      const t = gl.createTexture()!; this.texParams(t, gl.LINEAR, gl.LINEAR);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, a.canvas);
      this.atlas = { a, t, key };
    }
    return this.atlas.a;
  }

  /** Glyphs in index order (for text export). */
  get glyphs(): string[] { return this.atlas?.a.glyphs ?? [' ']; }

  /**
   * Renders the current source into the canvas at its backing size. `screen` is the on-screen size in
   * CSS px: it sets the grid, so an export at a larger backing size draws the same picture, sharper.
   */
  render(st: Settings, screen: Size, t: number, mirror = false) {
    const gl = this.gl, out = { w: this.canvas.width, h: this.canvas.height };
    const preset = CHARSETS.find((c) => c.id === st.charset);
    const aspect = preset ? preset.aspect : 0.6;
    this.grid = scaleGrid(gridFor(screen, st.cell, aspect), out);
    const { cols, rows } = this.grid;
    const atlas = this.glyphsFor(st, this.grid.ch);

    // Cell pass.
    if (!this.cells || this.cells.w !== cols || this.cells.h !== rows) {
      if (this.cells) { gl.deleteTexture(this.cells.t); gl.deleteFramebuffer(this.cells.f); }
      const tt = gl.createTexture()!; this.texParams(tt, gl.NEAREST, gl.NEAREST);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, cols, rows, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      const f = gl.createFramebuffer()!; gl.bindFramebuffer(gl.FRAMEBUFFER, f);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tt, 0);
      this.cells = { t: tt, f, w: cols, h: rows };
    }
    const fr = fit(this.srcSize, screen, st.fitMode);
    if (mirror) { fr[0] = -fr[0]; fr[2] = 1 - fr[2]; } // the camera reads like a mirror
    const lod = Math.max(0, Math.log2(Math.max((this.srcSize.w * Math.abs(fr[0])) / cols, (this.srcSize.h * fr[1]) / rows)));
    let pr = this.progs.cell; gl.useProgram(pr.p);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.cells.f); gl.viewport(0, 0, cols, rows);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.src); gl.uniform1i(pr.u('SRC'), 0);
    gl.uniform2f(pr.u('GRID'), cols, rows); gl.uniform4f(pr.u('FIT'), fr[0], fr[1], fr[2], fr[3]);
    gl.uniform1f(pr.u('LOD'), lod); gl.uniform1f(pr.u('RAMP'), atlas.ramp);
    gl.uniform1f(pr.u('GAIN'), st.gain); gl.uniform1f(pr.u('LIFT'), st.lift); gl.uniform1f(pr.u('GAMMA'), st.gamma);
    gl.uniform1f(pr.u('INVERT'), +st.invert); gl.uniform1f(pr.u('EDGES'), st.edges); gl.uniform1f(pr.u('DITHER'), st.dither);
    gl.uniform1f(pr.u('T'), t); gl.uniform1f(pr.u('SHIMMER'), +st.shimmer); gl.uniform1f(pr.u('FLIPY'), +this.srcFlip);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // Draw pass.
    pr = this.progs.draw; gl.useProgram(pr.p);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, out.w, out.h);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.cells.t); gl.uniform1i(pr.u('CELLS'), 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.atlas!.t); gl.uniform1i(pr.u('ATLAS'), 1);
    gl.uniform2f(pr.u('GRID'), cols, rows); gl.uniform2f(pr.u('OUT'), out.w, out.h);
    gl.uniform1f(pr.u('NG'), atlas.glyphs.length); gl.uniform1f(pr.u('MODE'), MODES[st.mode]);
    gl.uniform1f(pr.u('TINT'), st.tint); gl.uniform1f(pr.u('SAT'), st.sat);
    const paper = st.paper && st.mode === 'ink';
    gl.uniform3fv(pr.u('BG'), paper ? [0.95, 0.93, 0.89] : [0.035, 0.035, 0.04]);
    gl.uniform3fv(pr.u('FG'), paper ? [0.09, 0.09, 0.1] : [0.93, 0.92, 0.89]);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /** The cell texture as bytes (bottom row first), for text export. Call right after render(). */
  readCells(): Uint8Array {
    const gl = this.gl, c = this.cells!;
    const px = new Uint8Array(c.w * c.h * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, c.f); gl.readPixels(0, 0, c.w, c.h, gl.RGBA, gl.UNSIGNED_BYTE, px);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return px;
  }
}

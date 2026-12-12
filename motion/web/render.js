// GPU renderers for the ASCII cell buffer produced by the Rust core.
// Each cell is two u32: [glyph | fg rgb << 8], [bg rgb | glyph density << 24].
// WebGPU draws one full-screen triangle; the fragment shader finds its cell,
// reads the cell from a storage buffer and the glyph from an r8 atlas with
// textureLoad (exact texels, no filtering), and adds a soft 3x3 glow.
// WebGL2 runs the same shader in GLSL, with the cells in an RG32UI texture.
// Canvas2D is the last resort.

const WGSL = /* wgsl */ `
struct U {
  res: vec2f, cell: vec2f, off: vec2f, grid: vec2f,
  acols: f32, glow: f32, vig: f32, time: f32,
  bg: vec4f,
};
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var<storage, read> cells: array<vec2u>;
@group(0) @binding(2) var atlas: texture_2d<f32>;

@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return vec4f(p * 2.0 - 1.0, 0.0, 1.0);
}
fn rgb(x: u32) -> vec3f {
  return vec3f(f32(x & 255u), f32((x >> 8u) & 255u), f32((x >> 16u) & 255u)) * (1.0 / 255.0);
}
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let p = pos.xy - u.off;
  var col = u.bg.rgb;
  let gs = u.grid * u.cell;
  if (p.x >= 0.0 && p.y >= 0.0 && p.x < gs.x && p.y < gs.y) {
    let c = floor(p / u.cell);
    let lp = vec2i(p - c * u.cell);
    let ncol = i32(u.grid.x);
    let nrow = i32(u.grid.y);
    let d = cells[u32(i32(c.y) * ncol + i32(c.x))];
    let g = d.x & 255u;
    let st = u32(u.bg.w + 0.5);
    let fg = rgb(d.x >> 8u);
    let dn = f32(d.y >> 24u) / 255.0;
    var base = u.bg.rgb + rgb(d.y);
    var a = 0.0;
    if (st == 2u) {
      // stroke: a rounded line through the cell centre at the cell's angle
      let ang = f32(g) * (3.14159265 / 256.0);
      let dir = vec2f(cos(ang), sin(ang));
      let q = p - (c + 0.5) * u.cell;
      let ext = 0.5 / max(abs(dir.x) / u.cell.x, abs(dir.y) / u.cell.y);
      let wpx = max(0.8, u.cell.x * (0.11 + 0.15 * dn));
      let hl = max(0.0, ext * (0.55 + 0.4 * dn) - wpx);
      let tp = clamp(dot(q, dir), -hl, hl);
      a = clamp(wpx - length(q - dir * tp) + 0.5, 0.0, 1.0) * smoothstep(0.03, 0.14, dn);
    } else {
      let ac = u32(u.acols);
      let at = vec2i(i32(g % ac), i32(g / ac)) * vec2i(u.cell) + lp;
      a = textureLoad(atlas, at, 0).r;
      if (st == 1u) {
        // tile: each inked glyph sits on its own tinted square; faint grid lines
        let lf = p - c * u.cell;
        if (lf.x < 1.0 || lf.y < 1.0) {
          base += vec3f(0.028, 0.032, 0.04);
        } else if (dn > 0.02) {
          base += fg * (0.05 + 0.3 * dn * dn);
        }
      }
    }
    col = mix(base, fg, a);
    if (u.glow > 0.0) {
      var gl = vec3f(0.0);
      for (var dy = -1; dy <= 1; dy++) {
        for (var dx = -1; dx <= 1; dx++) {
          let n = vec2i(c) + vec2i(dx, dy);
          if (n.x < 0 || n.y < 0 || n.x >= ncol || n.y >= nrow) { continue; }
          let e = cells[u32(n.y * ncol + n.x)];
          let q = (p - (vec2f(n) + 0.5) * u.cell) / u.cell.y;
          gl += rgb(e.x >> 8u) * (f32(e.y >> 24u) / 255.0) * exp(-dot(q, q) * 2.2);
        }
      }
      col += gl * u.glow * 0.2;
    }
  }
  let uv = (pos.xy / u.res - 0.5) * vec2f(1.0, u.res.y / u.res.x);
  col *= 1.0 - u.vig * smoothstep(0.2, 0.75, length(uv));
  return vec4f(col, 1.0);
}`;

const GLSL_VS = `#version 300 es
void main(){ vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)); gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }`;
const GLSL_FS = `#version 300 es
precision highp float; precision highp int; precision highp usampler2D;
uniform usampler2D uCells; uniform sampler2D uAtlas;
uniform vec2 uRes, uCell, uOff, uGrid; uniform float uAcols, uGlow, uVig, uStyle; uniform vec3 uBg;
out vec4 o;
vec3 rgb(uint x){ return vec3(float(x & 255u), float((x >> 8u) & 255u), float((x >> 16u) & 255u)) / 255.0; }
void main(){
  vec2 fc = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
  vec2 p = fc - uOff; vec3 col = uBg; vec2 gs = uGrid * uCell;
  if (p.x >= 0.0 && p.y >= 0.0 && p.x < gs.x && p.y < gs.y) {
    vec2 c = floor(p / uCell); ivec2 lp = ivec2(p - c * uCell);
    uvec2 d = texelFetch(uCells, ivec2(c), 0).rg;
    uint g = d.x & 255u; int st = int(uStyle + 0.5);
    vec3 fg = rgb(d.x >> 8u); float dn = float(d.y >> 24u) / 255.0;
    vec3 base = uBg + rgb(d.y); float a = 0.0;
    if (st == 2) {
      float ang = float(g) * (3.14159265 / 256.0);
      vec2 dir = vec2(cos(ang), sin(ang));
      vec2 q = p - (c + 0.5) * uCell;
      float ext = 0.5 / max(abs(dir.x) / uCell.x, abs(dir.y) / uCell.y);
      float wpx = max(0.8, uCell.x * (0.11 + 0.15 * dn));
      float hl = max(0.0, ext * (0.55 + 0.4 * dn) - wpx);
      float tp = clamp(dot(q, dir), -hl, hl);
      a = clamp(wpx - length(q - dir * tp) + 0.5, 0.0, 1.0) * smoothstep(0.03, 0.14, dn);
    } else {
      uint ac = uint(uAcols);
      ivec2 at = ivec2(int(g % ac), int(g / ac)) * ivec2(uCell) + lp;
      a = texelFetch(uAtlas, at, 0).r;
      if (st == 1) {
        vec2 lf = p - c * uCell;
        if (lf.x < 1.0 || lf.y < 1.0) base += vec3(0.028, 0.032, 0.04);
        else if (dn > 0.02) base += fg * (0.05 + 0.3 * dn * dn);
      }
    }
    col = mix(base, fg, a);
    if (uGlow > 0.0) {
      vec3 gl = vec3(0.0); ivec2 gi = ivec2(uGrid);
      for (int dy = -1; dy <= 1; dy++) for (int dx = -1; dx <= 1; dx++) {
        ivec2 n = ivec2(c) + ivec2(dx, dy);
        if (n.x < 0 || n.y < 0 || n.x >= gi.x || n.y >= gi.y) continue;
        uvec2 e = texelFetch(uCells, n, 0).rg;
        vec2 q = (p - (vec2(n) + 0.5) * uCell) / uCell.y;
        gl += rgb(e.x >> 8u) * (float(e.y >> 24u) / 255.0) * exp(-dot(q, q) * 2.2);
      }
      col += gl * uGlow * 0.2;
    }
  }
  vec2 uv = (fc / uRes - 0.5) * vec2(1.0, uRes.y / uRes.x);
  col *= 1.0 - uVig * smoothstep(0.2, 0.75, length(uv));
  o = vec4(col, 1.0);
}`;

export async function makeWebGPU(canvas) {
  if (!navigator.gpu) throw new Error('no WebGPU');
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) throw new Error('no adapter');
  const device = await adapter.requestDevice();
  const ctx = canvas.getContext('webgpu');
  const format = navigator.gpu.getPreferredCanvasFormat();
  ctx.configure({ device, format, alphaMode: 'opaque' });
  const module = device.createShaderModule({ code: WGSL });
  const info = await module.getCompilationInfo?.();
  if (info && info.messages.some(m => m.type === 'error')) throw new Error(info.messages.map(m => m.message).join('\n'));
  const pipeline = device.createRenderPipeline({
    layout: 'auto',
    vertex: { module, entryPoint: 'vs' },
    fragment: { module, entryPoint: 'fs', targets: [{ format }] },
    primitive: { topology: 'triangle-list' },
  });
  const ubuf = device.createBuffer({ size: 64, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const uni = new Float32Array(16);
  let cellBuf = null, atlasTex = null, bind = null, lost = false;
  device.lost.then(() => { lost = true; });
  const rebind = () => {
    if (!cellBuf || !atlasTex) return;
    bind = device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: ubuf } },
        { binding: 1, resource: { buffer: cellBuf } },
        { binding: 2, resource: atlasTex.createView() },
      ],
    });
  };
  return {
    name: 'WebGPU',
    get lost() { return lost; },
    setAtlas(a) {
      atlasTex?.destroy();
      atlasTex = device.createTexture({ size: [a.width, a.height], format: 'r8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
      device.queue.writeTexture({ texture: atlasTex }, a.data, { bytesPerRow: a.width }, [a.width, a.height]);
      rebind();
    },
    setGrid(cols, rows) {
      cellBuf?.destroy();
      cellBuf = device.createBuffer({ size: Math.max(16, cols * rows * 8), usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
      rebind();
    },
    draw(cells, U) {
      if (!bind) return;
      uni.set([canvas.width, canvas.height, U.cw, U.ch, U.ox, U.oy, U.cols, U.rows, U.acols, U.glow, U.vig, U.time, U.bg[0], U.bg[1], U.bg[2], U.style || 0]);
      device.queue.writeBuffer(ubuf, 0, uni);
      device.queue.writeBuffer(cellBuf, 0, cells.buffer, cells.byteOffset, cells.byteLength);
      const enc = device.createCommandEncoder();
      const pass = enc.beginRenderPass({ colorAttachments: [{ view: ctx.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store', clearValue: { r: 0, g: 0, b: 0, a: 1 } }] });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, bind);
      pass.draw(3);
      pass.end();
      device.queue.submit([enc.finish()]);
    },
  };
}

export function makeWebGL2(canvas) {
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, preserveDrawingBuffer: false });
  if (!gl) throw new Error('no WebGL2');
  const sh = (type, src) => {
    const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  };
  const prog = gl.createProgram();
  gl.attachShader(prog, sh(gl.VERTEX_SHADER, GLSL_VS));
  gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, GLSL_FS));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
  gl.useProgram(prog);
  const L = n => gl.getUniformLocation(prog, n);
  const loc = { cells: L('uCells'), atlas: L('uAtlas'), res: L('uRes'), cell: L('uCell'), off: L('uOff'), grid: L('uGrid'), acols: L('uAcols'), glow: L('uGlow'), vig: L('uVig'), bg: L('uBg'), style: L('uStyle') };
  gl.uniform1i(loc.cells, 0); gl.uniform1i(loc.atlas, 1);
  gl.bindVertexArray(gl.createVertexArray());
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  let cellTex = null, atlasTex = null, cols = 0, rows = 0;
  const tex = () => {
    const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
    for (const p of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, p, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  };
  const R = {
    name: 'WebGL2',
    lost: false,
    dispose() { gl.getExtension('WEBGL_lose_context')?.loseContext(); },
    setAtlas(a) {
      if (atlasTex) gl.deleteTexture(atlasTex);
      gl.activeTexture(gl.TEXTURE1); atlasTex = tex();
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, a.width, a.height, 0, gl.RED, gl.UNSIGNED_BYTE, a.data);
    },
    setGrid(c, r) {
      cols = c; rows = r;
      if (cellTex) gl.deleteTexture(cellTex);
      gl.activeTexture(gl.TEXTURE0); cellTex = tex();
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RG32UI, cols, rows);
    },
    draw(cells, U) {
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, cellTex);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, cols, rows, gl.RG_INTEGER, gl.UNSIGNED_INT, cells);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, atlasTex);
      gl.uniform2f(loc.res, canvas.width, canvas.height);
      gl.uniform2f(loc.cell, U.cw, U.ch);
      gl.uniform2f(loc.off, U.ox, U.oy);
      gl.uniform2f(loc.grid, U.cols, U.rows);
      gl.uniform1f(loc.acols, U.acols);
      gl.uniform1f(loc.glow, U.glow);
      gl.uniform1f(loc.vig, U.vig);
      gl.uniform1f(loc.style, U.style || 0);
      gl.uniform3f(loc.bg, U.bg[0], U.bg[1], U.bg[2]);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
  };
  // A lost context (GPU reset, too many tabs) is rebuilt by the page on the next frame.
  canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); R.lost = true; });
  return R;
}

export function makeCanvas2D(canvas) {
  const ctx = canvas.getContext('2d');
  let chars = [], font = '';
  return {
    name: 'Canvas 2D',
    lost: false,
    setAtlas(a) { chars = a.chars; font = a.font; },
    setGrid() {},
    draw(cells, U) {
      const bg = U.bg.map(v => Math.round(v * 255));
      ctx.fillStyle = `rgb(${bg})`; ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.font = font; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      for (let r = 0; r < U.rows; r++) for (let c = 0; c < U.cols; c++) {
        const i = (r * U.cols + c) * 2, a = cells[i], b = cells[i + 1];
        const x = U.ox + c * U.cw, y = U.oy + r * U.ch;
        const dn = (b >>> 24) / 255, fg = `rgb(${(a >>> 8) & 255},${(a >>> 16) & 255},${a >>> 24})`;
        if (b & 0xffffff) { ctx.fillStyle = `rgb(${Math.min(255, bg[0] + (b & 255))},${Math.min(255, bg[1] + ((b >> 8) & 255))},${Math.min(255, bg[2] + ((b >> 16) & 255))})`; ctx.fillRect(x, y, U.cw, U.ch); }
        if (U.style === 2) {
          if (dn < 0.05) continue;
          const ang = (a & 255) * Math.PI / 256, dx = Math.cos(ang), dy = Math.sin(ang);
          const ext = 0.5 / Math.max(Math.abs(dx) / U.cw, Math.abs(dy) / U.ch) * (0.55 + 0.4 * dn);
          ctx.strokeStyle = fg; ctx.lineWidth = Math.max(1.6, U.cw * (0.22 + 0.3 * dn)); ctx.lineCap = 'round';
          ctx.beginPath(); ctx.moveTo(x + U.cw / 2 - dx * ext, y + U.ch / 2 - dy * ext); ctx.lineTo(x + U.cw / 2 + dx * ext, y + U.ch / 2 + dy * ext); ctx.stroke();
          continue;
        }
        if (U.style === 1 && dn > 0.02) { ctx.globalAlpha = 0.05 + 0.3 * dn * dn; ctx.fillStyle = fg; ctx.fillRect(x + 1, y + 1, U.cw - 1, U.ch - 1); ctx.globalAlpha = 1; }
        const ch = chars[a & 255]; if (!ch || ch === ' ') continue;
        ctx.fillStyle = fg;
        ctx.fillText(ch, x + U.cw / 2, y + U.ch / 2);
      }
    },
  };
}

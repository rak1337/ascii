//! ascii_core: a structure-aware image -> ASCII engine with motion.
//!
//! Design (all hot paths are allocation-free):
//!  * Each glyph is described by a 6-D "shape vector": ink coverage in a 2x3
//!    grid of regions. Glyph choice is a nearest-neighbour search in that
//!    space, so `/` lands on diagonal edges and `_` on bottom edges, instead
//!    of a plain brightness ramp.
//!  * The source image is area-averaged once per layout into a sub-cell grid
//!    G (2 columns x 3 rows per character cell, RGB + luminance).
//!  * Every frame, each cell samples G six times (bilinear, so motion is
//!    sub-pixel smooth) plus ten "external" samples just outside the cell for
//!    directional contrast enhancement, which keeps boundaries crisp.
//!  * The 6-D lookup is cached in a 16M-entry table (4 bits per dimension),
//!    filled lazily, so a warm frame does almost no nearest-neighbour searches.
//!  * Output is two u32 per cell, written to linear memory that JavaScript
//!    uploads straight to a WebGPU storage buffer (or a WebGL2 texture).
//!
//! The ABI is plain `extern "C"` with no wasm-bindgen, so there is no glue
//! code and nothing between the engine and the GPU but one memcpy.

#![allow(static_mut_refs)]
#![allow(clippy::missing_safety_doc)]

pub const NP: usize = 40;

// Parameter slots (shared with JavaScript).
pub const P_MODE: usize = 0;
pub const P_SPEED: usize = 1;
pub const P_AMOUNT: usize = 2;
pub const P_CRISP: usize = 3;
pub const P_CONTRAST: usize = 4;
pub const P_BRIGHT: usize = 5;
pub const P_GAMMA: usize = 6;
pub const P_COLORMODE: usize = 7;
pub const P_VIVID: usize = 8;
pub const P_BGFILL: usize = 9;
pub const P_INVERT: usize = 10;
pub const P_PX: usize = 11;
pub const P_PY: usize = 12;
pub const P_PACTIVE: usize = 13;
pub const P_STOPS: usize = 14; // 14..23: three RGB stops for the gradient palette
pub const P_SHIMMER: usize = 23;
pub const P_AUTOLEVEL: usize = 24;
pub const P_ASPECT: usize = 25; // cell height / cell width
pub const P_CAMX: usize = 26;
pub const P_CAMY: usize = 27;
pub const P_STYLE: usize = 28; // 0 glyphs, 1 tiles, 2 strokes (glyph byte = angle)
pub const P_ACCENT: usize = 29; // share of glyphs that flash an accent colour
pub const P_LEAN: usize = 30; // resting lean of strokes, -1..1
pub const P_EQ: usize = 31; // adaptive tone mapping (CLAHE) strength, 0..1
pub const P_DETAIL: usize = 32; // local detail boost (difference of Gaussians), 0..3
pub const P_STRUCT: usize = 33; // noise floor below which cell texture is treated as tone, 0..1
pub const P_DIFFUSE: usize = 34; // error diffusion of cell density, 0..1
pub const P_SIMPLE: usize = 35; // weight of each glyph's structure the shape vector can't see, 0..2 (1 = exact L2)

const LUT_BITS: u32 = 4;
const LUT_LEVELS: f32 = 16.0;
const LUT_SIZE: usize = 1 << (6 * LUT_BITS);
const TONE_N: usize = 1024;
const EMPTY: u8 = 0xFF;
const POW_N: usize = 1024;
const FSTEP: usize = 4;

pub struct Engine {
    // source image
    iw: usize,
    ih: usize,
    img: Vec<u8>,
    // glyph bitmaps (alpha) and their shape vectors
    gn: usize,
    gw: usize,
    gh: usize,
    gbuf: Vec<u8>,
    desc: Vec<[f32; 6]>,
    dens: Vec<u8>,
    ink: Vec<u16>, // glyphs with visible ink (for scramble effects)
    lut: Vec<u8>,
    // layout
    cols: usize,
    rows: usize,
    sw: usize,
    sh: usize,
    g: Vec<[f32; 4]>,   // sub-cell grid after tone mapping: r, g, b, l (0..1)
    raw: Vec<[f32; 4]>, // the same grid straight from the image
    cdf: Vec<f32>,      // CLAHE tile curves, eased over time for video
    tkey: [f32; 2],     // tone settings the grid was built with
    dmean: Vec<f32>,    // mean coverage of each glyph, in shape-vector units
    dscale: f32,        // mean coverage of the densest glyph
    err: Vec<f32>,      // error diffusion rows
    busy: Vec<f32>,     // how visually busy each glyph is (ink edge length), 0..1
    lut_simple: f32,    // P_SIMPLE the glyph cache was filled with
    depth: Vec<f32>,  // cols*rows blurred luminance, used as a depth guess
    lo: f32,
    hi: f32,
    tone: Vec<f32>,
    out: Vec<u32>,
    pub p: [f32; NP],
    rip: [[f32; 3]; 8],
    misses: u32,
    vb: Vec<f32>,
    sc: Vec<Scr>,
    fld: Vec<[f32; 3]>,
    twk: Vec<[f32; 2]>, // per-cell twinkle phase and speed
    flow: Vec<f32>,     // per-cell orientation of local structure (radians, mod pi)
}

#[derive(Clone, Copy, Default)]
struct Scr {
    col: [f32; 3],
    bmod: f32,
    flash: f32,
    over: i32,
    tilt: f32,
}

static mut ENGINE: Option<Engine> = None;

fn eng() -> &'static mut Engine {
    unsafe {
        if ENGINE.is_none() {
            ENGINE = Some(Engine::new());
        }
        ENGINE.as_mut().unwrap()
    }
}

// ---------------------------------------------------------------- utilities

#[inline(always)]
fn h2(x: u32, y: u32) -> u32 {
    let mut h = x.wrapping_mul(0x8da6_b343) ^ y.wrapping_mul(0xd816_3841) ^ 0x9e37_79b9;
    h ^= h >> 15;
    h = h.wrapping_mul(0x2c1b_3c6d);
    h ^= h >> 12;
    h = h.wrapping_mul(0x297a_2d39);
    h ^= h >> 15;
    h
}

#[inline(always)]
fn h3(x: i32, y: i32, z: i32) -> u32 {
    h2(h2(x as u32, y as u32), z as u32)
}

#[inline(always)]
fn unit(h: u32) -> f32 {
    (h >> 8) as f32 * (1.0 / 16_777_216.0)
}

#[inline(always)]
fn floorf(x: f32) -> f32 {
    let i = x as i32 as f32;
    if i > x {
        i - 1.0
    } else {
        i
    }
}

/// Smooth 3-D value noise in [-1, 1].
#[inline]
fn vnoise(x: f32, y: f32, z: f32) -> f32 {
    let (fx, fy, fz) = (floorf(x), floorf(y), floorf(z));
    let (ix, iy, iz) = (fx as i32, fy as i32, fz as i32);
    let (tx, ty, tz) = (x - fx, y - fy, z - fz);
    let (ux, uy, uz) = (
        tx * tx * (3.0 - 2.0 * tx),
        ty * ty * (3.0 - 2.0 * ty),
        tz * tz * (3.0 - 2.0 * tz),
    );
    let c = |a: i32, b: i32, d: i32| unit(h3(ix + a, iy + b, iz + d));
    let (c000, c100, c010, c110) = (c(0, 0, 0), c(1, 0, 0), c(0, 1, 0), c(1, 1, 0));
    let (c001, c101, c011, c111) = (c(0, 0, 1), c(1, 0, 1), c(0, 1, 1), c(1, 1, 1));
    let x00 = c000 + (c100 - c000) * ux;
    let x10 = c010 + (c110 - c010) * ux;
    let x01 = c001 + (c101 - c001) * ux;
    let x11 = c011 + (c111 - c011) * ux;
    let y0 = x00 + (x10 - x00) * uy;
    let y1 = x01 + (x11 - x01) * uy;
    (y0 + (y1 - y0) * uz) * 2.0 - 1.0
}

/// Fast sine approximation (~0.1% error), avoids libm in the hot loop.
#[inline(always)]
fn fsin(x: f32) -> f32 {
    const TAU: f32 = core::f32::consts::TAU;
    const PI: f32 = core::f32::consts::PI;
    let x = x - TAU * floorf((x + PI) / TAU); // wrap to [-pi, pi)
    let y = (4.0 / PI) * x - (4.0 / (PI * PI)) * x * x.abs();
    0.225 * (y * y.abs() - y) + y
}

/// Fast pow for x in [0, 1], p > 0 via bit-level log2/exp2. Error < 0.5%.
#[inline(always)]
fn fpow(x: f32, p: f32) -> f32 {
    if x <= 1e-30 {
        return 0.0;
    }
    let bits = x.to_bits();
    let e = ((bits >> 23) & 0xff) as f32 - 127.0;
    let m = f32::from_bits((bits & 0x007f_ffff) | 0x3f80_0000); // [1,2)
    let l = e + (-0.344_845 * m + 2.024_658) * m - 1.674_873;
    let y = l * p;
    if y < -126.0 {
        return 0.0;
    }
    if y > 127.0 {
        return f32::MAX;
    }
    let fi = floorf(y);
    let f = y - fi;
    let fr = 1.0 + f * (0.656_366 + f * 0.343_634);
    f32::from_bits(((fi as i32 + 127) as u32) << 23) * fr
}

#[inline(always)]
fn clamp01(x: f32) -> f32 {
    x.max(0.0).min(1.0)
}

#[inline(always)]
fn pack(r: f32, g: f32, b: f32, a: u32) -> u32 {
    let q = |v: f32| (clamp01(v) * 255.0 + 0.5) as u32;
    q(r) | (q(g) << 8) | (q(b) << 16) | (a << 24)
}

// ------------------------------------------------------------------ engine

impl Default for Engine {
    fn default() -> Self {
        Self::new()
    }
}

impl Engine {
    pub fn new() -> Self {
        let mut p = [0.0f32; NP];
        p[P_SPEED] = 1.0;
        p[P_AMOUNT] = 0.6;
        p[P_CRISP] = 2.2;
        p[P_CONTRAST] = 1.4;
        p[P_BRIGHT] = 1.0;
        p[P_GAMMA] = 1.0;
        p[P_VIVID] = 0.6;
        p[P_SHIMMER] = 0.3;
        p[P_AUTOLEVEL] = 1.0;
        p[P_ASPECT] = 2.0;
        p[P_EQ] = 0.65;
        p[P_DETAIL] = 0.7;
        p[P_STRUCT] = 0.45;
        p[P_DIFFUSE] = 0.0;
        p[P_SIMPLE] = 1.0;
        Engine {
            iw: 0,
            ih: 0,
            img: Vec::new(),
            gn: 0,
            gw: 0,
            gh: 0,
            gbuf: Vec::new(),
            desc: Vec::new(),
            dens: Vec::new(),
            ink: Vec::new(),
            lut: Vec::new(),
            cols: 0,
            rows: 0,
            sw: 0,
            sh: 0,
            g: Vec::new(),
            raw: Vec::new(),
            cdf: Vec::new(),
            tkey: [-1.0, -1.0],
            dmean: Vec::new(),
            dscale: 1.0,
            err: Vec::new(),
            busy: Vec::new(),
            lut_simple: -1.0,
            depth: Vec::new(),
            lo: 0.0,
            hi: 1.0,
            tone: vec![0.0; TONE_N + 1],
            out: Vec::new(),
            p,
            rip: [[0.0, 0.0, -1e9]; 8],
            misses: 0,
            vb: Vec::new(),
            sc: Vec::new(),
            fld: Vec::new(),
            twk: Vec::new(),
            flow: Vec::new(),
        }
    }

    pub fn set_image(&mut self, w: usize, h: usize, rgba: &[u8]) {
        self.iw = w;
        self.ih = h;
        self.img = rgba.to_vec();
    }

    pub fn set_glyphs(&mut self, n: usize, w: usize, h: usize, alpha: &[u8]) {
        self.gn = n;
        self.gw = w;
        self.gh = h;
        self.gbuf = alpha.to_vec();
        self.commit_glyphs();
    }

    pub fn out(&self) -> &[u32] {
        &self.out
    }

    /// Compute 2x3 coverage shape vectors for each glyph bitmap.
    pub fn commit_glyphs(&mut self) {
        let (n, w, h) = (self.gn, self.gw, self.gh);
        self.desc.clear();
        let mut maxc = 1e-6f32;
        for k in 0..n {
            let base = k * w * h;
            let mut v = [0.0f32; 6];
            let mut cnt = [0.0f32; 6];
            for y in 0..h {
                let j = (y * 3 / h).min(2);
                for x in 0..w {
                    let i = (x * 2 / w).min(1);
                    let a = self.gbuf[base + y * w + x] as f32 * (1.0 / 255.0);
                    v[j * 2 + i] += a;
                    cnt[j * 2 + i] += 1.0;
                }
            }
            for d in 0..6 {
                v[d] /= cnt[d].max(1.0);
                maxc = maxc.max(v[d]);
            }
            self.desc.push(v);
        }
        // Normalise by the global maximum so the densest region of the
        // densest glyph reads as full brightness, keeping shapes intact.
        let mut maxmean = 1e-6f32;
        for v in self.desc.iter_mut() {
            for d in v.iter_mut() {
                *d /= maxc;
            }
            maxmean = maxmean.max(v.iter().sum::<f32>() / 6.0);
        }
        self.dmean = self.desc.iter().map(|v| v.iter().sum::<f32>() / 6.0).collect();
        // Unexplained structure. A 2x3 shape vector only says how much ink each
        // region holds, not how it is spread inside the region: `I` and `#`
        // can share a vector while one reads as a bold bar and the other as
        // even texture. The exact squared error between a glyph seen at eye
        // resolution (blurred) and a cell that is flat within each region is
        //   sum_r n_r (D_r - v_r)^2  +  sum_px (B(x) - D_r(x))^2
        // because the residual has zero mean in each region. The second term
        // does not depend on the cell, so it is precomputed here as `busy`
        // and added to the distance in `nearest`.
        let sig = (w as f32 * 0.18).max(1.0);
        let rad = ((sig * 1.2) as isize).max(1); // three box passes ~ Gaussian
        let busy: Vec<f32> = (0..n)
            .map(|k| {
                let mut b: Vec<f32> = self.gbuf[k * w * h..(k + 1) * w * h]
                    .iter()
                    .map(|&a| a as f32 * (1.0 / 255.0) / maxc)
                    .collect();
                for _ in 0..3 {
                    b = blur_v(&blur_h(&b, w, h, rad), w, h, rad);
                }
                let mut m = [0.0f32; 6];
                let mut cnt = [0.0f32; 6];
                for y in 0..h {
                    let j = (y * 3 / h).min(2);
                    for x in 0..w {
                        let i = (x * 2 / w).min(1);
                        m[j * 2 + i] += b[y * w + x];
                        cnt[j * 2 + i] += 1.0;
                    }
                }
                for d in 0..6 {
                    m[d] /= cnt[d].max(1.0);
                }
                let mut r = 0.0f32;
                for y in 0..h {
                    let j = (y * 3 / h).min(2);
                    for x in 0..w {
                        let i = (x * 2 / w).min(1);
                        let e = b[y * w + x] - m[j * 2 + i];
                        r += e * e;
                    }
                }
                // per-pixel mean, times 6 to match the per-region sum in `nearest`
                6.0 * r / (w * h) as f32
            })
            .collect();
        self.busy = busy;
        self.dscale = maxmean;
        self.dens = self
            .desc
            .iter()
            .map(|v| ((v.iter().sum::<f32>() / 6.0 / maxmean) * 255.0) as u8)
            .collect();
        self.ink = (0..n as u16).filter(|&k| self.dens[k as usize] > 40).collect();
        if self.ink.is_empty() {
            self.ink = (0..n as u16).collect();
        }
        if self.lut.len() != LUT_SIZE {
            self.lut = vec![EMPTY; LUT_SIZE];
        } else {
            self.lut.fill(EMPTY);
        }
    }

    fn nearest(&self, v: &[f32; 6]) -> u8 {
        let mut best = 0usize;
        let mut bd = f32::MAX;
        let lam = self.p[P_SIMPLE].max(0.0);
        for (k, d) in self.desc.iter().enumerate() {
            let mut s = lam * self.busy[k];
            for i in 0..6 {
                let e = d[i] - v[i];
                s += e * e;
            }
            if s < bd {
                bd = s;
                best = k;
            }
        }
        best as u8
    }

    /// Area-average the source image into the sub-cell grid for a layout.
    pub fn layout(&mut self, cols: usize, rows: usize) {
        self.cols = cols.max(1);
        self.rows = rows.max(1);
        self.sw = self.cols * 2;
        self.sh = self.rows * 3;
        let (sw, sh) = (self.sw, self.sh);
        self.g.clear();
        self.g.resize(sw * sh, [0.0; 4]);
        self.out.clear();
        self.out.resize(self.cols * self.rows * 2, 0);
        self.depth.clear();
        self.depth.resize(self.cols * self.rows, 0.5);
        self.twk = (0..self.cols * self.rows)
            .map(|i| {
                let (c, r) = ((i % self.cols) as u32, (i / self.cols) as u32);
                [unit(h2(c, r ^ 0x5bd1)) * 6.283, 0.7 + unit(h2(r, c ^ 0x1234)) * 1.3]
            })
            .collect();
        self.fill(true);
    }

    /// New pixels for the same grid (video and camera frames): reuses every
    /// buffer, eases the auto levels so they don't flicker, and skips the flow
    /// field and depth blur unless the current style or mode needs them.
    pub fn refresh(&mut self) {
        if self.sw == 0 || self.g.len() != self.sw * self.sh {
            let (c, r) = (self.cols, self.rows);
            self.layout(c, r);
            return;
        }
        for v in self.g.iter_mut() {
            *v = [0.0; 4];
        }
        self.fill(false);
    }

    fn fill(&mut self, full: bool) {
        let (sw, sh, iw, ih) = (self.sw, self.sh, self.iw, self.ih);
        if iw == 0 || ih == 0 || self.img.len() < iw * ih * 4 {
            return;
        }
        let mut cnt = vec![0u32; sw * sh];
        let xmap: Vec<u32> = (0..iw).map(|x| ((x * sw) / iw) as u32).collect();
        for y in 0..ih {
            let gy = (y * sh) / ih;
            let row = &self.img[y * iw * 4..(y + 1) * iw * 4];
            let grow = &mut self.g[gy * sw..(gy + 1) * sw];
            let crow = &mut cnt[gy * sw..(gy + 1) * sw];
            for x in 0..iw {
                let gx = xmap[x] as usize;
                let px = &row[x * 4..x * 4 + 4];
                let a = px[3] as f32 * (1.0 / 255.0);
                let cell = &mut grow[gx];
                cell[0] += px[0] as f32 * a;
                cell[1] += px[1] as f32 * a;
                cell[2] += px[2] as f32 * a;
                crow[gx] += 1;
            }
        }
        for gy in 0..sh {
            for gx in 0..sw {
                let i = gy * sw + gx;
                let c = cnt[i];
                let mut v = self.g[i];
                if c == 0 {
                    // Image smaller than the grid: nearest-pixel sample.
                    let x = (((gx as f32 + 0.5) * iw as f32 / sw as f32) as usize).min(iw - 1);
                    let y = (((gy as f32 + 0.5) * ih as f32 / sh as f32) as usize).min(ih - 1);
                    let o = (y * iw + x) * 4;
                    let a = self.img[o + 3] as f32 / 255.0;
                    v = [
                        self.img[o] as f32 * a,
                        self.img[o + 1] as f32 * a,
                        self.img[o + 2] as f32 * a,
                        0.0,
                    ];
                } else {
                    let inv = 1.0 / c as f32;
                    v[0] *= inv;
                    v[1] *= inv;
                    v[2] *= inv;
                }
                let r = v[0] / 255.0;
                let gg = v[1] / 255.0;
                let b = v[2] / 255.0;
                self.g[i] = [r, gg, b, 0.2126 * r + 0.7152 * gg + 0.0722 * b];
            }
        }
        core::mem::swap(&mut self.raw, &mut self.g);
        self.retone(full);
        let need_flow = full || self.p[P_STYLE] as i32 == 2;
        let need_depth = full || self.p[P_MODE] as i32 == 4;
        if !need_flow && !need_depth {
            return;
        }
        // Depth guess: heavily blurred luminance at cell resolution.
        let (c, r) = (self.cols, self.rows);
        let mut d = vec![0.0f32; c * r];
        for y in 0..r {
            for x in 0..c {
                let mut s = 0.0;
                for j in 0..3 {
                    for i in 0..2 {
                        s += self.g[(y * 3 + j) * sw + x * 2 + i][3];
                    }
                }
                d[y * c + x] = s / 6.0;
            }
        }
        if need_flow {
            self.flow = self.flow_field(&d, c, r);
        }
        if !need_depth {
            return;
        }
        let rad = ((c.max(r) as f32) * 0.03).max(2.0) as isize;
        for _ in 0..2 {
            d = blur_h(&d, c, r, rad);
            d = blur_v(&d, c, r, rad);
        }
        let (mut dmin, mut dmax) = (f32::MAX, f32::MIN);
        for &v in &d {
            dmin = dmin.min(v);
            dmax = dmax.max(v);
        }
        let k = 1.0 / (dmax - dmin).max(1e-4);
        for v in d.iter_mut() {
            *v = (*v - dmin) * k;
        }
        self.depth = d;
    }

    /// Auto levels from the luminance histogram (0.5% / 99.5%).
    fn levels(&mut self, full: bool) {
        let (sw, sh) = (self.sw, self.sh);
        let mut hist = [0u32; 256];
        for v in &self.g {
            hist[(clamp01(v[3]) * 255.0) as usize] += 1;
        }
        let total = (sw * sh) as u32;
        let (mut acc, mut lo, mut hi) = (0u32, 0usize, 255usize);
        for (i, &hc) in hist.iter().enumerate() {
            acc += hc;
            if acc * 200 >= total {
                lo = i;
                break;
            }
        }
        acc = 0;
        for i in (0..256).rev() {
            acc += hist[i];
            if acc * 200 >= total {
                hi = i;
                break;
            }
        }
        if hi <= lo + 8 {
            lo = 0;
            hi = 255;
        }
        let (nlo, nhi) = (lo as f32 / 255.0, (hi as f32 + 1.0) / 255.0);
        if full {
            self.lo = nlo;
            self.hi = nhi;
        } else {
            self.lo += (nlo - self.lo) * 0.15;
            self.hi += (nhi - self.hi) * 0.15;
        }
    }

    /// Tone-map the raw grid into `g`: a difference-of-Gaussians detail boost
    /// followed by contrast-limited adaptive histogram equalisation (CLAHE),
    /// so a photo spreads over the whole glyph density range instead of
    /// piling up at the densest glyphs, and faces and edges keep their shape.
    /// Colour is scaled by the same gain per sub-cell, keeping its hue.
    fn retone(&mut self, full: bool) {
        let (sw, sh) = (self.sw, self.sh);
        let n = sw * sh;
        if self.raw.len() != n || n == 0 {
            return;
        }
        let eq = clamp01(self.p[P_EQ]);
        let detail = self.p[P_DETAIL].max(0.0).min(3.0);
        self.tkey = [self.p[P_EQ], self.p[P_DETAIL]];
        let l: Vec<f32> = self.raw.iter().map(|v| v[3]).collect();
        // detail: l + k (l - G*l), with G about one and a half sub-cells wide
        let mut lp = l.clone();
        if detail > 0.0 && sw > 2 && sh > 2 {
            let mut b = blur_v(&blur_h(&l, sw, sh, 1), sw, sh, 1);
            b = blur_v(&blur_h(&b, sw, sh, 2), sw, sh, 2);
            for i in 0..n {
                lp[i] = clamp01(l[i] + detail * (l[i] - b[i]));
            }
        }
        // CLAHE on a grid of tiles about 40 sub-cells across
        const NB: usize = 64;
        let ntx = (sw / 40).clamp(1, 12);
        let nty = (sh / 40).clamp(1, 12);
        let mut cdf = vec![0.0f32; ntx * nty * NB];
        if eq > 0.0 {
            for ty in 0..nty {
                for tx in 0..ntx {
                    let (x0, x1) = (tx * sw / ntx, (tx + 1) * sw / ntx);
                    let (y0, y1) = (ty * sh / nty, (ty + 1) * sh / nty);
                    let mut hist = [0.0f32; NB];
                    for y in y0..y1 {
                        for x in x0..x1 {
                            let b = ((lp[y * sw + x] * NB as f32) as usize).min(NB - 1);
                            hist[b] += 1.0;
                        }
                    }
                    let cnt = ((x1 - x0) * (y1 - y0)).max(1) as f32;
                    // clip at 2.5x the flat level and hand the excess back evenly
                    let lim = 2.5 * cnt / NB as f32;
                    let mut excess = 0.0;
                    for h in hist.iter_mut() {
                        if *h > lim {
                            excess += *h - lim;
                            *h = lim;
                        }
                    }
                    let add = excess / NB as f32;
                    let c = &mut cdf[(ty * ntx + tx) * NB..(ty * ntx + tx + 1) * NB];
                    let mut acc = 0.0;
                    for k in 0..NB {
                        acc += hist[k] + add;
                        c[k] = acc / cnt;
                    }
                }
            }
            if !full && self.cdf.len() == cdf.len() {
                for (c, o) in cdf.iter_mut().zip(&self.cdf) {
                    *c = *o + (*c - *o) * 0.25;
                }
            }
        }
        let mut g = core::mem::take(&mut self.g);
        g.clear();
        g.resize(n, [0.0; 4]);
        for y in 0..sh {
            let fy = ((y as f32 + 0.5) * nty as f32 / sh as f32 - 0.5).max(0.0).min(nty as f32 - 1.0);
            let ty0 = fy as usize;
            let ty1 = (ty0 + 1).min(nty - 1);
            let wy = fy - ty0 as f32;
            for x in 0..sw {
                let i = y * sw + x;
                let lv = lp[i];
                let mut lf = lv;
                if eq > 0.0 {
                    let fx = ((x as f32 + 0.5) * ntx as f32 / sw as f32 - 0.5).max(0.0).min(ntx as f32 - 1.0);
                    let tx0 = fx as usize;
                    let tx1 = (tx0 + 1).min(ntx - 1);
                    let wx = fx - tx0 as f32;
                    // the curve is the cumulative count at the top of each bin
                    let pos = lv * NB as f32 - 1.0;
                    let b0 = (pos.max(0.0) as usize).min(NB - 1);
                    let b1 = (b0 + 1).min(NB - 1);
                    let wb = (pos - b0 as f32).max(0.0).min(1.0);
                    let at = |tx: usize, ty: usize| -> f32 {
                        let c = &cdf[(ty * ntx + tx) * NB..];
                        if pos < 0.0 {
                            c[0] * (lv * NB as f32)
                        } else {
                            c[b0] + (c[b1] - c[b0]) * wb
                        }
                    };
                    let top = at(tx0, ty0) + (at(tx1, ty0) - at(tx0, ty0)) * wx;
                    let bot = at(tx0, ty1) + (at(tx1, ty1) - at(tx0, ty1)) * wx;
                    let e = top + (bot - top) * wy;
                    lf = lv + (e - lv) * eq;
                }
                let r = self.raw[i];
                let k = ((lf + 0.03) / (r[3] + 0.03)).max(0.25).min(3.0);
                g[i] = [r[0] * k, r[1] * k, r[2] * k, lf];
            }
        }
        self.g = g;
        self.cdf = cdf;
        self.levels(full);
    }

    /// Orientation of local structure from a smoothed structure tensor, so
    /// strokes follow blades, hair and edges. Flat areas fall back to a
    /// near-vertical resting lean.
    fn flow_field(&self, lum: &[f32], c: usize, r: usize) -> Vec<f32> {
        let asp = self.p[P_ASPECT].max(0.5);
        let at = |x: isize, y: isize| -> f32 {
            let x = x.clamp(0, c as isize - 1) as usize;
            let y = y.clamp(0, r as isize - 1) as usize;
            lum[y * c + x]
        };
        let (mut jxx, mut jxy, mut jyy) = (vec![0.0f32; c * r], vec![0.0f32; c * r], vec![0.0f32; c * r]);
        for y in 0..r as isize {
            for x in 0..c as isize {
                let gx = (at(x + 1, y - 1) + 2.0 * at(x + 1, y) + at(x + 1, y + 1)
                    - at(x - 1, y - 1) - 2.0 * at(x - 1, y) - at(x - 1, y + 1)) * 0.125;
                let gy = (at(x - 1, y + 1) + 2.0 * at(x, y + 1) + at(x + 1, y + 1)
                    - at(x - 1, y - 1) - 2.0 * at(x, y - 1) - at(x + 1, y - 1)) * (0.125 / asp);
                let i = y as usize * c + x as usize;
                jxx[i] = gx * gx;
                jxy[i] = gx * gy;
                jyy[i] = gy * gy;
            }
        }
        let rad = ((c.max(r) as f32) * 0.012).max(2.0) as isize;
        for _ in 0..2 {
            jxx = blur_v(&blur_h(&jxx, c, r, rad), c, r, rad);
            jxy = blur_v(&blur_h(&jxy, c, r, rad), c, r, rad);
            jyy = blur_v(&blur_h(&jyy, c, r, rad), c, r, rad);
        }
        let mean_tr = (0..c * r).map(|i| jxx[i] + jyy[i]).sum::<f32>() / (c * r) as f32 + 1e-6;
        let rest = core::f32::consts::FRAC_PI_2 + self.p[P_LEAN] * 0.6;
        let (rc, rs) = ((2.0 * rest).cos(), (2.0 * rest).sin());
        (0..c * r)
            .map(|i| {
                let (a, b, d) = (jxx[i], jxy[i], jyy[i]);
                let tr = a + d + 1e-6;
                let coh = (((a - d) * (a - d) + 4.0 * b * b).sqrt() / tr).min(1.0);
                // gradient orientation (doubled angle), turned 90 degrees
                let (gc, gs) = ((a - d) / tr, 2.0 * b / tr);
                // weak structure (flat sky, soft gradients) rests at the default lean
                let w = coh * coh * (tr / (tr + 0.8 * mean_tr));
                let vx = -gc * w + rc * (1.0 - w) * 0.8;
                let vy = -gs * w + rs * (1.0 - w) * 0.8;
                0.5 * vy.atan2(vx)
            })
            .collect()
    }

    fn build_tone(&mut self) {
        let (lo, hi) = if self.p[P_AUTOLEVEL] > 0.5 { (self.lo, self.hi) } else { (0.0, 1.0) };
        let inv = 1.0 / (hi - lo).max(1e-3);
        let br = self.p[P_BRIGHT];
        let gm = self.p[P_GAMMA].max(0.05);
        let invert = self.p[P_INVERT] > 0.5;
        for i in 0..=TONE_N {
            let x = i as f32 / TONE_N as f32;
            let mut l = clamp01((x - lo) * inv);
            l = fpow(l, 1.0 / gm);
            l = clamp01(l * br);
            if invert {
                l = 1.0 - l;
            }
            self.tone[i] = l;
        }
    }

    #[inline(always)]
    fn tone(&self, l: f32) -> f32 {
        let i = (clamp01(l) * TONE_N as f32) as usize;
        unsafe { *self.tone.get_unchecked(i) }
    }

    /// Six bilinear samples (2 wide x 3 tall) at integer offsets from
    /// (gx, gy). They share one fractional offset, so a 3x4 patch of the grid
    /// is enough: 12 loads instead of 24.
    #[inline(always)]
    fn patch6(&self, gx: f32, gy: f32) -> [[f32; 4]; 6] {
        let (w, h) = (self.sw as isize, self.sh as isize);
        let xf = floorf(gx);
        let yf = floorf(gy);
        let (fx, fy) = (gx - xf, gy - yf);
        let (x0, y0) = (xf as isize, yf as isize);
        let mut pt = [[[0.0f32; 4]; 3]; 4];
        if x0 >= 0 && y0 >= 0 && x0 + 2 < w && y0 + 3 < h {
            for (j, prow) in pt.iter_mut().enumerate() {
                let base = (y0 as usize + j) * self.sw + x0 as usize;
                for (i, cell) in prow.iter_mut().enumerate() {
                    *cell = unsafe { *self.g.get_unchecked(base + i) };
                }
            }
        } else {
            for (j, prow) in pt.iter_mut().enumerate() {
                let yy = (y0 + j as isize).clamp(0, h - 1) as usize;
                for (i, cell) in prow.iter_mut().enumerate() {
                    let xx = (x0 + i as isize).clamp(0, w - 1) as usize;
                    *cell = unsafe { *self.g.get_unchecked(yy * self.sw + xx) };
                }
            }
        }
        let mut o = [[0.0f32; 4]; 6];
        for j in 0..3 {
            for i in 0..2 {
                let (a, b, c, d) = (&pt[j][i], &pt[j][i + 1], &pt[j + 1][i], &pt[j + 1][i + 1]);
                let dst = &mut o[j * 2 + i];
                for k in 0..4 {
                    let t = a[k] + (b[k] - a[k]) * fx;
                    let u = c[k] + (d[k] - c[k]) * fx;
                    dst[k] = t + (u - t) * fy;
                }
            }
        }
        o
    }

    /// Render one frame at time `t` (seconds) into the cell buffer.
    /// Returns the number of glyph-cache misses.
    pub fn frame(&mut self, t_raw: f32) -> u32 {
        if self.cols == 0 || self.desc.is_empty() || self.g.is_empty() || self.iw == 0 {
            return 0;
        }
        if self.tkey != [self.p[P_EQ], self.p[P_DETAIL]] && self.raw.len() == self.g.len() {
            self.retone(true);
        }
        if self.lut_simple != self.p[P_SIMPLE] {
            self.lut_simple = self.p[P_SIMPLE];
            self.lut.fill(EMPTY);
        }
        self.build_tone();
        self.misses = 0;
        let p = self.p;
        let mode = p[P_MODE] as u32;
        let a = p[P_AMOUNT];
        let t = t_raw * p[P_SPEED];
        let crisp = p[P_CRISP];
        let contrast = p[P_CONTRAST];
        let shimmer = p[P_SHIMMER];
        let vivid = clamp01(p[P_VIVID]);
        let bgfill = p[P_BGFILL];
        let cmode = p[P_COLORMODE] as u32;
        let aspect = p[P_ASPECT].max(0.5);
        let (lo, hi) = if p[P_AUTOLEVEL] > 0.5 { (self.lo, self.hi) } else { (0.0, 1.0) };
        let cinv = 1.0 / (hi - lo).max(1e-3);
        let br = p[P_BRIGHT];
        let stops = [
            [p[P_STOPS], p[P_STOPS + 1], p[P_STOPS + 2]],
            [p[P_STOPS + 3], p[P_STOPS + 4], p[P_STOPS + 5]],
            [p[P_STOPS + 6], p[P_STOPS + 7], p[P_STOPS + 8]],
        ];
        let (cols, rows) = (self.cols, self.rows);
        let (fc, fr) = (cols as f32, rows as f32);
        let pactive = p[P_PACTIVE] > 0.5;
        let (px, py) = (p[P_PX], p[P_PY]);
        let (camx, camy) = (p[P_CAMX], p[P_CAMY]);
        let ink_n = self.ink.len() as u32;
        let tq18 = floorf(t * 18.0) as u32;
        let tq6 = floorf(t * 6.0) as u32;

        // Decode sweep progress: sweep in, hold, sweep out.
        let dec_ph = {
            let ph = (t / 9.0) - floorf(t / 9.0);
            if ph < 0.4 {
                ph / 0.4 * 1.3 - 0.12
            } else if ph < 0.8 {
                1.2
            } else {
                1.18 - (ph - 0.8) / 0.2 * 1.3
            }
        };
        let (rcx, rcy) = if pactive { (px, py) } else { (fc * 0.5, fr * 0.5) };
        let (sw, sh) = (self.sw, self.sh);
        let mut vb = core::mem::take(&mut self.vb);
        let mut sc = core::mem::take(&mut self.sc);
        vb.resize(sw * sh, 0.0);
        sc.resize(cols * rows, Scr::default());
        let mut fld = core::mem::take(&mut self.fld);
        let fnx = cols / FSTEP + 2;
        let fny = rows / FSTEP + 2;
        if matches!(mode, 1 | 2 | 7 | 8) {
            fld.resize(fnx * fny, [0.0, 0.0, 1.0]);
            for j in 0..fny {
                for i in 0..fnx {
                    fld[j * fnx + i] = field(mode, (i * FSTEP) as f32, (j * FSTEP) as f32, t, a, aspect);
                }
            }
        }

        for r in 0..rows {
            let fry = r as f32;
            for c in 0..cols {
                let fcx = c as f32;
                let mut dx = 0.0f32;
                let mut dy = 0.0f32;
                let mut bmod = 1.0f32;
                let mut over: i32 = -1;
                let mut flash = 0.0f32;
                match mode {
                    1 | 2 => {
                        // Breathe / Flow: smooth noise fields evaluated on a
                        // coarse lattice (every FSTEP cells) and interpolated.
                        let f = fld_at(&fld, fnx, fcx, fry);
                        dx = f[0];
                        dy = f[1];
                        bmod = f[2];
                    }
                    3 => {
                        // Ripple: a calm wave from the centre (or the pointer),
                        // plus rings from clicks.
                        let ox = fcx - rcx;
                        let oy = (fry - rcy) * aspect;
                        let dist = (ox * ox + oy * oy).sqrt() + 1e-3;
                        let wv = fsin(dist * 0.3 - t * 3.2) * 0.7 / (1.0 + dist * 0.02);
                        dx = ox / dist * wv * a * 0.9;
                        dy = oy / dist * wv * a * 0.9 / aspect;
                        bmod = 1.0 + wv * 0.2 * a;
                        for rp in self.rip.iter() {
                            let age = t_raw - rp[2];
                            if !(0.0..6.0).contains(&age) {
                                continue;
                            }
                            let ox = fcx - rp[0];
                            let oy = (fry - rp[1]) * aspect;
                            let dist = (ox * ox + oy * oy).sqrt() + 1e-3;
                            let front = age * 30.0;
                            let near = 1.0 - ((dist - front).abs() / 18.0).min(1.0);
                            if near <= 0.0 {
                                continue;
                            }
                            let fade = 1.0 - age / 6.0;
                            let w2 = fsin(dist * 0.45 - age * 9.0) * near * fade * 1.6;
                            dx += ox / dist * w2 * a;
                            dy += oy / dist * w2 * a / aspect;
                            bmod += w2 * 0.35 * a;
                        }
                    }
                    4 => {
                        // Parallax: luminance as a depth guess, camera sways.
                        let d = unsafe { *self.depth.get_unchecked(r * cols + c) };
                        let (cxm, cym) = if pactive {
                            (camx, camy)
                        } else {
                            (fsin(t * 0.45), 0.5 * fsin(t * 0.31 + 1.0))
                        };
                        let k = (d - 0.5) * a * 3.2;
                        dx = cxm * k;
                        dy = cym * k / aspect * 1.4;
                        bmod = 1.0 + 0.1 * a * (d - 0.5) * cxm;
                    }
                    5 => {
                        // Decode: glyphs scramble in along a diagonal front.
                        let f = (fcx / fc) * 0.35
                            + (fry / fr) * 0.65
                            + unit(h2(c as u32, r as u32 ^ 0x51)) * 0.06;
                        let band = 0.12;
                        if f < dec_ph - band {
                            // settled
                        } else if f < dec_ph {
                            let k = (dec_ph - f) / band;
                            if ink_n > 0 {
                                over = self.ink[(h2(h2(c as u32, r as u32), tq18) % ink_n) as usize] as i32;
                            }
                            flash = (1.0 - k) * 0.7;
                            bmod = 1.1;
                        } else {
                            bmod = 0.0;
                            if unit(h2(c as u32 ^ 0x77, r as u32)) < 0.015 {
                                bmod = 0.35;
                            }
                        }
                    }
                    6 => {
                        // Rain: falling streams reveal the image.
                        let cu = c as u32;
                        let speed = (6.0 + unit(h2(cu, 77)) * 18.0) * (0.4 + a);
                        let len = 6.0 + unit(h2(cu, 78)) * 24.0;
                        let cycle = fr + len + 12.0;
                        let head0 = t * speed + unit(h2(cu, 79)) * cycle * 4.0;
                        let head = head0 - cycle * floorf(head0 / cycle);
                        let d = head - fry;
                        if (0.0..len).contains(&d) {
                            let k = 1.0 - d / len;
                            bmod = 0.4 + 0.95 * k;
                            if d < 1.0 {
                                if ink_n > 0 {
                                    over = self.ink[(h2(h2(cu, r as u32), tq18) % ink_n) as usize] as i32;
                                }
                                flash = 0.75;
                            } else if unit(h2(h2(cu, r as u32), tq6)) < 0.05 && ink_n > 0 {
                                over = self.ink[(h2(cu ^ 3, r as u32 ^ tq6) % ink_n) as usize] as i32;
                            }
                        } else {
                            bmod = 0.4;
                        }
                    }
                    8 => {
                        // Wind: gusts roll across the picture; strokes lean
                        // with them (see tilt below).
                        let f = fld_at(&fld, fnx, fcx, fry);
                        dx = f[0];
                        dy = f[1];
                        bmod = f[2];
                    }
                    9 => {
                        // Drift: a slow swim. The subject bobs, its body
                        // pulses from the top down and the lower part trails.
                        let (cx, cy) = (fc * 0.5, fr * 0.45);
                        let v = fry / fr;
                        let pulse = fsin(t * 1.5 - v * 2.2);
                        let k = 0.035 * a * pulse;
                        dx = (fcx - cx) * k + fsin(t * 0.9 + fry * 0.12 + fcx * 0.015) * a * 1.2 * v * v;
                        dy = (fry - cy) * k * 0.6 - fsin(t * 0.55) * a * 1.4 / aspect * 2.0;
                        bmod = 1.0 + 0.1 * a * pulse;
                    }
                    7 => {
                        // Glitch: torn bands and corrupted glyphs.
                        let band = (r as u32 + (h2(tq6, 3) % 7)) / (2 + h2(tq6, 9) % 5);
                        let hb = unit(h2(band, tq6));
                        if hb < 0.16 * a {
                            dx = (unit(h2(band, tq6 ^ 0xabc)) - 0.5) * fc * 0.12 * a;
                            flash = 0.12;
                            if unit(h2(h2(c as u32, r as u32), tq18)) < 0.2 && ink_n > 0 {
                                over = self.ink[(h2(c as u32, r as u32 ^ tq18) % ink_n) as usize] as i32;
                            }
                        }
                        if unit(h2(tq6, 0x55)) < 0.04 {
                            dx += 1.5;
                        }
                        bmod *= fld_at(&fld, fnx, fcx, fry)[2];
                    }
                    _ => {}
                }

                // ---- pass 1: six interior samples from one 3x4 patch
                let s = self.patch6((fcx + dx) * 2.0, (fry + dy) * 3.0);
                let ci = r * cols + c;
                let (mut cr, mut cg, mut cb) = (0.0f32, 0.0f32, 0.0f32);
                for (k, sk) in s.iter().enumerate() {
                    cr += sk[0];
                    cg += sk[1];
                    cb += sk[2];
                    let vi = (3 * r + (k >> 1)) * sw + 2 * c + (k & 1);
                    unsafe { *vb.get_unchecked_mut(vi) = self.tone(sk[3]) * bmod };
                }
                unsafe {
                    *sc.get_unchecked_mut(ci) = Scr {
                        col: [cr * (1.0 / 6.0), cg * (1.0 / 6.0), cb * (1.0 / 6.0)],
                        bmod,
                        flash,
                        over,
                        tilt: if mode == 8 { -dx * 0.55 } else { -dx * 0.25 },
                    };
                }
            }
        }

        // ---- pass 2: contrast, glyph lookup, colour
        let mut pc = [0.0f32; POW_N + 1];
        let mut pg = [0.0f32; POW_N + 1];
        for i in 0..=POW_N {
            let x = i as f32 / POW_N as f32;
            pc[i] = fpow(x, crisp);
            pg[i] = fpow(x, contrast);
        }
        let do_crisp = crisp > 1.01;
        let do_con = contrast > 1.01;
        let powl = |tab: &[f32; POW_N + 1], x: f32| -> f32 {
            unsafe { *tab.get_unchecked((x.min(1.0) * POW_N as f32) as usize) }
        };
        let sw_i = sw as isize;
        let sh_i = sh as isize;
        let style = p[P_STYLE] as u32;
        let strokes = style == 2;
        let accent = clamp01(p[P_ACCENT]) * 0.05;
        let tq05 = floorf(t * 0.7) as u32;
        const ACC: [[f32; 3]; 3] = [[1.0, 0.84, 0.36], [1.0, 0.52, 0.78], [0.5, 0.95, 1.0]];
        const ANG_K: f32 = 256.0 / core::f32::consts::PI;
        // Structure gate: shape deviations smaller than the noise floor tau are
        // shrunk towards the cell mean (a Wiener-style s^2 / (s^2 + tau^2)
        // gain), so flat skin, sky and fur read as clean tone rather than as
        // random letters, while real edges keep their full shape.
        let tau = clamp01(p[P_STRUCT]) * 0.09;
        let tau2 = tau * tau;
        // Density error diffusion (Floyd-Steinberg on the cell mean), so
        // smooth gradients come out as an even mix of neighbouring glyphs.
        let diffuse = clamp01(p[P_DIFFUSE]);
        let mut err = core::mem::take(&mut self.err);
        err.clear();
        err.resize(2 * (cols + 2), 0.0);
        let dscale = self.dscale.max(0.05);
        for r in 0..rows {
            if diffuse > 0.0 {
                let (a, b) = err.split_at_mut(cols + 2);
                a.copy_from_slice(b);
                b.fill(0.0);
            }
            for c in 0..cols {
                let ci = r * cols + c;
                let scr = unsafe { *sc.get_unchecked(ci) };
                let mut v = [0.0f32; 6];
                for (k, x) in v.iter_mut().enumerate() {
                    *x = unsafe { *vb.get_unchecked((3 * r + (k >> 1)) * sw + 2 * c + (k & 1)) };
                }
                let lmean = (v[0] + v[1] + v[2] + v[3] + v[4] + v[5]) * (1.0 / 6.0);
                if scr.over < 0 && !strokes {
                    if tau2 > 0.0 {
                        let mut s2 = 0.0;
                        for x in v.iter() {
                            s2 += (x - lmean) * (x - lmean);
                        }
                        s2 *= 1.0 / 6.0;
                        let gain = s2 / (s2 + tau2);
                        for x in v.iter_mut() {
                            *x = lmean + (*x - lmean) * gain;
                        }
                    }
                    if do_crisp {
                        // Directional contrast: each region is compared with
                        // the neighbouring regions just outside the cell.
                        let orig = v;
                        for j in 0..3usize {
                            for i in 0..2usize {
                                let k = j * 2 + i;
                                let mut m = orig[k];
                                let yy = (3 * r + j) as isize;
                                let xx = (2 * c + i) as isize + if i == 0 { -1 } else { 1 };
                                if xx >= 0 && xx < sw_i {
                                    m = m.max(unsafe { *vb.get_unchecked(yy as usize * sw + xx as usize) });
                                }
                                if j != 1 {
                                    let y2 = yy + if j == 0 { -1 } else { 1 };
                                    if y2 >= 0 && y2 < sh_i {
                                        m = m.max(unsafe {
                                            *vb.get_unchecked(y2 as usize * sw + 2 * c + i)
                                        });
                                    }
                                }
                                if m > 1e-4 {
                                    v[k] = m * powl(&pc, orig[k] / m);
                                }
                            }
                        }
                    }
                    if do_con {
                        let m = v.iter().cloned().fold(0.0f32, f32::max);
                        if m > 1e-4 {
                            let im = 1.0 / m;
                            for x in v.iter_mut() {
                                *x = m * powl(&pg, *x * im);
                            }
                        }
                    }
                }
                // "Life": slow, smooth dither so threshold glyphs breathe.
                let dith = if shimmer > 0.0 {
                    let tw = unsafe { *self.twk.get_unchecked(ci) };
                    fsin(t * tw[1] + tw[0]) * shimmer * (0.6 / LUT_LEVELS)
                } else {
                    0.0
                };

                // ---- glyph lookup (cached)
                let glyph = if strokes {
                    // Strokes: the glyph byte carries the stroke angle.
                    let th = *self.flow.get(ci).unwrap_or(&core::f32::consts::FRAC_PI_2) + scr.tilt.max(-1.1).min(1.1);
                    let q = th * ANG_K;
                    (q - 256.0 * floorf(q / 256.0)) as u32 as u8
                } else if scr.over >= 0 {
                    scr.over as u8
                } else {
                    // Tone 1.0 maps to the densest glyph's mean coverage, so the
                    // brightest parts of a picture don't all collapse onto it.
                    let e = if diffuse > 0.0 { unsafe { *err.get_unchecked(c + 1) } } else { 0.0 };
                    let mut key = 0usize;
                    let mut want = 0.0;
                    for (k, x) in v.iter().enumerate() {
                        let y = (x * dscale + e).max(0.0);
                        want += y;
                        let q = ((y + dith) * LUT_LEVELS).max(0.0).min(LUT_LEVELS - 1.0) as usize;
                        key |= q << (k as u32 * LUT_BITS);
                    }
                    let hit = unsafe { *self.lut.get_unchecked(key) };
                    let g = if hit != EMPTY {
                        hit
                    } else {
                        let mut cv = [0.0f32; 6];
                        for (k, x) in cv.iter_mut().enumerate() {
                            *x = (((key >> (k as u32 * LUT_BITS)) & 15) as f32 + 0.5) / LUT_LEVELS;
                        }
                        let g = self.nearest(&cv);
                        unsafe { *self.lut.get_unchecked_mut(key) = g };
                        self.misses += 1;
                        g
                    };
                    if diffuse > 0.0 {
                        let got = unsafe { *self.dmean.get_unchecked(g as usize) };
                        let d = ((want * (1.0 / 6.0) - got) * diffuse).max(-0.25).min(0.25);
                        unsafe {
                            *err.get_unchecked_mut(c + 2) += d * (7.0 / 16.0);
                            *err.get_unchecked_mut(cols + 2 + c) += d * (3.0 / 16.0);
                            *err.get_unchecked_mut(cols + 2 + c + 1) += d * (5.0 / 16.0);
                            *err.get_unchecked_mut(cols + 2 + c + 2) += d * (1.0 / 16.0);
                        }
                    }
                    g
                };

                // ---- colour
                let (fr_, fg_, fb_, br_, bg_, bb_);
                let bm = scr.bmod.max(0.0);
                if cmode == 0 {
                    let cr = clamp01((scr.col[0] - lo) * cinv * br);
                    let cg = clamp01((scr.col[1] - lo) * cinv * br);
                    let cb = clamp01((scr.col[2] - lo) * cinv * br);
                    let m = cr.max(cg).max(cb).max(1e-3);
                    // vivid=0 keeps true colour, vivid=1 lifts every glyph to
                    // full brightness at its hue (glyph shape carries the tone).
                    fr_ = (cr + (cr / m - cr) * vivid) * bm;
                    fg_ = (cg + (cg / m - cg) * vivid) * bm;
                    fb_ = (cb + (cb / m - cb) * vivid) * bm;
                    br_ = cr * bgfill;
                    bg_ = cg * bgfill;
                    bb_ = cb * bgfill;
                } else {
                    let l = clamp01(lmean);
                    let (s0, s1, w) = if l < 0.5 { (0, 1, l * 2.0) } else { (1, 2, l * 2.0 - 1.0) };
                    let gr = stops[s0][0] + (stops[s1][0] - stops[s0][0]) * w;
                    let gg = stops[s0][1] + (stops[s1][1] - stops[s0][1]) * w;
                    let gb = stops[s0][2] + (stops[s1][2] - stops[s0][2]) * w;
                    let lift = 0.4 + 0.6 * vivid;
                    let k = bm.min(1.4);
                    fr_ = gr.max(stops[1][0] * lift) * k;
                    fg_ = gg.max(stops[1][1] * lift) * k;
                    fb_ = gb.max(stops[1][2] * lift) * k;
                    br_ = gr * bgfill;
                    bg_ = gg * bgfill;
                    bb_ = gb * bgfill;
                }
                let fl = scr.flash;
                let (mut fr2, mut fg2, mut fb2) = (fr_ + (1.0 - fr_) * fl, fg_ + (1.0 - fg_) * fl, fb_ + (1.0 - fb_) * fl);
                let dens = if strokes {
                    (clamp01(lmean) * 255.0) as u32
                } else {
                    (*self.dens.get(glyph as usize).unwrap_or(&0)) as u32
                };
                if accent > 0.0 && dens > 60 {
                    // A few glyphs at a time take an accent colour for a moment.
                    let h = h2(h2(c as u32, r as u32), tq05 + (c as u32 & 3));
                    if unit(h) < accent {
                        let a3 = ACC[(h >> 16) as usize % 3];
                        let lum = (0.4 + 0.6 * (fr2.max(fg2).max(fb2))).min(1.0);
                        fr2 = a3[0] * lum;
                        fg2 = a3[1] * lum;
                        fb2 = a3[2] * lum;
                    }
                }
                unsafe {
                    *self.out.get_unchecked_mut(ci * 2) = glyph as u32 | (pack(fr2, fg2, fb2, 0) << 8);
                    *self.out.get_unchecked_mut(ci * 2 + 1) = pack(br_, bg_, bb_, dens);
                }
            }
        }
        self.vb = vb;
        self.err = err;
        self.sc = sc;
        self.fld = fld;
        self.misses
    }
}

/// Smooth motion fields (dx, dy, brightness) for the noise-driven modes.
fn field(mode: u32, x: f32, y: f32, t: f32, a: f32, aspect: f32) -> [f32; 3] {
    match mode {
        1 => {
            // Breathe: slow luminous swell plus a faint drift.
            let n = vnoise(x * 0.05, y * 0.09, t * 0.22);
            [
                0.25 * a * vnoise(x * 0.04, y * 0.07, t * 0.3 + 3.0),
                0.15 * a * vnoise(x * 0.04 + 9.0, y * 0.07, t * 0.3),
                1.0 + 0.16 * a * fsin(t * 1.3 + n * 4.0),
            ]
        }
        2 => {
            // Flow: domain-warped drift, like heat haze or water.
            let f = 0.03;
            let tt = t * 0.32;
            let n1 = vnoise(x * f, y * f * aspect, tt)
                + 0.5 * vnoise(x * f * 2.3, y * f * 2.3 * aspect, tt * 1.7 + 5.0);
            let n2 = vnoise(x * f + 17.0, y * f * aspect, tt)
                + 0.5 * vnoise(x * f * 2.3 + 3.0, y * f * 2.3 * aspect, tt * 1.7 + 9.0);
            [a * 2.6 * n1, a * 1.3 * n2, 1.0 + 0.07 * a * n1]
        }
        8 => {
            // Wind: travelling gusts, stronger where the noise says so.
            let g = 0.5 + 0.5 * vnoise(x * 0.03 - t * 0.3, y * 0.05 * aspect, t * 0.1);
            let ph = x * 0.07 + y * 0.025 * aspect - t * 1.9 + g * 2.5;
            let s = (fsin(ph) * 0.65 + fsin(ph * 0.53 + 1.7) * 0.35) * (0.35 + 0.9 * g);
            [-(s + 0.35) * a * 1.1, s.abs() * a * 0.12, 1.0 + 0.16 * a * s]
        }
        _ => [0.0, 0.0, 1.0 + 0.06 * vnoise(x * 0.05, y * 0.09, t * 0.2)],
    }
}

#[inline(always)]
fn fld_at(fld: &[[f32; 3]], fnx: usize, x: f32, y: f32) -> [f32; 3] {
    let gx = x * (1.0 / FSTEP as f32);
    let gy = y * (1.0 / FSTEP as f32);
    let (x0, y0) = (gx as usize, gy as usize);
    let (fx, fy) = (gx - x0 as f32, gy - y0 as f32);
    let i = y0 * fnx + x0;
    unsafe {
        let (a, b, c, d) = (
            fld.get_unchecked(i),
            fld.get_unchecked(i + 1),
            fld.get_unchecked(i + fnx),
            fld.get_unchecked(i + fnx + 1),
        );
        let mut o = [0.0f32; 3];
        for k in 0..3 {
            let t = a[k] + (b[k] - a[k]) * fx;
            let u = c[k] + (d[k] - c[k]) * fx;
            o[k] = t + (u - t) * fy;
        }
        o
    }
}

fn blur_h(src: &[f32], w: usize, h: usize, r: isize) -> Vec<f32> {
    let mut out = vec![0.0; w * h];
    let n = (2 * r + 1) as f32;
    for y in 0..h {
        let row = &src[y * w..(y + 1) * w];
        let mut s = 0.0;
        for k in -r..=r {
            s += row[k.clamp(0, w as isize - 1) as usize];
        }
        for x in 0..w {
            out[y * w + x] = s / n;
            let add = (x as isize + r + 1).clamp(0, w as isize - 1) as usize;
            let sub = (x as isize - r).clamp(0, w as isize - 1) as usize;
            s += row[add] - row[sub];
        }
    }
    out
}

fn blur_v(src: &[f32], w: usize, h: usize, r: isize) -> Vec<f32> {
    let mut out = vec![0.0; w * h];
    let n = (2 * r + 1) as f32;
    for x in 0..w {
        let mut s = 0.0;
        for k in -r..=r {
            s += src[k.clamp(0, h as isize - 1) as usize * w + x];
        }
        for y in 0..h {
            out[y * w + x] = s / n;
            let add = (y as isize + r + 1).clamp(0, h as isize - 1) as usize;
            let sub = (y as isize - r).clamp(0, h as isize - 1) as usize;
            s += src[add * w + x] - src[sub * w + x];
        }
    }
    out
}

// ----------------------------------------------------------------- C ABI

/// Reserve an RGBA buffer for a `w` x `h` image; JS writes pixels into it.
#[no_mangle]
pub extern "C" fn img_buf(w: u32, h: u32) -> *mut u8 {
    let e = eng();
    e.iw = w as usize;
    e.ih = h as usize;
    e.img.clear();
    e.img.resize(e.iw * e.ih * 4, 0);
    e.img.as_mut_ptr()
}

/// Reserve space for `n` glyph alpha bitmaps of `w` x `h`.
#[no_mangle]
pub extern "C" fn glyph_buf(n: u32, w: u32, h: u32) -> *mut u8 {
    let e = eng();
    e.gn = (n as usize).min(255);
    e.gw = w as usize;
    e.gh = h as usize;
    e.gbuf.clear();
    e.gbuf.resize(e.gn * e.gw * e.gh, 0);
    e.gbuf.as_mut_ptr()
}

#[no_mangle]
pub extern "C" fn glyph_commit() {
    eng().commit_glyphs();
}

/// Rebuild the sub-cell grid for `cols` x `rows` cells; returns the output pointer.
#[no_mangle]
pub extern "C" fn layout(cols: u32, rows: u32) -> *const u32 {
    let e = eng();
    e.layout(cols as usize, rows as usize);
    e.out.as_ptr()
}

/// Re-read the image into the current grid (call after writing a new video frame
/// of the same size into the image buffer).
#[no_mangle]
pub extern "C" fn refresh() {
    eng().refresh();
}

#[no_mangle]
pub extern "C" fn params_ptr() -> *mut f32 {
    eng().p.as_mut_ptr()
}

#[no_mangle]
pub extern "C" fn out_ptr() -> *const u32 {
    eng().out.as_ptr()
}

#[no_mangle]
pub extern "C" fn dens_ptr() -> *const u8 {
    eng().dens.as_ptr()
}

#[no_mangle]
pub extern "C" fn set_ripple(i: u32, x: f32, y: f32, t0: f32) {
    eng().rip[(i as usize) % 8] = [x, y, t0];
}

/// Render a frame. Returns the number of glyph-cache misses (0 when warm).
#[no_mangle]
pub extern "C" fn frame(t: f32) -> u32 {
    eng().frame(t)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fast_math_is_close() {
        for i in 1..100 {
            let x = i as f32 / 100.0;
            for &p in &[0.5f32, 1.0, 2.2, 3.0] {
                let a = fpow(x, p);
                let b = x.powf(p);
                assert!((a - b).abs() < 0.01, "pow {x} {p}: {a} vs {b}");
            }
            let s = fsin(x * 20.0 - 10.0);
            assert!((s - (x * 20.0 - 10.0).sin()).abs() < 0.01);
        }
    }

    #[test]
    fn renders_a_gradient() {
        let mut e = Engine::new();
        // two glyphs: blank and a full block
        let (w, h) = (6, 12);
        let mut alpha = vec![0u8; 2 * w * h];
        for v in alpha[w * h..].iter_mut() {
            *v = 255;
        }
        e.set_glyphs(2, w, h, &alpha);
        let (iw, ih) = (64, 32);
        let mut img = vec![0u8; iw * ih * 4];
        for y in 0..ih {
            for x in 0..iw {
                let o = (y * iw + x) * 4;
                let v = (x * 255 / (iw - 1)) as u8;
                img[o..o + 4].copy_from_slice(&[v, v, v, 255]);
            }
        }
        e.set_image(iw, ih, &img);
        e.layout(16, 4);
        e.frame(0.0);
        let out = e.out();
        assert_eq!(out[0] & 0xff, 0, "dark side should be blank");
        assert_eq!(out[(16 - 1) * 2] & 0xff, 1, "bright side should be solid");
    }

    /// Odd inputs must never trap: a trap in wasm kills the engine for the page.
    #[test]
    fn survives_odd_inputs() {
        let mut e = Engine::new();
        // no glyphs and no image yet
        e.layout(4, 3);
        for m in 0..10 {
            e.p[P_MODE] = m as f32;
            e.frame(1.0);
        }
        e.refresh();
        // one glyph, a 1x1 image, a huge grid over it, every mode and style
        e.set_glyphs(1, 4, 8, &[255u8; 32]);
        e.set_image(1, 1, &[200, 10, 30, 255]);
        for &(c, r) in &[(1usize, 1usize), (300, 1), (1, 200), (64, 40)] {
            e.layout(c, r);
            for m in 0..10 {
                for st in 0..3 {
                    e.p[P_MODE] = m as f32;
                    e.p[P_STYLE] = st as f32;
                    e.frame(m as f32 * 0.7);
                    e.refresh();
                }
            }
            assert_eq!(e.out().len(), c * r * 2);
        }
        // a transparent image and a wide one
        e.set_image(3, 2, &[0u8; 24]);
        e.layout(10, 10);
        e.frame(0.5);
        let wide: Vec<u8> = (0..2000 * 2 * 4).map(|i| (i % 251) as u8).collect();
        e.set_image(2000, 2, &wide);
        e.layout(80, 30);
        e.frame(2.0);
    }

    #[test]
    fn refresh_matches_layout_for_a_still() {
        let mut e = Engine::new();
        let (w, h) = (64usize, 48usize);
        e.iw = w;
        e.ih = h;
        e.img = (0..w * h).flat_map(|i| { let v = ((i % w) * 4) as u8; [v, v / 2, 255 - v, 255] }).collect();
        e.layout(16, 8);
        let g1 = e.g.clone();
        let (lo, hi) = (e.lo, e.hi);
        e.refresh();
        assert_eq!(e.g.len(), g1.len());
        for (a, b) in e.g.iter().zip(&g1) {
            for k in 0..4 {
                assert!((a[k] - b[k]).abs() < 1e-6);
            }
        }
        assert!((e.lo - lo).abs() < 1e-6 && (e.hi - hi).abs() < 1e-6);
    }

    #[test]
    fn strokes_follow_stripes() {
        let mut e = Engine::new();
        let (w, h) = (6, 12);
        let mut alpha = vec![0u8; 2 * w * h];
        for v in alpha[w * h..].iter_mut() {
            *v = 255;
        }
        e.set_glyphs(2, w, h, &alpha);
        // horizontal stripes: strokes should lie flat (angle near 0 or pi)
        let (iw, ih) = (96, 96);
        let mut img = vec![0u8; iw * ih * 4];
        for y in 0..ih {
            for x in 0..iw {
                let o = (y * iw + x) * 4;
                let v = if (y / 6) % 2 == 0 { 230 } else { 20 };
                img[o..o + 4].copy_from_slice(&[v, v, v, 255]);
            }
        }
        e.set_image(iw, ih, &img);
        e.p[P_STYLE] = 2.0;
        e.p[P_MODE] = 0.0;
        e.layout(24, 12);
        e.frame(0.0);
        let out = e.out();
        let i = (6 * 24 + 12) * 2;
        let code = (out[i] & 0xff) as i32;
        let off = code.min(256 - code);
        assert!(off < 24, "stroke angle code {code} should be near horizontal");
    }
}

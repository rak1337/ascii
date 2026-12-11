// The two passes. CELL runs once per character cell and decides what goes there; DRAW runs per pixel
// and only looks the answer up, so the cost per pixel is the same at 720p and at 4K.

export const VS = `#version 300 es
in vec2 p;
void main() { gl_Position = vec4(p, 0, 1); }`;

/** One fragment per cell: tone, dither, edges, colour. Writes rgb = colour, a = glyph index / 255. */
export const CELL = `#version 300 es
precision highp float;
uniform sampler2D SRC;
uniform vec2 GRID;        // cols, rows
uniform vec4 FIT;         // view uv -> source uv: scale xy, offset zw
uniform float LOD;        // mip level that averages one cell
uniform float RAMP;       // glyphs in the ramp (index 0 is blank)
uniform float GAIN, LIFT, GAMMA, INVERT, EDGES, DITHER, T, SHIMMER, FLIPY;
out vec4 o;

float lum(vec3 c) { return dot(c, vec3(.2126, .7152, .0722)); }
vec2 suv(vec2 cell) {
  vec2 uv = (cell + .5) / GRID;
  uv = uv * FIT.xy + FIT.zw;
  if (FLIPY > .5) uv.y = 1. - uv.y;
  return uv;
}
bool inside(vec2 uv) { return all(greaterThanEqual(uv, vec2(0))) && all(lessThanEqual(uv, vec2(1))); }
vec4 at(vec2 cell) { vec2 uv = suv(cell); return inside(uv) ? textureLod(SRC, uv, LOD) : vec4(0); }
float tone(float l) {
  l = clamp((l - .5) * GAIN + .5 + LIFT, 0., 1.);
  l = pow(l, GAMMA);
  return INVERT > .5 ? 1. - l : l;
}
// 4×4 ordered dither by cell; with shimmer it shifts over time, so flat areas sparkle gently.
float bayer(vec2 p) {
  ivec2 q = ivec2(mod(p, 4.));
  int m[16] = int[16](0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5);
  return (float(m[q.y * 4 + q.x]) + .5) / 16. - .5;
}
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }

void main() {
  vec2 cell = floor(gl_FragCoord.xy);
  vec2 uv = suv(cell);
  if (!inside(uv)) { o = vec4(0); return; }
  vec4 s = textureLod(SRC, uv, LOD);
  float l = tone(lum(s.rgb)) * s.a;
  float d = bayer(cell + (SHIMMER > .5 ? floor(vec2(hash(vec2(floor(T * 8.))) * 4., hash(vec2(floor(T * 8.) + 7.)) * 4.)) : vec2(0)));
  float n = RAMP - 1.;
  // Dither between neighbouring glyphs, but never lift true black off the blank (or white off the full).
  float keep = smoothstep(.0, .5 / n, l) * smoothstep(.0, .5 / n, 1. - l);
  float gi = clamp(floor(l * n + .5 + d * DITHER * keep), 0., n);
  // Edges: a Sobel on neighbouring cells; a strong one draws a line glyph along it.
  if (EDGES > 0.) {
    float tl = tone(lum(at(cell + vec2(-1, 1)).rgb)), tc = tone(lum(at(cell + vec2(0, 1)).rgb)), tr = tone(lum(at(cell + vec2(1, 1)).rgb));
    float ml = tone(lum(at(cell + vec2(-1, 0)).rgb)), mr = tone(lum(at(cell + vec2(1, 0)).rgb));
    float bl = tone(lum(at(cell + vec2(-1, -1)).rgb)), bc = tone(lum(at(cell + vec2(0, -1)).rgb)), br = tone(lum(at(cell + vec2(1, -1)).rgb));
    float gx = (tr + 2. * mr + br) - (tl + 2. * ml + bl);
    float gy = (tl + 2. * tc + tr) - (bl + 2. * bc + br);
    float mag = length(vec2(gx, gy));
    if (mag * EDGES > .9 && gi > 0.) {
      // Line runs across the gradient. Directions: 0 '-', 1 '/', 2 '|', 3 '\\'.
      float a = atan(gy, gx) + 3.14159265 / 2.;
      float k = mod(floor(a / (3.14159265 / 4.) + .5), 4.);
      gi = RAMP + k;
    }
  }
  o = vec4(s.rgb, gi / 255.);
}`;

/** Per pixel: which cell, where in it, then the glyph's coverage and the colour for this mode. */
export const DRAW = `#version 300 es
precision highp float;
uniform sampler2D CELLS, ATLAS;
uniform vec2 GRID, OUT;   // cols, rows; output size in px
uniform float NG;         // glyphs in the atlas
uniform float MODE;       // 0 ink, 1 source colour, 2 phosphor, 3 amber
uniform float TINT;       // how much of the source colour fills the cell behind the glyph
uniform float SAT;        // colour boost for source mode
uniform vec3 BG, FG;
out vec4 o;

void main() {
  vec2 px = vec2(gl_FragCoord.x, OUT.y - gl_FragCoord.y); // y down, like text
  vec2 g = px / OUT * GRID;
  vec2 cell = floor(g), f = fract(g);
  vec4 c = texelFetch(CELLS, ivec2(cell.x, GRID.y - 1. - cell.y), 0);
  float gi = floor(c.a * 255. + .5);
  float cov = texture(ATLAS, vec2((gi + clamp(f.x, .02, .98)) / NG, clamp(f.y, .02, .98))).r;
  vec3 src = c.rgb;
  float L = dot(src, vec3(.2126, .7152, .0722));
  vec3 ink = FG;
  if (MODE > .5 && MODE < 1.5) ink = clamp(mix(vec3(L), src, SAT) * 1.15, 0., 1.);
  else if (MODE > 1.5 && MODE < 2.5) ink = vec3(.33, 1., .52);
  else if (MODE > 2.5) ink = vec3(1., .69, .25);
  vec3 bg = MODE > .5 && MODE < 1.5 ? mix(BG, src * .55, TINT * step(.5, gi)) : BG;
  o = vec4(mix(bg, ink, cov), 1);
}`;

/** The built-in demo: a lit torus turning over a dark floor (after donut.c), drawn into the source. */
export const DEMO = `#version 300 es
precision highp float;
uniform vec2 R; uniform float T;
out vec4 o;
mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }
float torus(vec3 p) {
  p.yz *= rot(T * .7); p.xz *= rot(T * .45);
  vec2 q = vec2(length(p.xz) - 1., p.y);
  return length(q) - .42;
}
float map(vec3 p) { return min(torus(p), p.y + 1.6); }
vec3 nrm(vec3 p) { vec2 e = vec2(.001, 0); return normalize(vec3(map(p + e.xyy) - map(p - e.xyy), map(p + e.yxy) - map(p - e.yxy), map(p + e.yyx) - map(p - e.yyx))); }
float shadow(vec3 ro, vec3 rd) { float r = 1., t = .02; for (int i = 0; i < 40; i++) { float h = torus(ro + rd * t); r = min(r, 10. * h / t); t += clamp(h, .02, .3); if (h < .001 || t > 8.) break; } return clamp(r, 0., 1.); }
void main() {
  vec2 uv = (gl_FragCoord.xy - .5 * R) / R.y;
  vec3 ro = vec3(0, .35, -5.6), rd = normalize(vec3(uv, 1.5));
  float t = 0.; bool hit = false;
  for (int i = 0; i < 90; i++) { float d = map(ro + rd * t); if (d < .001) { hit = true; break; } t += d; if (t > 20.) break; }
  vec3 L = normalize(vec3(-.6, .9, -.5));
  vec3 col = vec3(.015 + .04 * (1. - length(uv)));
  if (hit) {
    vec3 p = ro + rd * t, n = nrm(p);
    float dif = max(dot(n, L), 0.) * shadow(p + n * .01, L);
    float spec = pow(max(dot(reflect(-L, n), -rd), 0.), 24.);
    bool floor_ = p.y < -1.59;
    vec3 base = floor_ ? vec3(.16) * (1. - smoothstep(2., 7., length(p.xz))) : vec3(.95, .62, .3);
    col = base * (.14 + 1.1 * dif) + spec * .8 * float(!floor_);
    if (!floor_) col = mix(col, vec3(.35, .75, 1.) * (.3 + .7 * dif), .35 * (1. - n.y) * .5);
  }
  o = vec4(pow(col, vec3(.85)), 1);
}`;

# Procedural sample images for the ASCII engine page (no downloads needed).
import numpy as np, sys, os
from PIL import Image
rng = np.random.default_rng(7)
out = sys.argv[1]

def vgrid(w, h, cells, seed):
    r = np.random.default_rng(seed)
    gw, gh = int(cells * w / max(w, h)) + 2, int(cells * h / max(w, h)) + 2
    g = r.random((gh + 1, gw + 1))
    ys = np.linspace(0, gh - 1.001, h); xs = np.linspace(0, gw - 1.001, w)
    y0 = ys.astype(int); x0 = xs.astype(int)
    fy = ys - y0; fx = xs - x0
    fy = fy * fy * (3 - 2 * fy); fx = fx * fx * (3 - 2 * fx)
    a = g[y0][:, x0]; b = g[y0][:, x0 + 1]; c = g[y0 + 1][:, x0]; d = g[y0 + 1][:, x0 + 1]
    top = a + (b - a) * fx; bot = c + (d - c) * fx
    return top + (bot - top) * fy[:, None]

def fbm(w, h, base, octs, seed):
    s = np.zeros((h, w)); amp = 1; tot = 0
    for o in range(octs):
        s += amp * vgrid(w, h, base * 2 ** o, seed + o); tot += amp; amp *= 0.5
    return s / tot

def save(a, name, q=86, g=2.2):
    Image.fromarray((np.clip(a, 0, 1) ** (1 / g) * 255).astype(np.uint8)).save(os.path.join(out, name), quality=q)

# ---------------------------------------------------------------- moon
def moon(W=900, H=900):
    y, x = np.mgrid[0:H, 0:W]
    nx = (x - W / 2) / (W * 0.40); ny = (y - H / 2) / (W * 0.40)
    r2 = nx ** 2 + ny ** 2
    inside = r2 < 1
    nz = np.sqrt(np.clip(1 - r2, 0, 1))
    # height field: craters + maria
    hgt = np.zeros((H, W))
    rr = np.random.default_rng(3)
    P = np.stack([nx, ny, nz], -1)
    for _ in range(180):
        c = rr.normal(size=3); c /= np.linalg.norm(c)
        if c[2] < -0.2: continue
        rad = 0.02 + rr.random() ** 3 * 0.22
        d = np.arccos(np.clip(P @ c, -1, 1)) / rad
        crater = np.where(d < 1, (d ** 2 - 1) * 0.35, np.exp(-((d - 1) * 3.5) ** 2) * 0.18)
        hgt += crater * rad
    hgt += (fbm(W, H, 6, 6, 11) - 0.5) * 0.06
    maria = fbm(W, H, 3, 4, 21)
    albedo = 0.85 - 0.38 * np.clip((maria - 0.48) * 4, 0, 1) + (fbm(W, H, 40, 3, 5) - 0.5) * 0.12
    gy, gx = np.gradient(hgt)
    n = np.stack([nx - gx * 22, ny - gy * 22, nz], -1)
    n /= np.linalg.norm(n, axis=-1, keepdims=True)
    L = np.array([-0.75, -0.35, 0.55]); L /= np.linalg.norm(L)
    diff = np.clip(n @ L, 0, 1)
    img = (diff * albedo)[..., None] * np.array([1.0, 0.97, 0.9])
    img += (0.035 * nz)[..., None] * np.array([0.5, 0.6, 1.0])
    img = np.where(inside[..., None], img, 0)
    # soft limb glow and stars
    glow = np.exp(-np.clip(np.sqrt(r2) - 1, 0, None) * 18) * 0.08 * (~inside)
    img += glow[..., None] * np.array([0.6, 0.7, 1.0])
    stars = (rr.random((H, W)) > 0.9985) & (~inside)
    img += stars[..., None] * rr.random((H, W))[..., None] * 0.9
    save(img, "moon.jpg", g=1.25)

# ---------------------------------------------------------------- sunset
def sunset(W=1200, H=750):
    y, x = np.mgrid[0:H, 0:W].astype(float)
    hz = H * 0.62
    t = np.clip(y / hz, 0, 1)
    sky = (np.array([0.05, 0.06, 0.22])[None, None] * (1 - t[..., None]) ** 1.5
           + np.array([0.95, 0.38, 0.18])[None, None] * t[..., None] ** 2.2
           + np.array([0.35, 0.12, 0.35])[None, None] * (np.sin(t * np.pi) ** 2)[..., None] * 0.6)
    sx, sy = W * 0.62, hz - H * 0.09
    d = np.sqrt((x - sx) ** 2 + (y - sy) ** 2)
    sun = np.clip(1 - (d - H * 0.07) / 3, 0, 1)
    glow = np.exp(-d / (H * 0.16)) * 0.9 + np.exp(-d / (H * 0.5)) * 0.35
    sky += (sun * 1.6)[..., None] * np.array([1.0, 0.92, 0.7]) + glow[..., None] * np.array([1.0, 0.6, 0.25])
    clouds = fbm(W, H, 5, 6, 31)
    cl = np.clip((clouds - 0.55) * 3, 0, 1) * (y < hz * 0.8) * np.clip(1 - np.abs(y - hz * 0.45) / (hz * 0.35), 0, 1)
    sky = sky * (1 - cl[..., None] * 0.55) + cl[..., None] * np.array([1.0, 0.45, 0.35]) * (0.5 + glow[..., None])
    img = sky.copy()
    # mountain ridges, far to near
    for i, (base, ampl, col, seed) in enumerate([
        (0.80, 0.22, [0.42, 0.20, 0.32], 41), (0.88, 0.20, [0.24, 0.10, 0.22], 42),
        (0.96, 0.16, [0.12, 0.05, 0.12], 43), (1.0, 0.10, [0.04, 0.02, 0.05], 44)]):
        prof = fbm(W, 1, 3 + i * 2, 6, seed)[0]
        ridge = hz * base - (prof - 0.3) * hz * ampl * 2.2
        m = (y > ridge[None, :]) & (y < hz)
        shade = np.array(col) + glow[..., None] * np.array([0.5, 0.25, 0.1]) * (0.5 - i * 0.12)
        img = np.where(m[..., None], shade, img)
    # water: reflected, rippled
    wy = y > hz
    ry = (2 * hz - y)
    ripple = (fbm(W, H, 90, 2, 51) - 0.5) * (y - hz) * 0.06
    ry2 = np.clip((ry + ripple).astype(int), 0, H - 1)
    rx = np.clip((x + ripple * 2).astype(int), 0, W - 1)
    refl = img[ry2, rx] * 0.55
    glit = np.clip((fbm(W, H, 220, 1, 61) - 0.7) * 6, 0, 1) * np.exp(-np.abs(x - sx) / (W * 0.05)) * 1.1
    refl += glit[..., None] * np.array([1.0, 0.75, 0.45])
    img = np.where(wy[..., None], refl + np.array([0.01, 0.02, 0.05]), img)
    save(img, "sunset.jpg", g=1.35)

# ---------------------------------------------------------------- raymarched still life
def still(W=1000, H=700):
    y, x = np.mgrid[0:H, 0:W].astype(np.float32)
    u = (x - W / 2) / H; v = -(y - H / 2) / H
    ro = np.array([0, 1.1, -4.2], np.float32)
    rd = np.stack([u, v - 0.12, np.full_like(u, 1.45)], -1); rd /= np.linalg.norm(rd, axis=-1, keepdims=True)
    S = [(np.array([-1.25, 0.75, 0.6]), 0.75, np.array([0.9, 0.25, 0.2])),
         (np.array([0.55, 1.0, 1.4]), 1.0, np.array([0.85, 0.85, 0.82])),
         (np.array([1.55, 0.45, -0.2]), 0.45, np.array([0.2, 0.45, 0.9]))]
    def sdf(p):
        d = p[..., 1].copy(); mid = np.zeros(p.shape[:-1], np.int8)
        for i, (c, r, _) in enumerate(S):
            ds = np.linalg.norm(p - c, axis=-1) - r
            mid = np.where(ds < d, i + 1, mid); d = np.minimum(d, ds)
        return d, mid
    t = np.zeros((H, W), np.float32); hit = np.zeros((H, W), bool)
    for _ in range(90):
        p = ro + rd * t[..., None]; d, _ = sdf(p)
        hit |= d < 1e-3; t = np.where(hit, t, t + d); t = np.minimum(t, 30)
    p = ro + rd * t[..., None]; _, mid = sdf(p)
    e = 1e-3
    n = np.stack([sdf(p + [e, 0, 0])[0] - sdf(p - [e, 0, 0])[0], sdf(p + [0, e, 0])[0] - sdf(p - [0, e, 0])[0],
                  sdf(p + [0, 0, e])[0] - sdf(p - [0, 0, e])[0]], -1)
    n /= np.linalg.norm(n, axis=-1, keepdims=True) + 1e-9
    L = np.array([-0.55, 0.75, -0.35]); L /= np.linalg.norm(L)
    # soft shadow
    sh = np.ones((H, W), np.float32); st = np.full((H, W), 0.02, np.float32)
    for _ in range(48):
        q = p + n * 2e-3 + L * st[..., None]; d, _ = sdf(q)
        sh = np.minimum(sh, 10 * d / st); st += np.clip(d, 0.02, 0.4)
    sh = np.clip(sh, 0, 1)
    ao = np.ones((H, W), np.float32)
    for k in range(1, 6):
        h = 0.08 * k; d, _ = sdf(p + n * h); ao -= (h - d) * (0.5 ** k) * 2.2
    ao = np.clip(ao, 0, 1)
    alb = np.zeros((H, W, 3), np.float32)
    chk = ((np.floor(p[..., 0] * 1.2) + np.floor(p[..., 2] * 1.2)) % 2)
    alb[:] = (0.55 + 0.12 * chk)[..., None] * np.array([0.92, 0.85, 0.72])
    for i, (_, _, c) in enumerate(S):
        alb = np.where((mid == i + 1)[..., None], c, alb)
    dif = np.clip((n * L).sum(-1), 0, 1) * sh
    hv = L - rd; hv /= np.linalg.norm(hv, axis=-1, keepdims=True)
    spec = np.clip((n * hv).sum(-1), 0, 1) ** 60 * sh * (mid > 0)
    sky = np.clip(0.5 + 0.5 * n[..., 1], 0, 1)
    fres = (1 - np.clip(-(n * rd).sum(-1), 0, 1)) ** 4
    col = alb * (dif[..., None] * np.array([1.3, 1.15, 0.95]) + (sky * ao)[..., None] * np.array([0.18, 0.22, 0.32]))
    col += spec[..., None] * 1.2 + (fres * ao * (mid > 0))[..., None] * np.array([0.15, 0.18, 0.25])
    fog = np.exp(-np.clip(t - 4, 0, None) * 0.12)[..., None]
    bg = np.array([0.08, 0.08, 0.1]) + (0.12 * np.clip(v + 0.5, 0, 1))[..., None] * np.array([0.4, 0.5, 0.7])
    col = col * fog + bg * (1 - fog)
    col = np.where(hit[..., None], col, bg)
    col = col / (1 + col * 0.35)  # gentle tone map
    save(col, "spheres.jpg")


# ---------------------------------------------------------------- jellyfish
def jelly(W=1000, H=800):
    from PIL import ImageDraw, ImageFilter
    S = 2
    base = np.zeros((H, W, 3)); yy = np.linspace(0, 1, H)[:, None]
    base += np.array([0.006, 0.011, 0.02]) + (1 - yy)[..., None] * np.array([0.003, 0.008, 0.014])
    def one(cx, cy, r, col, blur, seed):
        rr = np.random.default_rng(seed)
        L = Image.new('L', (W * S, H * S), 0); d = ImageDraw.Draw(L)
        # tentacles: sinuous trails under the bell
        for k in range(14):
            x0 = cx + (k / 13 - 0.5) * r * 1.5
            ph = rr.random() * 6; ln = r * (1.6 + rr.random() * 1.8)
            pts = []
            for i in range(60):
                t = i / 59
                pts.append(((x0 + np.sin(ph + t * 5) * r * 0.18 * t + t * r * 0.1) * S, (cy + r * 0.15 + t * ln) * S))
            for i in range(59):
                v = int(200 * (1 - i / 59) ** 1.3)
                d.line([pts[i], pts[i + 1]], fill=v, width=max(1, int(S * r * 0.022 * (1 - i / 80))))
        # oral arms: thicker frilly ribbons
        for k in range(4):
            x0 = cx + (k / 3 - 0.5) * r * 0.5; ph = rr.random() * 6
            for i in range(40):
                t = i / 39; x = x0 + np.sin(ph + t * 7) * r * 0.08
                y = cy + r * 0.2 + t * r * 1.3; w = r * 0.07 * (1 - t * 0.7)
                d.ellipse([(x - w) * S, (y - w) * S, (x + w) * S, (y + w) * S], fill=int(150 * (1 - t) + 40))
        a = np.asarray(L.resize((W, H), Image.LANCZOS), dtype=np.float32) / 255
        # bell: dome with bright rim and radial ribs
        y, x = np.mgrid[0:H, 0:W]
        nx = (x - cx) / r; ny = (y - cy) / (r * 0.78)
        rad = np.sqrt(nx ** 2 + ny ** 2); top = np.clip((0.22 - ny) / 0.12, 0, 1)
        dome = np.clip(1 - rad, 0, 1) * top
        rim = np.exp(-((rad - 0.95) / 0.07) ** 2) * top
        ang = np.arctan2(ny, nx)
        ribs = 0.5 + 0.5 * np.cos(ang * 16)
        bell = (0.35 * dome ** 0.5 * (0.6 + 0.4 * ribs) + 0.9 * rim + 0.5 * np.exp(-(rad / 0.35) ** 2) * top)
        bell *= np.clip(1.3 - ny * 0.0, 0, 1)
        m = np.clip(bell + a * 0.85, 0, 1.4)
        if blur:
            m = np.asarray(Image.fromarray((np.clip(m, 0, 1) * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(blur)), dtype=np.float32) / 255
        return m[..., None] * np.array(col)
    img = base
    img = img + one(220, 210, 95, [0.55, 0.45, 0.9], 2.2, 1) * 0.75
    img = img + one(800, 300, 85, [0.3, 0.75, 0.85], 1.5, 2) * 0.8
    img = img + one(520, 330, 150, [0.35, 0.95, 0.88], 0, 3)
    img = img + one(450, 120, 70, [0.4, 0.7, 0.95], 3, 4) * 0.55
    save(img / (1 + img * 0.3), "jelly.jpg", g=1.6)

# ---------------------------------------------------------------- grass
def grass(W=1000, H=760):
    from PIL import ImageDraw
    S = 2
    rr = np.random.default_rng(11)
    xs = np.arange(W)
    hill = H * (-0.12 + 0.03 * np.sin(xs / W * 3.1 + 0.6))  # field fills the frame
    yy, xx = np.mgrid[0:H * S, 0:W * S]
    hl = np.interp(xx[0] / S, xs, hill) * S
    t = yy / (hill.max() * S)
    sky = np.stack([0.80 - 0.10 * t, 0.86 - 0.08 * t, 0.90 - 0.18 * t], -1)
    ground = np.array([0.03, 0.07, 0.02])
    k = np.clip((yy - hl[None, :] + 6 * S) / (12 * S), 0, 1)[..., None]
    bg = sky * (1 - k) + ground * k
    im = Image.fromarray((np.clip(bg, 0, 1) * 255).astype(np.uint8)); d = ImageDraw.Draw(im)
    lean = fbm(W, H, 2.5, 3, 21)
    sun = fbm(W, H, 2.0, 3, 31)
    for layer in range(4):
        n = [3000, 5000, 7000, 9000][layer]
        for _ in range(n):
            x = rr.random() * W
            top = hill[int(x) % W]
            y = top + 4 + (layer / 4 * 0.25 + rr.random()) * (H + 60 - top)
            depth = (y - top) / (H - top)
            ln = (14 + 70 * depth) * (0.7 + rr.random() * 0.6)
            yi = int(min(max(y, 0), H - 1)); xi = int(x) % W
            lx = (lean[yi, xi] - 0.5) * 1.8 + 0.45
            light = (0.18 + 0.5 * layer / 3 + 0.25 * rr.random()) * (0.45 + 1.1 * sun[yi, xi])
            pts = [((x + lx * ln * (i / 7) ** 2) * S, (y - ln * i / 7) * S) for i in range(8)]
            for i in range(7):
                t = i / 7
                g = light * (0.35 + 0.9 * t)
                col = (int(255 * min(1, g * 0.62)), int(255 * min(1, g * 0.86)), int(255 * min(1, g * 0.26)))
                d.line([pts[i], pts[i + 1]], fill=col, width=max(1, int(S * (1.2 + 2.2 * depth) * (1 - t * 0.75))))
    a = np.asarray(im.resize((W, H), Image.LANCZOS), dtype=np.float32) / 255
    save(np.clip(a, 0, 1) ** 2.2, "grass.jpg", g=2.2)

if len(sys.argv) > 2:
    for n in sys.argv[2:]: globals()[n]()
else:
    moon(); jelly(); grass()  # the photo samples are public-domain/CC0 pictures, see README

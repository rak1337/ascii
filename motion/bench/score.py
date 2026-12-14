"""Quality benchmark for the motion engine.

Renders a photo to ASCII with the real engine (examples/render_cells.rs), draws
the cells with a monospace font, and scores the drawing against the photo the
way an eye at normal distance sees it: both are blurred by a Gaussian about
half a character wide, then compared with SSIM on luminance and with the
correlation of their gradients (edge fidelity).

  python3 motion/bench/score.py BIN IMAGE... [--cols 160] [--p 31=0.6 ...] [--out DIR]
"""
import argparse, os, subprocess, struct, sys, tempfile
import numpy as np
from PIL import Image, ImageDraw, ImageFont

FONT = '/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf'
FULL = ''.join(chr(c) for c in range(32, 127))
LINE = 1.16


def glyph_bitmaps(chars, F):
    font = ImageFont.truetype(FONT, F)
    adv = font.getlength('M') / F
    gh, gw = round(F * LINE), max(4, round(F * adv))
    out = np.zeros((len(chars), gh, gw), np.uint8)
    for i, ch in enumerate(chars):
        im = Image.new('L', (gw, gh), 0)
        ImageDraw.Draw(im).text((gw / 2, gh / 2 + F * 0.04), ch, fill=255, font=font, anchor='mm')
        out[i] = np.asarray(im)
    return out, adv


def gauss(a, s):
    if s <= 0:
        return a
    r = int(3 * s + 1)
    x = np.arange(-r, r + 1)
    k = np.exp(-x * x / (2 * s * s)); k /= k.sum()
    a = np.apply_along_axis(lambda v: np.convolve(np.pad(v, r, mode='edge'), k, 'valid'), 0, a)
    return np.apply_along_axis(lambda v: np.convolve(np.pad(v, r, mode='edge'), k, 'valid'), 1, a)


def ssim(a, b, s=4.0):
    C1, C2 = 0.01 ** 2, 0.03 ** 2
    ma, mb = gauss(a, s), gauss(b, s)
    va = gauss(a * a, s) - ma * ma
    vb = gauss(b * b, s) - mb * mb
    cv = gauss(a * b, s) - ma * mb
    return float((((2 * ma * mb + C1) * (2 * cv + C2)) / ((ma * ma + mb * mb + C1) * (va + vb + C2))).mean())


def gradcorr(a, b):
    ga = np.hypot(*np.gradient(a)); gb = np.hypot(*np.gradient(b))
    ga -= ga.mean(); gb -= gb.mean()
    return float((ga * gb).sum() / (np.sqrt((ga * ga).sum() * (gb * gb).sum()) + 1e-9))


def lum(rgb):
    return rgb[..., 0] * 0.2126 + rgb[..., 1] * 0.7152 + rgb[..., 2] * 0.0722


def run(binpath, img_path, cols, params, outdir=None, tag='', chars=FULL):
    src = Image.open(img_path).convert('RGBA')
    gl, adv = glyph_bitmaps(chars, 40)
    ch = 16
    cw = max(2, round(ch / LINE * adv))
    rows = max(1, round(cols * cw / (src.width / src.height * ch)))
    with tempfile.TemporaryDirectory() as td:
        gp, ip = os.path.join(td, 'g'), os.path.join(td, 'i')
        open(gp, 'wb').write(struct.pack('<3I', len(chars), gl.shape[2], gl.shape[1]) + gl.tobytes())
        open(ip, 'wb').write(struct.pack('<2I', src.width, src.height) + np.asarray(src).tobytes())
        raw = subprocess.run([binpath, gp, ip, str(cols), str(rows), str(ch / cw)] + [f'{k}={v}' for k, v in params],
                             capture_output=True, check=True).stdout
    cells = np.frombuffer(raw, np.uint32).reshape(rows, cols, 2)
    small, _ = glyph_bitmaps(chars, round(ch / LINE))
    small = small[:, :ch, :cw] if small.shape[1] >= ch and small.shape[2] >= cw else np.pad(small, ((0, 0), (0, max(0, ch - small.shape[1])), (0, max(0, cw - small.shape[2]))))[:, :ch, :cw]
    a = small[cells[..., 0] & 0xFF].astype(np.float32) / 255.0  # rows, cols, ch, cw
    fg = np.stack([((cells[..., 0] >> (8 + 8 * k)) & 0xFF) for k in range(3)], -1).astype(np.float32) / 255.0
    bg = np.stack([((cells[..., 1] >> (8 * k)) & 0xFF) for k in range(3)], -1).astype(np.float32) / 255.0
    pic = a[..., None] * fg[:, :, None, None, :] + (1 - a[..., None]) * bg[:, :, None, None, :]
    pic = pic.transpose(0, 2, 1, 3, 4).reshape(rows * ch, cols * cw, 3)
    tgt = np.asarray(src.convert('RGB').resize((cols * cw, rows * ch), Image.LANCZOS), np.float32) / 255.0
    s = cw * 0.5
    A, B = gauss(lum(pic), s), gauss(lum(tgt), s)
    # the drawing can't reach the photo's absolute brightness (glyphs only
    # cover part of a cell), so fit it to the photo with one global gain and
    # offset first: what is scored is structure and local contrast
    k, c = np.polyfit(A.ravel(), B.ravel(), 1)
    res = {'ssim': ssim(A * k + c, B), 'edges': gradcorr(A, B),
           'glyphs': int(len(np.unique(cells[..., 0] & 0xFF))), 'cols': cols, 'rows': rows}
    if outdir:
        os.makedirs(outdir, exist_ok=True)
        name = os.path.splitext(os.path.basename(img_path))[0]
        Image.fromarray((np.clip(pic, 0, 1) * 255).astype(np.uint8)).save(os.path.join(outdir, f'{name}{tag}.png'))
    return res


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('bin'); ap.add_argument('images', nargs='+')
    ap.add_argument('--cols', type=int, default=160)
    ap.add_argument('--p', nargs='*', default=[])
    ap.add_argument('--out'); ap.add_argument('--tag', default='')
    ap.add_argument('--chars', default=FULL)
    a = ap.parse_args()
    params = [kv.split('=') for kv in a.p]
    tot = {'ssim': 0, 'edges': 0}
    for im in a.images:
        r = run(a.bin, im, a.cols, params, a.out, a.tag, a.chars)
        tot['ssim'] += r['ssim']; tot['edges'] += r['edges']
        print(f"{os.path.basename(im):24s} ssim {r['ssim']:.4f}  edges {r['edges']:.4f}  glyphs {r['glyphs']}")
    n = len(a.images)
    print(f"{'mean':24s} ssim {tot['ssim']/n:.4f}  edges {tot['edges']/n:.4f}")

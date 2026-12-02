#!/usr/bin/env python3
"""
Georeference the historic Puchaczów maps onto Web Mercator.

Reads   tools/control_points.json   (scan pixel  <->  lat/lon pairs)
Writes  maps/<id>.webp              (warped map, transparent outside the sheet)
        data/overlays.js            (bounds + control points, loaded by index.html)

Method: a thin-plate spline (TPS) is fitted through the control points, in
Web-Mercator metres.  Points flagged "key" (the annotated cemetery / junction /
church) are interpolated exactly; the other points get a little smoothing so a
slightly mis-picked point cannot fold the image.  With few points a TPS behaves
like an affine transform far from the points, so the sheet edges stay sane.

Only needs Pillow (no numpy):   python3 tools/georef.py
"""
import json, math, os, sys
from PIL import Image, ImageDraw

Image.MAX_IMAGE_PIXELS = None
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

MAPS = {
    "plan1868": {
        "title": "Plan katastralny Puchaczowa z 1868 r.",
        "src": "puch2.jpg",
        "cut_bottom": 3405,      # black archive banner below this row
        "max_px": 4096,          # keep textures <= 4096 px for weak GPUs
        "smooth": 0.0,           # TPS regularisation for non-key points
    },
    "estate1847": {
        "title": "Mapa ogólna dóbr Puchaczów z 1847 r.",
        "src": "map.jpg",
        "cut_bottom": 2510,
        "max_px": 4096,
        "smooth": 0.02,
    },
}

R = 6378137.0
def merc(lat, lon):
    return (math.radians(lon) * R, math.log(math.tan(math.pi / 4 + math.radians(lat) / 2)) * R)
def unmerc(x, y):
    return (math.degrees(2 * math.atan(math.exp(y / R)) - math.pi / 2), math.degrees(x / R))

# ---------------------------------------------------------------- linear algebra
def solve(M, b):
    n = len(M)
    A = [row[:] + [b[i]] for i, row in enumerate(M)]
    for i in range(n):
        p = max(range(i, n), key=lambda r: abs(A[r][i]))
        A[i], A[p] = A[p], A[i]
        piv = A[i][i]
        for r in range(i + 1, n):
            f = A[r][i] / piv
            if f:
                for c in range(i, n + 1):
                    A[r][c] -= f * A[i][c]
    x = [0.0] * n
    for i in range(n - 1, -1, -1):
        x[i] = (A[i][n] - sum(A[i][c] * x[c] for c in range(i + 1, n))) / A[i][i]
    return x

class TPS:
    """2-D thin-plate spline src -> dst with per-point smoothing."""
    def __init__(self, src, dst, lam):
        self.cx = sum(p[0] for p in src) / len(src)
        self.cy = sum(p[1] for p in src) / len(src)
        self.s = max(max(abs(p[0] - self.cx), abs(p[1] - self.cy)) for p in src) or 1.0
        self.pts = [self._n(p) for p in src]
        n = len(src)
        K = [[self._U(self.pts[i], self.pts[j]) + (lam[i] if i == j else 0.0) for j in range(n)]
             for i in range(n)]
        M = [[0.0] * (n + 3) for _ in range(n + 3)]
        for i in range(n):
            for j in range(n):
                M[i][j] = K[i][j]
            x, y = self.pts[i]
            M[i][n:] = [1.0, x, y]
            M[n][i], M[n + 1][i], M[n + 2][i] = 1.0, x, y
        self.wx = solve(M, [p[0] for p in dst] + [0, 0, 0])
        self.wy = solve(M, [p[1] for p in dst] + [0, 0, 0])

    def _n(self, p):
        return ((p[0] - self.cx) / self.s, (p[1] - self.cy) / self.s)

    @staticmethod
    def _U(a, b):
        r2 = (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2
        return 0.0 if r2 == 0 else r2 * math.log(r2) * 0.5

    def __call__(self, p):
        q = self._n(p)
        n = len(self.pts)
        ux = self.wx[n] + self.wx[n + 1] * q[0] + self.wx[n + 2] * q[1]
        uy = self.wy[n] + self.wy[n + 1] * q[0] + self.wy[n + 2] * q[1]
        for i, c in enumerate(self.pts):
            u = self._U(q, c)
            ux += self.wx[i] * u
            uy += self.wy[i] * u
        return ux, uy

# ---------------------------------------------------------------- sheet mask
def sheet_mask(img, cut_bottom):
    """Alpha mask: 255 on the paper, 0 on the white scan background / banner."""
    w, h = img.size
    f = 4
    small = img.convert("RGB").resize((w // f, h // f), Image.BILINEAR)
    sw, sh = small.size
    sentinel = (255, 0, 255)
    seeds = [(x, 0) for x in range(0, sw, 25)] + [(0, y) for y in range(0, sh, 25)] + \
            [(sw - 1, y) for y in range(0, sh, 25)]
    for s in seeds:
        r, g, b = small.getpixel(s)
        if r > 225 and g > 225 and b > 225:
            ImageDraw.floodfill(small, s, sentinel, thresh=38)
    mask = Image.new("L", (sw, sh), 255)
    mp, sp = mask.load(), small.load()
    for y in range(sh):
        for x in range(sw):
            if sp[x, y] == sentinel:
                mp[x, y] = 0
    ImageDraw.Draw(mask).rectangle([0, cut_bottom // f, sw, sh], fill=0)
    return mask.resize((w, h), Image.BILINEAR)

# ---------------------------------------------------------------- main
def build(map_id, cfg, cps):
    pts = [c for c in cps if c["map"] == map_id]
    src_px = [tuple(c["px"]) for c in pts]
    dst_m = [merc(c["lat"], c["lon"]) for c in pts]
    lam = [0.0 if c["key"] else cfg["smooth"] for c in pts]
    fwd = TPS(src_px, dst_m, lam)       # scan px  -> mercator m
    inv = TPS(dst_m, src_px, lam)       # mercator -> scan px (used for warping)

    img = Image.open(os.path.join(ROOT, cfg["src"])).convert("RGB")
    W, H = img.size
    H_use = cfg["cut_bottom"]
    rgba = img.copy()
    rgba.putalpha(sheet_mask(img, H_use))

    # extent of the sheet in mercator
    border = [(x, 0) for x in range(0, W + 1, 50)] + [(x, H_use) for x in range(0, W + 1, 50)] + \
             [(0, y) for y in range(0, H_use + 1, 50)] + [(W, y) for y in range(0, H_use + 1, 50)]
    bm = [fwd(p) for p in border]
    x0, x1 = min(p[0] for p in bm), max(p[0] for p in bm)
    y0, y1 = min(p[1] for p in bm), max(p[1] for p in bm)
    # native resolution: mercator metres per scan pixel near the centre
    c = fwd((W / 2, H_use / 2)); d = fwd((W / 2 + 100, H_use / 2))
    native = math.hypot(d[0] - c[0], d[1] - c[1]) / 100
    res = max(native, (x1 - x0) / cfg["max_px"], (y1 - y0) / cfg["max_px"])
    ow, oh = int(math.ceil((x1 - x0) / res)), int(math.ceil((y1 - y0) / res))
    x1, y0 = x0 + ow * res, y1 - oh * res

    # piecewise mesh: inverse TPS sampled every `cell` output pixels
    cell = 24
    gx = list(range(0, ow, cell)) + [ow]
    gy = list(range(0, oh, cell)) + [oh]
    grid = {}
    for j in gy:
        for i in gx:
            grid[i, j] = inv((x0 + i * res, y1 - j * res))
    mesh = []
    for a in range(len(gy) - 1):
        for b in range(len(gx) - 1):
            i0, i1, j0, j1 = gx[b], gx[b + 1], gy[a], gy[a + 1]
            q = grid[i0, j0] + grid[i0, j1] + grid[i1, j1] + grid[i1, j0]
            if all(-200 < v < max(W, H) + 200 for v in q):
                mesh.append(((i0, j0, i1, j1), q))
    out = rgba.transform((ow, oh), Image.MESH, mesh, resample=Image.BICUBIC,
                         fillcolor=(0, 0, 0, 0))
    os.makedirs(os.path.join(ROOT, "maps"), exist_ok=True)
    out_path = os.path.join("maps", map_id + ".webp")
    out.save(os.path.join(ROOT, out_path), "WEBP", quality=82, method=6)

    # residuals of the forward fit (non-zero only for smoothed points)
    lat_c = math.radians(sum(c["lat"] for c in pts) / len(pts))
    resid = {}
    for c, p in zip(pts, src_px):
        m = fwd(p); t = merc(c["lat"], c["lon"])
        resid[c["id"]] = round(math.hypot(m[0] - t[0], m[1] - t[1]) * math.cos(lat_c), 1)

    north, west = unmerc(x0, y1)
    south, east = unmerc(x1, y0)
    print(f"{map_id}: {ow}x{oh}px, {res * math.cos(lat_c):.2f} m/px, residuals (m): {resid}")
    return {
        "id": map_id, "title": cfg["title"], "image": out_path.replace(os.sep, "/"),
        "bounds": [[round(south, 7), round(west, 7)], [round(north, 7), round(east, 7)]],
        "size": [ow, oh],
        "points": [{"id": c["id"], "label": c["label"], "lat": c["lat"], "lon": c["lon"],
                    "key": c["key"]} for c in pts],
    }

def main():
    cps = json.load(open(os.path.join(ROOT, "tools", "control_points.json"), encoding="utf-8"))
    only = sys.argv[1:] or list(MAPS)
    path = os.path.join(ROOT, "data", "overlays.js")
    data = {}
    if os.path.exists(path):  # keep entries of maps we are not rebuilding
        txt = open(path, encoding="utf-8").read()
        data = json.loads(txt[txt.index("{"):txt.rindex("}") + 1])
    for mid in only:
        data[mid] = build(mid, MAPS[mid], cps)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        f.write("// generated by tools/georef.py - do not edit by hand\n")
        f.write("window.OVERLAYS = " + json.dumps(data, indent=1, ensure_ascii=False) + ";\n")

if __name__ == "__main__":
    main()

"""Turn the Lattice City model (city.json, city.jpg) into the 50 m layers the simulator reads.

    python3 tools/make_city.py /path/to/city-src data

Horizontal scale of the model is 1 unit = 10 m. The drawn seams are about twice their planned width, so
rivers and the rim are rebuilt here at the widths written in the plan. Format of the output: docs/FORMAT.md
"""

import sys, json, base64
import numpy as np
from PIL import Image
from scipy import ndimage as ni
from skimage.morphology import skeletonize, disk
from skimage.measure import regionprops

SRC, DST = sys.argv[1], sys.argv[2]
CELL, W, H = 50, 2680, 2360
WATER, BARE, FOREST, GRASS, GRAZED, GREEN, SALTBUSH, CROP, HOMES, SHIELD, THINNED, HEATH, GARDEN, ROAD = range(14)
RIM, SHIELDW, RIVER, SEAM, RING, BELT, BAND = 1, 2, 3, 4, 5, 6, 7  # which part of the plan a cell belongs to

rgb = np.asarray(Image.open(f"{SRC}/city.jpg").convert("RGB")).astype(np.float32)
h, w = rgb.shape[:2]
px = W * CELL / w
R, G, B = rgb[..., 0], rgb[..., 1], rgb[..., 2]
hi, lo = rgb.max(2), rgb.min(2)
edt = ni.distance_transform_edt
near = lambda *c: np.sqrt(((rgb - np.array(c, np.float32)) ** 2).sum(2))

blue = (B > R + 25) & (B >= G - 12) & ~((B - G > 25) & (R > 25))
core = edt(blue) > 16
sea = ni.binary_propagation(core, mask=ni.binary_dilation(core, iterations=17) & blue)
sea = ni.binary_closing(sea, iterations=2)
land = ~sea

dark = (hi < 95) & (hi - lo < 38) & ~blue & (R >= G - 6)
lab, n = ni.label(ni.binary_dilation(dark, iterations=4))
size = np.bincount(lab.ravel())
size[0] = 0
ring = lab == np.argmax(size)
for p in regionprops(
    np.where(size[lab] > 1500, lab, 0)
):  # the ocean side of the Mornington Peninsula has its own piece of ring
    if p.centroid[0] > 3100 and p.centroid[1] > 2000:
        ring |= lab == p.label
bar = ni.binary_dilation(ring, iterations=8) | ni.binary_dilation(sea, iterations=14)
seed = np.zeros_like(bar)
seed[0] = seed[:, 0] = True
seed[3245:3265, 2160:2180] = True
out = ni.binary_propagation(seed & ~bar, mask=~bar)
line = skeletonize(ring & dark | ni.binary_erosion(ring, iterations=3))
# side of the ring: nearest clearly-outside or clearly-inside pixel wins
inside = land & ~out & ~bar
lab, n = ni.label(inside)
inside = lab == np.argmax(np.bincount(lab.ravel())[1:]) + 1
city = land & (edt(~inside) < edt(~out)) & (edt(~inside) * px < 1500)
city = ni.binary_opening(city, iterations=2)
line = (
    city & ni.binary_dilation(land & ~city, iterations=1) & ni.binary_dilation(ring, iterations=14)
)  # a clean line: field patches drawn against the road left spurs
d_ring = edt(~line) * px

# --- wild land: the map shades from dark forest green to dry-grass tan
c0, c1 = np.array([48, 78, 32.0]), np.array([190, 165, 103.0])
v = c1 - c0
t = ((rgb - c0) @ v) / (v @ v)
off = np.sqrt(((rgb - c0 - t[..., None] * v) ** 2).sum(2))
fuel = np.where(t < 0.45, FOREST, GRASS).astype(np.uint8)
fuel[sea] = WATER

# --- farm belt patches, by the nearest colour in the plan's key
o = land & ~city & (d_ring > 200)
belt = o & (off > 17) & (d_ring < 7000) & ~ni.binary_dilation(sea, iterations=12)
belt = ni.binary_opening(ni.binary_closing(belt, iterations=6), iterations=6)
belt = ni.binary_closing(belt, iterations=22) & land & ~city
lab, n = ni.label(belt)
sz = np.bincount(lab.ravel())
sz[0] = 0
belt = np.isin(lab, np.where(sz > 9000)[0]) | (land & ~city & (d_ring < 300))
key = [
    ((38, 52, 95), SALTBUSH),
    ((62, 125, 115), GREEN),
    ((165, 160, 115), SALTBUSH),
    ((140, 115, 60), GRAZED),
    ((130, 170, 55), CROP),
    ((90, 150, 40), CROP),
    ((175, 168, 90), GRASS),
    ((150, 165, 80), GRAZED),
]
which = np.argmin(np.stack([near(*c) for c, _ in key]), 0)
patch = np.array([f for _, f in key], np.uint8)[which]
patch = ni.median_filter(patch, 5)
wild = fuel.copy()
iy, ix = edt((belt | city | sea), return_distances=False, return_indices=True)
wild[belt] = wild[iy, ix][belt]  # what would be there with no farm belt
fuel[belt] = patch[belt]
ranges = (
    land
    & ~city
    & ~belt
    & (d_ring < 2400)
    & (np.arange(w)[None] > 3000)
    & (np.arange(h)[:, None] < 1870)
    & (np.arange(h)[:, None] > 330)
)
fuel[ranges] = THINNED

# --- inside the ring
fuel[city] = HOMES
gardenish = ni.uniform_filter(((G - R) > 12).astype(np.float32) * (R > 118), 25) > 0.35
fuel[city & gardenish] = GARDEN
part = np.zeros((h, w), np.uint8)
part[belt] = BELT
part[ranges] = BAND
net = city & (R < 118) & (G > 105) & (G - R > 25) & (G - B > 45)
village = (
    city
    & (ni.uniform_filter(net.astype(np.float32), 61) > 0.55)
    & (ni.uniform_filter(blue.astype(np.float32), 31) < 0.02)
)
village = ni.binary_opening(ni.binary_closing(village, iterations=12), iterations=12)
net &= ~village
fuel[village] = GARDEN
wide = ni.binary_opening(net, disk(2))
lab, n = ni.label(wide)
commons = np.zeros_like(wide)
seam = np.zeros_like(wide)
for p in regionprops(lab):
    s = p.slice
    (commons if p.area < 90 and p.solidity > 0.8 else seam)[s] |= p.image
rivers = blue & ~sea & city
rivers = ni.binary_opening(rivers, iterations=1)
lab, n = ni.label(rivers)
sz = np.bincount(lab.ravel())
sz[0] = 0
rivers = np.isin(lab, np.where(sz > 250)[0])
sk = skeletonize(rivers)
wdt = edt(rivers)
lab, n = ni.label(sk, np.ones((3, 3)))
big = np.zeros_like(sk)
for k, s in enumerate(ni.find_objects(lab), 1):
    m = lab[s] == k
    if np.median(wdt[s][m]) >= 7:
        big[s] |= m
small = sk & ~big
d_riv = np.minimum(edt(~big) * px, edt(~small) * px * 2)  # the narrow retrofit seams are half as wide
drawn = ni.binary_dilation(rivers, iterations=11) & net
seam &= ~drawn & ~ni.binary_dilation(rivers, iterations=5)
fuel[net & (ni.uniform_filter((fuel == GARDEN).astype(np.float32), 21) > 0.3)] = GARDEN
fuel[commons] = GREEN
fuel[seam] = GREEN
part[seam] = SEAM
# land the drawing gives to over-wide rivers goes back to whatever is beside it, so seams still reach the bank
wideriv = drawn | ni.binary_dilation(rivers, iterations=5)
iy, ix = edt(wideriv, return_distances=False, return_indices=True)
fuel[wideriv] = fuel[iy, ix][wideriv]
part[wideriv] = part[iy, ix][wideriv]
riv = city & (d_riv < 300)
fuel[riv] = GREEN
part[riv] = RIVER
seam = part == SEAM
fuel[riv & (d_riv < 120)] = WATER
fuel[riv & (d_riv >= 275)] = ROAD

# Grassland Heart and the two round grass parks
gold = city & (R > 150) & (R > G) & (G > 130) & (B < 118) & (R - B > 65)
gold = ni.binary_fill_holes(ni.binary_opening(ni.binary_closing(gold, iterations=14), iterations=8)) & city
strip = gold & (G - R > 5)
fuel[gold] = GRASS
fuel[strip] = GRAZED
part[gold] = 0
# bush reserves: dark discs, each drawn with a green ring and a pale ring
bush = city & (near(50, 80, 32) < 22) & ~rivers
bush = ni.binary_opening(ni.binary_closing(bush, iterations=3), disk(9))
lab, n = ni.label(bush)
for p in regionprops(lab):
    bush[p.slice] |= p.image_convex
fuel[bush] = FOREST
db = edt(~bush) * px
green_ring = city & (db < 330) & (db > 0) & (R < 125) & (G > 135) & ~rivers
green_ring = ni.binary_closing(green_ring, iterations=3) & ~bush
fuel[green_ring] = GREEN
part[green_ring] = RING
pale = city & (db < 800) & (lo > 165) & (R > 222)
pale = ni.binary_closing(pale, iterations=2) & ~bush
fuel[pale] = SHIELD
part[pale] = SHIELDW

shore_wall = city & (edt(land) * px < 1300) & (lo > 160) & (R > 218) & (R - B > 14)
shore_wall = ni.binary_opening(ni.binary_closing(shore_wall, iterations=2), iterations=2)
fuel[shore_wall] = SHIELD
part[shore_wall] = SHIELDW  # the ocean coast has a Shield Rim of its own

# rim at its planned widths, measured inward from the Great Ring
coast = ~ni.binary_dilation(belt | ranges, iterations=30)
rim = city & (d_ring < 270)
shield = city & (d_ring >= 270) & (d_ring < 570)
fuel[rim] = GREEN
part[rim] = RIM
fuel[rim & ((d_ring < 35) | (d_ring > 235))] = ROAD
fuel[shield] = SHIELD
part[shield] = SHIELDW
apron = land & ~city & (d_ring < 130)
fuel[apron] = GREEN
part[apron] = RIM
heath = land & ~city & (d_ring < 900) & coast
fuel[heath & (fuel != GREEN)] = HEATH
shore = city & (edt(land) * px < 420) & (part == 0) & np.isin(fuel, (HOMES, GARDEN)) & (G - R > 8)
fuel[shore] = GREEN
strips = land & ~city & ~belt & ~ranges & (edt(land) * px < 900) & (d_ring < 2500) & coast
fuel[strips & (part == 0)] = HEATH

outside = land & ~city
iy, ix = edt(~outside, return_distances=False, return_indices=True)
alt = np.where(part == RIM, wild[iy, ix], np.where(part == BAND, FOREST, np.where(part == BELT, wild, HOMES)))
# --- sample to 50 m cells; Green Streets are added as one-cell lines so they stay unbroken
yy = np.minimum(((np.arange(H) + 0.5) * CELL / px).astype(int), h - 1)
xx = np.minimum(((np.arange(W) + 0.5) * CELL / px).astype(int), w - 1)
F = fuel[np.ix_(yy, xx)].copy()
P = part[np.ix_(yy, xx)].copy()
C = city[np.ix_(yy, xx)]
A = alt[np.ix_(yy, xx)].astype(np.uint8)
thin = city & (R < ni.maximum_filter(R, 9) - 26) & (G - R > 8) & ~wide & ~wideriv
keepoff = ni.binary_dilation(commons, iterations=3) | ni.binary_dilation(wideriv | (part > 0), iterations=2) | gold
st = skeletonize(ni.binary_closing(thin, iterations=1) & ~keepoff)
sy, sx = np.where(st)
sy = (sy * px / CELL).astype(int).clip(0, H - 1)
sx = (sx * px / CELL).astype(int).clip(0, W - 1)
ok = np.isin(F[sy, sx], (HOMES, GARDEN))
F[sy[ok], sx[ok]] = ROAD
j = json.load(open(f"{SRC}/city.json"))
to = lambda x, y: (int((y0 - y) * 10 / CELL), int((x + 6700) * 10 / CELL))
y0 = 5900
for cx, cy in j["pins"]["court"]:  # a Refuge Court is at least 10 ha of open lawn
    r, c = to(cx, cy)
    s = F[r - 3 : r + 3, c - 3 : c + 3]
    s[np.isin(s, (HOMES, GARDEN, ROAD, GREEN))] = GREEN

# slivers left between the Grassland Heart and its green edge are paddock, not homes
bits, _ = ni.label(np.isin(F, (HOMES, ROAD)) & C)
size = np.bincount(bits.ravel())
by_grass = np.unique(bits[ni.binary_dilation((F == GRASS) & C, iterations=2)])
sliver = np.isin(bits, [k for k in by_grass if k and size[k] < 1500])
F[sliver] = GRAZED

# garden districts are clusters of 20 to 80 homes, about 200 m across, with 100 m of shared orchard, paddock or wetland
# between them; the three hill villages keep their trees instead
yy6, xx6 = np.mgrid[0:H, 0:W]
between = (F == GARDEN) & ((yy6 % 6 >= 4) | (xx6 % 6 >= 4))
use = np.random.default_rng(7).choice([CROP, GRAZED, GREEN], (H // 6 + 1, W // 6 + 1)).astype(np.uint8)
F[between] = np.where(village[np.ix_(yy, xx)], THINNED, use[yy6 // 6, xx6 // 6])[between]

# wall segments: each kind of barrier cut into pieces about 800 m long that work or fail together
gy, gx = np.mgrid[0:H, 0:W] // 16
raw = np.where((P > 0) & (P < BELT), P.astype(np.int64) * 1000000 + gy * 1000 + gx, 0)
u, S = np.unique(raw, return_inverse=True)
S = S.reshape(H, W).astype(np.uint16)
seg_part = (u // 1000000).astype(np.uint8)
shoreline = (F == GREEN) & (edt(F != WATER) < 12) & (P == 0)
blocked = (
    shoreline
    | (P == RIVER)
    | (P == SEAM)
    | (P == RING)
    | (P == SHIELDW)
    | (P == RIM)
    | (P >= BELT)
    | ~C
    | (F == WATER)
    | (F == FOREST)
)
seeds, nroom = ni.label(ni.binary_erosion(~blocked, np.ones((3, 3)), iterations=2))
sz = np.bincount(seeds.ravel())
sz[0] = 0
keep = np.where(sz > 60)[0]
remap = np.zeros(nroom + 1, np.uint16)
remap[keep] = np.arange(1, len(keep) + 1)
seeds = remap[seeds]
iy, ix = edt(seeds == 0, return_distances=False, return_indices=True)
rooms = np.where(~blocked & (edt(seeds == 0) < 8), seeds[iy, ix], 0).astype(np.uint16)
z = np.frombuffer(base64.b64decode(j["terr"]["z"]), np.int16).reshape(296, 336) / 20
# terrain heights are exaggerated; You Yangs, Mt Dandenong and Arthurs Seat give 1.83 m per model unit
elev = np.round(z[::-1] * 1.83).astype(np.int16)
b = np.frombuffer(base64.b64decode(j["boxes"]), np.int16).reshape(-1, 7).astype(np.float64)
bx, by, vol = b[:, 0] / 4, b[:, 1] / 4, b[:, 3] * b[:, 4] * b[:, 5]
nc = ((bx + 6700) / 80).astype(int).clip(0, 167)
nr = ((y0 - by) / 80).astype(int).clip(0, 147)
pop = np.zeros((148, 168))
np.add.at(pop, (nr, nc), vol)
pop *= 14e6 / pop.sum()
# The buildings model puts large blocks on slivers of land. No square may hold more than the plan's 8,000 people on a full
# set of home cells; the surplus goes to the squares around it. (The attacker found this: it burned one sliver over and over.)
live = np.isin(F, (HOMES, SHIELD, GARDEN))
homes_in = np.add.reduceat(
    np.add.reduceat(np.pad(live, ((0, 148 * 16 - H), (0, 168 * 16 - W))).astype(float), range(0, 148 * 16, 16), 0),
    range(0, 168 * 16, 16),
    1,
)
room_for = homes_in * 8000 / 200
for _ in range(400):
    over = np.maximum(pop - room_for, 0)
    pop -= over
    free = np.maximum(room_for - pop, 0)
    wide = ni.uniform_filter(free, 5) * 25
    share = np.divide(over, wide, out=np.zeros_like(over), where=wide > 0)
    pop += free * ni.uniform_filter(share, 5) * 25
    pop += np.where(wide <= 0, over, 0)
    pop[room_for <= 0] *= 0.0 if _ > 390 else 1
pop *= 14e6 / pop.sum()

# distance to the Great Ring: inside 0..99 in 100 m steps, outside 100..200 in 50 m steps; and which kind of rim is nearest
near_ring = d_ring[np.ix_(yy, xx)]
edge = np.where(C, np.minimum(99, near_ring / 100), 100 + np.minimum(100, near_ring / 50)).astype(np.uint8)
kind_px = np.zeros((h, w), np.uint8)
row = np.arange(h)[:, None] * np.ones(w)[None]
col = np.arange(w)[None] * np.ones(h)[:, None]
side = line & True
kind_px[side] = 5  # coast
bi = edt(~belt) * px < 700
ra = edt(~ranges) * px < 700
beyond = (land & ~city & ~belt).astype(np.float32)
wild_f = ni.uniform_filter((fuel == FOREST) * beyond, 401) / np.maximum(ni.uniform_filter(beyond, 401), 1e-3)
kind_px[side & bi & (col < 2048) & (wild_f < 0.5)] = 1  # grass country in the west
kind_px[side & bi & (wild_f >= 0.5) & (col < 3200)] = 2  # forest to the north
kind_px[side & bi & (kind_px == 5)] = 4  # south-east farmland
kind_px[side & ra] = 3  # foot of the ranges
iy, ix = edt(kind_px == 0, return_distances=False, return_indices=True)
kind = kind_px[iy, ix][np.ix_(yy, xx)]
edge.tofile(f"{DST}/edge.u8")
kind.tofile(f"{DST}/rimkind.u8")
# smooth distances for drawing: ring, rivers, streets, at the widths in the plan
soft = lambda v, k: ni.gaussian_filter(v.astype(np.float32), k)  # rounds off the pixel steps
np.savez_compressed(
    f"{DST}/draw.npz",
    ring=soft(np.where(C, near_ring, -near_ring), 3),
    river=soft(np.where(C, np.minimum(d_riv[np.ix_(yy, xx)], 700), 700), 1.6),
    street=(edt(~st) * px)[np.ix_(yy, xx)].astype(np.float32),
    solar=(which == 0)[np.ix_(yy, xx)],
    village=village[np.ix_(yy, xx)],
)
print("rim km", {k: round(float((kind_px[line] == k).sum() * px * 1.08 / 1000)) for k in range(1, 6)})
F.tofile(f"{DST}/fuel.u8")
A.tofile(f"{DST}/alt.u8")
P.tofile(f"{DST}/part.u8")
S.tofile(f"{DST}/wall.u16")
rooms.tofile(f"{DST}/room.u16")
seg_part.tofile(f"{DST}/segpart.u8")
elev.tofile(f"{DST}/elev.i16")
pop.astype(np.float32).tofile(f"{DST}/pop.f32")
C.astype(np.uint8).tofile(f"{DST}/city.u8")
np.array([to(*c)[0] // 16 * 168 + to(*c)[1] // 16 for c in j["pins"]["court"]], np.int32).tofile(f"{DST}/courts.i32")
km2 = CELL * CELL / 1e6
names = "water bare forest grass grazed green saltbush crop homes shield thinned heath garden road".split()
info = dict(
    cell=CELL,
    w=W,
    h=H,
    x0=-67000,
    y0=59000,
    elev=[336, 296],
    pop=[168, 148],
    pop_cell=800,
    segments=len(u) - 1,
    rooms=int(len(keep)),
    fuels=names,
    courts=j["pins"]["court"],
    hospitals=j["pins"]["hosp"],
    city_km2=round(float(C.sum() * km2), 1),
    area_km2={k: round(float((F == i).sum() * km2), 1) for i, k in enumerate(names)},
    inside_km2={k: round(float(((F == i) & C).sum() * km2), 1) for i, k in enumerate(names)},
    ring_km=round(float(line.sum() * px * 1.08 / 1000), 0),
)
json.dump(info, open(f"{DST}/city.json", "w"), indent=1)
print(json.dumps({k: v for k, v in info.items() if k not in ("courts", "hospitals", "fuels")}, indent=1))
pal = np.array(
    [
        (20, 60, 100),
        (150, 150, 150),
        (40, 70, 30),
        (215, 185, 100),
        (190, 175, 110),
        (70, 170, 60),
        (60, 70, 130),
        (150, 190, 70),
        (200, 110, 90),
        (250, 240, 220),
        (100, 120, 50),
        (160, 130, 160),
        (220, 160, 120),
        (60, 60, 60),
    ],
    np.uint8,
)
Image.fromarray(pal[F]).save(f"{DST}/preview.png")

"""The marked-up map in the brief.   python3 tools/make_brief_map.py  -> docs/weak_spots.svg and docs/city_map.jpg"""

import json, os
import numpy as np
from PIL import Image

os.chdir(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
W, H = 2680, 2360
fuel, part = (np.fromfile(f"data/{n}.u8", np.uint8).reshape(H, W) for n in ("fuel", "part"))
C = np.full((14, 3), 226, np.uint8)
for k, c in {
    0: (190, 206, 212),
    2: (178, 186, 160),
    10: (178, 186, 160),
    11: (178, 186, 160),
    3: (232, 222, 190),
    4: (226, 222, 200),
    6: (222, 220, 204),
    7: (222, 220, 196),
    5: (200, 214, 178),
    8: (240, 238, 233),
    12: (240, 238, 233),
    9: (120, 118, 112),
    13: (228, 226, 221),
    1: (232, 228, 214),
}.items():
    C[k] = c
img = C[np.minimum(fuel, 13)]
img[part == 3] = (168, 196, 176)
img[part == 2] = (120, 118, 112)
img[part == 1] = (140, 172, 120)
Image.fromarray(img).resize((W // 2, H // 2), Image.BOX).save("docs/city_map.jpg", quality=88)
F = json.load(open("results/final.json"))
rep = json.load(open("results/repair.json"))
say = lambda v: f"{round(v, -1):,.0f}" if v >= 1000 else f"{v:.0f}"
marks = [
    ("1", F["timber-worst"], "worst fire found, timber homes", 1),
    ("2", F["timber-random"], "worst of the random fires, timber homes", 1),
    (
        "3",
        max(F["timber_walls-again"], F["timber_walls-again_random"], key=lambda d: d["people"]),
        "worst left after adding the ten walls",
        1,
    ),
    (
        "4",
        max(F["rated-again"], F["rated-again_random"], key=lambda d: d["people"]),
        "worst found with fire-rated homes",
        0,
    ),
]
o = [
    '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 2680 2360" font-family="Overpass, Helvetica, Arial, sans-serif"><image href="city_map.jpg" width="2680" height="2360"/>'
]
for x, y, d in rep["strips"]:
    a = (0, 16) if d == "NS" else (16, 0)
    o.append(
        f'<path d="M{x - a[0] * 2} {y - a[1] * 2}L{x + a[0] * 2} {y + a[1] * 2}" stroke="#2f7d32" stroke-width="20"/>'
    )
for n, lat, lon in (
    ("Melbourne", -37.814, 144.963),
    ("Geelong", -38.149, 144.361),
    ("Melton", -37.683, 144.583),
    ("Dandenong", -37.987, 145.215),
    ("Frankston", -38.144, 145.126),
    ("Port Phillip", -38.09, 144.85),
):
    X, Y = (1372 + (lon - 144.963) * 8784 + 6700) / 5, (5900 - (1950 + (lat + 37.814) * 11110)) / 5
    o.append(f'<text x="{X:.0f}" y="{Y:.0f}" font-size="46" fill="#5c5b58" text-anchor="middle">{n}</text>')
for n, d, _, hot in marks:
    o.append(
        f'<circle cx="{d["x"]:.0f}" cy="{d["y"]:.0f}" r="44" fill="{"#c4261a" if hot else "#161615"}" stroke="#fff" stroke-width="7"/><text x="{d["x"]:.0f}" y="{d["y"] + 20:.0f}" font-size="58" font-weight="700" fill="#fff" text-anchor="middle">{n}</text>'
    )
open("docs/weak_spots.svg", "w").write("".join(o) + "</svg>")
json.dump(
    [
        dict(n=n, people=say(d["people"]), lo=say(d["lo"]), hi=say(d["hi"]), what=t, x=d["x"], y=d["y"])
        for n, d, t, _ in marks
    ],
    open("docs/weak_spots.json", "w"),
    indent=1,
)

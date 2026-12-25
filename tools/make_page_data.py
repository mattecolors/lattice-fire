"""Pack the city for the browser: layers as PNG, buildings as int16.   python3 tools/make_page_data.py /path/to/city-src"""

import sys, json, base64
import numpy as np
from PIL import Image

SRC, W, H = sys.argv[1], 2680, 2360
rd = lambda f, t: np.fromfile(f"data/{f}", t)
g = lambda f: rd(f, np.uint8).reshape(H, W)
wall = rd("wall.u16", np.uint16).reshape(H, W)
d = np.load("data/draw.npz")
save = lambda name, *c: Image.fromarray(np.dstack(c).astype(np.uint8)).save(
    f"page/data/{name}.png", optimize=False, compress_level=9
)
save(
    "layers1",
    g("fuel.u8"),
    g("alt.u8"),
    g("part.u8") | g("city.u8") << 4 | d["solar"].astype(np.uint8) << 5 | d["village"].astype(np.uint8) << 6,
)
save("layers2", wall >> 8, wall & 255, g("edge.u8"))
save("lines", np.clip(128 + d["ring"] / 5, 0, 255), np.clip(d["river"] / 2.5, 0, 255), np.clip(d["street"], 0, 255))
j = json.load(open(f"{SRC}/city.json"))
b = np.frombuffer(base64.b64decode(j["boxes"]), np.int16).reshape(-1, 7).astype(np.int32)
c = np.frombuffer(base64.b64decode(j["bc"]), np.uint8).reshape(-1, 6)
# x, y in 50 m cells * 16; width, depth in metres; height in decimetres (1.83 m per model unit); turn in milliradians
o = np.zeros((len(b), 9), np.int16)
o[:, 0] = np.round((b[:, 0] / 4 + 6700) / 5 * 16 - 2**14)
o[:, 1] = np.round((5900 - b[:, 1] / 4) / 5 * 16 - 2**14)
o[:, 2] = np.round(b[:, 3] / 20 * 10)
o[:, 3] = np.round(b[:, 4] / 20 * 10)
o[:, 4] = np.round(b[:, 5] / 20 * 18.3)
o[:, 5] = -b[:, 6]
o[:, 6:] = (
    np.stack(
        [
            c[:, 0] | c[:, 1].astype(np.uint16) << 8,
            c[:, 2] | c[:, 3].astype(np.uint16) << 8,
            c[:, 4] | c[:, 5].astype(np.uint16) << 8,
        ],
        1,
    )
    .astype(np.uint16)
    .view(np.int16)
)
o.tofile("page/data/buildings.bin")
open("page/data/ground.bin", "wb").write(
    rd("elev.i16", np.int16).tobytes() + rd("pop.f32", np.float32).tobytes() + rd("courts.i32", np.int32).tobytes()
)
info = json.load(open("data/city.json"))
print(len(b), "buildings")
json.dump(
    dict(
        courts=[[(x + 6700) / 5, (5900 - y) / 5] for x, y in j["pins"]["court"]],
        hospitals=[[(x + 6700) / 5, (5900 - y) / 5] for x, y in j["pins"]["hosp"]],
        people=14e6,
    ),
    open("page/data/pins.json", "w"),
)

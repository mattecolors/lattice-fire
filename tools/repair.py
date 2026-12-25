"""Look for the least new green wall that removes most of the harm the attacker found.

    python3 tools/repair.py results/attack_timber.csv results/repair [base=...]

Each fire starts at a different spot within 400 m on every seed. Without that, the cheapest "repair" is to lay lawn over
the exact cell where the fire starts, which our first version did.

Every candidate is a strip of wet lawn 200 m wide and 1.6 km long, laid over existing blocks. One strip is added at a
time: the one that prevents most harm per hectare over the attacker's best fires, scored by running the core.
Writes repair.json (the edit, for the page and the re-attack) and repair.csv (each step).
"""

import sys, csv, json, os
import numpy as np
from scipy import ndimage as ni

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from attack import Pool, ROOT, W, H, LIMITS

SRC, OUT = sys.argv[1], sys.argv[2]
o = dict(base="", steps=10, seeds=20, goal=0.3, cands=22)
for a in sys.argv[3:]:
    k, v = a.split("=", 1)
    o[k] = type(o[k])(v)
fuel = np.fromfile(f"{ROOT}/data/fuel.u8", np.uint8).reshape(H, W)
homes = np.isin(fuel, (8, 12))
pop = np.fromfile(f"{ROOT}/data/pop.f32", np.float32).reshape(148, 168)
live = np.isin(fuel, (8, 9, 12))
den = np.add.reduceat(
    np.add.reduceat(np.pad(live, ((0, 148 * 16 - H), (0, 168 * 16 - W))).astype(float), range(0, 148 * 16, 16), 0),
    range(0, 168 * 16, 16),
    1,
)
rows = [r for r in csv.DictReader(open(SRC)) if r["kind"] in ("search_fresh", "random_fresh")]
rows.sort(key=lambda r: -float(r["people"]))
fires = []
for r in rows:  # distinct places only, at least 4 km apart
    if all(np.hypot(float(r["x"]) - float(q["x"]), float(r["y"]) - float(q["y"])) > 80 for q in fires):
        fires.append(r)
fires = fires[:6]
near = {}


def start(r, s, wall):  # nearest cell that can still burn to this seed's chosen spot
    x, y = int(float(r["x"])), int(float(r["y"]))
    k = (x, y, s)
    if k not in near:
        g = np.random.default_rng([x, y, s])
        a, b = x + g.integers(-8, 9), y + g.integers(-8, 9)
        yy, xx = np.mgrid[b - 24 : b + 25, a - 24 : a + 25]
        q = np.argsort((yy - b) ** 2 + (xx - a) ** 2, axis=None)
        near[k] = [(int(v), int(u)) for v, u in zip(yy.ravel()[q], xx.ravel()[q]) if homes[v, u]]
    return next(v * W + u for v, u in near[k] if not wall[v, u])


def line(r, s, wall):
    a = {n: float(r[n]) for n, _, _ in LIMITS}
    a["t0"] = (a["t0"] - 6) * 3600
    a["t_change"] = (a["t_change"] - 6) * 3600
    a["evac"] = 0
    return f"r {s} {start(r, s, wall)} " + "/".join(f"{k}={v:.6g}" for k, v in a.items())


seeds = range(700001, 700001 + o["seeds"])


def harm(pool, wall):
    x = pool.run([line(f, s, wall) for f in fires for s in seeds])
    return np.array([float(q["people_burnt"]) for q in x]).reshape(len(fires), -1).mean(1)


def burnmap(edits, wall):
    import subprocess

    tmp = "/tmp/lf_burn.f32"
    txt = (
        "@reset\n"
        + "".join(f"@set {i} {n} {v}\n" for i, n, v in edits)
        + "\n".join(line(f, s, wall) for f in fires for s in seeds)
        + "\n"
    )
    subprocess.run(
        [f"{ROOT}/build/batch", f"{ROOT}/data", "list", o["base"] or "evac=0", tmp],
        input=txt,
        text=True,
        stdout=subprocess.DEVNULL,
        check=True,
    )
    return np.fromfile(tmp, np.float32).reshape(H, W)


def runs(mask):
    out = []
    m = mask & np.isin(fuel, (4, 7, 8, 10, 12, 13))
    for y in np.flatnonzero(m.any(1)):
        d = np.diff(np.r_[0, m[y].astype(int), 0])
        out += [[int(y * W + a), int(b - a), 5] for a, b in zip(np.flatnonzero(d == 1), np.flatnonzero(d == -1))]
    return out


def strip(x, y, vert):
    m = np.zeros((H, W), bool)
    (
        m[max(0, y - 16) : y + 16, max(0, x - 2) : x + 2] if vert else m[max(0, y - 2) : y + 2, max(0, x - 16) : x + 16]
    ).__setitem__(..., True)
    return m


pool = Pool(o["base"])
wall = np.zeros((H, W), bool)
h0 = harm(pool, wall)
base = h0.sum()
now = base
steps = [["start", 0, 0, 0, 0, round(base / len(fires), 1)] + [round(x, 1) for x in h0]]
print("fires at", [(round(float(f["x"])), round(float(f["y"])), round(x)) for f, x in zip(fires, h0)], flush=True)
people = lambda m: float(
    (np.where(m & live, 1, 0) * np.kron(pop / np.maximum(den, 1), np.ones((16, 16)))[:H, :W]).sum()
)
for st in range(o["steps"]):
    b = burnmap(runs(wall), wall)
    w = b * homes
    sx = ni.uniform_filter1d(w, 32, 0)
    sy = ni.uniform_filter1d(w, 32, 1)
    cand = []
    for y in range(20, H - 20, 4):
        if not w[y - 4 : y + 4].any():
            continue
        for x in range(20, W - 20, 4):
            for vert, s in ((1, sx), (0, sy)):  # fire on both sides of the strip means fire crossed it
                k = np.arange(4, 13)
                a, c = (s[y, x - k].sum(), s[y, x + k].sum()) if vert else (s[y - k, x].sum(), s[y + k, x].sum())
                if min(a, c) > 0:
                    cand.append((min(a, c), x, y, vert))
    cand.sort(reverse=True)
    pick = []
    for c in cand:
        if all(c[3] != p[3] or abs(c[1] - p[1]) + abs(c[2] - p[2]) > 14 for p in pick):
            pick.append(c)
        if len(pick) >= o["cands"]:
            break
    best = None
    for _, x, y, v in pick:
        m = wall | strip(x, y, v)
        add = (m & ~wall & homes).sum() * 0.25
        if add < 4:
            continue
        pool.edit(runs(m))
        h = harm(pool, m)
        gain = (now - h.sum()) / add
        if best is None or gain > best[0]:
            best = (gain, x, y, v, m, h, add)
    if best is None or best[0] <= 0:
        print("no strip helps any more")
        break
    _, x, y, v, wall, h, add = best
    now = h.sum()
    steps.append(
        [st + 1, x, y, "NS" if v else "EW", round(add, 1), round(now / len(fires), 1)] + [round(q, 1) for q in h]
    )
    print(steps[-1], f"{now / base:.0%} of harm left", flush=True)
    if now < o["goal"] * base:
        break
total = float((wall & homes).sum() * 0.25)
csv.writer(open(OUT + ".csv", "w", newline="")).writerows(
    [
        ["step", "x", "y", "runs", "hectares_added", "mean_people"]
        + [f"fire_{int(float(f['x']))}_{int(float(f['y']))}" for f in fires]
    ]
    + steps
)
json.dump(
    dict(cells=runs(wall), params={}, hectares=total, displaced=people(wall), strips=[s[1:4] for s in steps[1:]]),
    open(OUT + ".json", "w"),
)
print("hectares", total, "people living there now", round(people(wall)))
pool.close()

"""Warning time against people caught, over the attacker's worst fires.   python3 tools/evac.py results/attack_timber.csv results/evac.csv"""

import sys, csv, os

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from attack import Pool, W, LIMITS

rows = sorted(
    (r for r in csv.DictReader(open(sys.argv[1])) if r["kind"] in ("search_fresh", "random_fresh")),
    key=lambda r: -float(r["people"]),
)
fires = []
for r in rows:
    if all(np.hypot(float(r["x"]) - float(q["x"]), float(r["y"]) - float(q["y"])) > 80 for q in fires):
        fires.append(r)
fires = fires[:6]
pool = Pool("wall_fail=.1/fire_rated=0")
seeds = range(800001, 800031)
L = []
key = []


def add(tag, kv):
    for i, r in enumerate(fires):
        a = {n: float(r[n]) for n, _, _ in LIMITS}
        a["t0"] = (a["t0"] - 6) * 3600
        a["t_change"] = (a["t_change"] - 6) * 3600
        a["evac"] = 1
        a.update(kv)
        for s in seeds:
            L.append(
                f"{tag} {s} {int(float(r['y'])) * W + int(float(r['x']))} "
                + "/".join(f"{k}={v:.6g}" for k, v in a.items())
            )
            key.append(i)


for d in (0, 10, 20, 30, 45, 60, 90, 120):
    add(f"delay{d}", dict(warn_delay=d))
for m in (15, 25, 60, 90):
    add(f"leave{m}", dict(depart_min=m))
for s in (0, 0.25, 0.75, 1):
    add(f"drive{s}", dict(drive=s))
for k in (1, 2, 10):
    add(f"reach{k}", dict(warn_km=k))
for c in (3500, 14000):
    add(f"road{c}", dict(lane_cap=c))
R = pool.run(L)
pool.close()
f = csv.writer(open(sys.argv[2], "w", newline=""))
cols = [
    "tag",
    "seed_id",
    "cell",
    "warn_delay",
    "warn_km",
    "drive",
    "depart_min",
    "lane_cap",
    "people_burnt",
    "warned",
    "caught_home",
    "caught_road",
    "reached",
    "walked",
    "still_moving",
    "clear95",
    "courts_full",
    "worst_node",
    "worst_node_caught",
]
f.writerow(["fire"] + cols)
[f.writerow([k] + [r[c] for c in cols]) for k, r in zip(key, R)]

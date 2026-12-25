"""The team's own "worst day in Melton" slide as a run: smoke at 10:00, ten kilometres out, wind change at 15:30."""

import sys, csv

sys.path.insert(0, "tools")
from attack import Pool
import numpy as np

P = Pool("")
c = 235 * 2680 + 680
L = []
for tag, kv in (
    ("as_drawn", "wall_fail=0"),
    ("tenth_dry", "wall_fail=.1"),
    ("tenth_dry_timber", "wall_fail=.1/fire_rated=0"),
):
    L += [
        f"{tag} {s} {c} t0=14400/t_change=34200/wind=60/temp=45/rh=7/dir_a=315/dir_b=225/evac=0/{kv}"
        for s in range(900001, 900301)
    ]
R = P.run(L)
P.close()
w = csv.DictWriter(open("results/melton.csv", "w", newline=""), P.head)
w.writeheader()
w.writerows(R)
for tag in ("as_drawn", "tenth_dry", "tenth_dry_timber"):
    r = [q for q in R if q["tag"] == tag]
    g = lambda k: np.array([float(q[k]) for q in r])
    t = g("first_inside")
    p = g("people_burnt")
    print(
        tag,
        f"n={len(r)} reaches edge {(g('edge_cells') > 0).mean():.2f} burns inside {(t < 1e8).mean():.2f} any home {(g('homes_ha') + g('shield_ha') > 0).mean():.3f} people mean {p.mean():.1f} max {p.max():.0f} burnt ha {g('burnt_ha').mean():.0f}",
        "seeds with homes",
        [int(q["seed_id"]) - 900000 for q in r if float(q["people_burnt"]) > 0][:12],
    )

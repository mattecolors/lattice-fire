"""Score the fires the searches chose, once, on ember seeds that nothing else in this project has used (920001 to 920100).

The core, the city layers, the repair and all the searches were finished and committed before this was first run, and
nothing was changed after. (An earlier scoring on seeds 910001 to 910100 was thrown away with all its searches: the
mornings were running at the afternoon's peak temperature. See the git history.) Writes results/final.csv (every run) and results/final.json.
"""

import csv, json, os, sys
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from attack import Pool, ROOT, W, H, LIMITS

os.chdir(ROOT)
SEEDS = range(920001, 920101)
fuel = np.fromfile("data/fuel.u8", np.uint8)
burns = np.isin(fuel, (2, 3, 4, 6, 7, 8, 10, 11, 12))
walls = json.load(open("results/repair.json"))["cells"]


def pick(f, k):
    return next(r for r in csv.DictReader(open(f"results/{f}.csv")) if r["kind"] == k + "_final")


def line(tag, r, s, blocked=()):
    x, y = int(float(r["x"])), int(float(r["y"]))
    c = y * W + x
    if c in blocked or not burns[c]:
        c = min(
            (q for b in range(-12, 13) for a in range(-12, 13) if burns[q := (y + b) * W + x + a] and q not in blocked),
            key=lambda q: (q // W - y) ** 2 + (q % W - x) ** 2,
        )
    a = {n: float(r[n]) for n, _, _ in LIMITS}
    a["t0"] = (a["t0"] - 6) * 3600
    a["t_change"] = (a["t_change"] - 6) * 3600
    a["evac"] = 1
    return f"{tag} {s} {c} " + "/".join(f"{k}={v:.7g}" for k, v in a.items())


new = {k for i, n, _ in walls for k in range(i, i + n)}
worst, lucky = pick("attack_timber", "search"), pick("attack_timber", "random")
out, rows = {}, []
for city, base, edit, fires in (
    ("timber", "wall_fail=.1/fire_rated=0", [], dict(worst=worst, random=lucky)),
    (
        "timber_walls",
        "wall_fail=.1/fire_rated=0",
        walls,
        dict(worst=worst, again=pick("attack_walls", "search"), again_random=pick("attack_walls", "random")),
    ),
    (
        "rated",
        "wall_fail=.1/fire_rated=.9",
        [],
        dict(worst=worst, again=pick("attack_rated", "search"), again_random=pick("attack_rated", "random")),
    ),
    ("canberra", "wall_fail=.1/fire_rated=.5", [], dict(worst=worst)),
):
    p = Pool(base)
    p.edit(edit)
    for name, r in fires.items():
        R = p.run([line(f"{city}-{name}", r, s, new if edit else ()) for s in SEEDS])
        rows += R
        v = np.array([float(q["people_burnt"]) for q in R])
        b = np.random.default_rng(1).choice(v, (4000, len(v))).mean(1)
        near = min(R, key=lambda q: abs(float(q["people_burnt"]) - v.mean()))
        out[f"{city}-{name}"] = dict(
            people=float(v.mean()),
            lo=float(np.percentile(b, 2.5)),
            hi=float(np.percentile(b, 97.5)),
            median=float(np.median(v)),
            p90=float(np.percentile(v, 90)),
            caught=float(np.mean([float(q["caught_home"]) + float(q["caught_road"]) for q in R])),
            seed=int(near["seed_id"]),
            cell=int(near["cell"]),
            seed_people=float(near["people_burnt"]),
            x=float(r["x"]),
            y=float(r["y"]),
            **{n: float(r[n]) for n, _, _ in LIMITS},
        )
        print(f"{city}-{name}", {k: round(v, 1) for k, v in out[f"{city}-{name}"].items()}, flush=True)
    p.close()
w = csv.DictWriter(open("results/final.csv", "w", newline=""), rows[0].keys())
w.writeheader()
w.writerows(rows)
json.dump(out, open("results/final.json", "w"), indent=1)

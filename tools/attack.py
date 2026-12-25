"""Hunt for the fire that does the most harm: cross-entropy search over where it starts and the day's weather.

    python3 tools/attack.py OUT.csv [key=value ...]     keys: plan, starts, gens, pop, seeds, seed0, where, base

The score is people whose block burns. One fire is mostly luck, so every generation is scored on new seeds: with fixed
seeds the search just finds the fires that suit those seeds (our first version did, and lost to random search).
A random search with exactly the same number of simulated fires runs beside it. The best 16 of each are re-scored on 60
fresh seeds, the best of those is picked, and its reported score comes from a further 100 seeds nobody has looked at.
"""

import sys, csv, json, subprocess, threading, os
import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
W, H = 2680, 2360
#        name       low   high     source of the limit
LIMITS = [
    ("t0", 9, 17),  # hour of ignition; 2009 fires started from late morning on
    ("wind", 40, 65),  # km/h mean at 10 m: 40 to 60 widely on 7 Feb 2009 (BoM), gusts 90 to 125
    ("dir_a", 292, 360),  # hot winds come from the north-west to north
    ("dir_b", 180, 247),  # cool changes come from the south-west to south
    ("t_change", 14, 20),  # 2009 change reached the city region 17:00 to 18:30; 46-year peak is late afternoon
    ("temp", 36, 46.4),  # Melbourne's record, 7 Feb 2009
    ("rh", 5, 20),
]
LO = np.array([0, 0] + [l for _, l, _ in LIMITS], float)
HI = np.array([W, H] + [h for _, _, h in LIMITS], float)


class Pool:
    """Feeds lines to several batch processes and returns rows in order. Grouped by seed, because a new set of failed walls costs a re-plan."""

    def __init__(self, base="", data="data", n=2):
        self.p = [
            subprocess.Popen(
                [f"{ROOT}/build/batch", f"{ROOT}/{data}" if not os.path.isabs(data) else data, "list"]
                + ([base] if base else []),
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                text=True,
            )
            for _ in range(n)
        ]
        self.head = [p.stdout.readline().strip().split(",") for p in self.p][0]

    def run(self, lines):
        out = [None] * len(lines)
        it = iter(sorted(enumerate(lines), key=lambda l: l[1].split()[1]))
        lock = threading.Lock()

        def work(p):
            while True:
                with lock:
                    k = next(it, None)
                if k is None:
                    return
                p.stdin.write(k[1] + "\n")
                p.stdin.flush()
                out[k[0]] = dict(zip(self.head, p.stdout.readline().strip().split(",")))

        th = [threading.Thread(target=work, args=(p,)) for p in self.p]
        [t.start() for t in th]
        [t.join() for t in th]
        return out

    def edit(self, cells):
        for p in self.p:
            p.stdin.write("@reset\n" + "".join(f"@set {i} {n} {v}\n" for i, n, v in cells))
            p.stdin.flush()

    def close(self):
        for p in self.p:
            p.stdin.close()
            p.wait()


def line(tag, seed, v, evac=0):
    c = int(v[1]) * W + int(v[0])
    a = dict(zip([n for n, _, _ in LIMITS], v[2:]))
    a["t0"] = (a["t0"] - 6) * 3600
    a["t_change"] = (a["t_change"] - 6) * 3600
    a["evac"] = evac
    return f"{tag} {seed} {c} " + "/".join(f"{k}={x:.6g}" for k, x in a.items())


def main():
    out = sys.argv[1]
    o = dict(
        plan="0", starts=4, gens=10, pop=36, seeds=6, seed0=1, where="any", base="", data="data", rngseed=1, edits=""
    )
    for a in sys.argv[2:]:
        k, v = a.split("=", 1)
        o[k] = type(o[k])(v)
    fuel = np.fromfile(
        f"{ROOT}/{o['data']}/fuel.u8" if not os.path.isabs(o["data"]) else f"{o['data']}/fuel.u8", np.uint8
    ).reshape(H, W)
    city = np.fromfile(f"{ROOT}/data/city.u8", np.uint8).reshape(H, W)
    ok = np.isin(fuel, (2, 3, 4, 7, 8, 10, 12)) if o["where"] == "any" else np.isin(fuel, (2, 3)) & (city == 0)
    cells = np.flatnonzero(ok.ravel())
    pool = Pool(o["base"], o["data"])
    o["edits"] and pool.edit(json.load(open(o["edits"]))["cells"])
    rng = np.random.default_rng(o["rngseed"])
    seeds = [o["seed0"] + i for i in range(o["seeds"])]
    ngen = 0
    f = open(out, "w", newline="")
    w = csv.writer(f)
    w.writerow(["kind", "start", "gen", "x", "y"] + [n for n, _, _ in LIMITS] + ["people", "burnt_ha"])

    def score(tag, V, sd=seeds):
        r = pool.run([line(tag, s, v) for v in V for s in sd])
        g = lambda k: np.array([float(x[k]) for x in r]).reshape(len(V), len(sd))
        return g("people_burnt"), g("burnt_ha").mean(1)

    def anywhere(n):
        c = rng.choice(cells, n)
        V = LO + (HI - LO) * rng.random((n, len(LO)))
        V[:, 0] = c % W + 0.5
        V[:, 1] = c // W + 0.5
        return V

    best = {"search": [], "random": []}
    span = HI - LO
    total = 0
    for st in range(o["starts"]):
        mu = sd = None
        seen = []  # every fire of this start: vector, sum of scores, number of seeds
        for g in range(o["gens"]):
            n = o["pop"] * 3 if g == 0 else o["pop"]
            if g == 0:
                V = anywhere(n)
            else:
                V = np.array([e[0] for e in elite[:4]])  # the four best go again on new seeds, so a lucky one fades
                while len(V) < n:
                    X = np.clip(mu + sd * rng.standard_normal((n * 4, len(LO))), LO, HI - 1e-3)
                    V = np.vstack([V, X[ok[X[:, 1].astype(int), X[:, 0].astype(int)]]])
                V = V[:n]
            P, B = score("s", V, [1000 * (ngen + 1) + k for k in seeds])
            ngen += 1
            total += n
            a = P.mean(1)
            for k, v in enumerate(V):
                if g and k < 4:
                    elite[k][1] += P[k].sum()
                    elite[k][2] += len(seeds)
                else:
                    seen.append([v, P[k].sum(), len(seeds)])
            rank = sorted(seen, key=lambda e: -e[1] / (e[2] + 3))  # shrink towards zero: few seeds count for less
            elite = rank[: max(8, n // 5)]
            e = np.array([x[0] for x in elite])
            near = np.hypot(*(e[:, :2] - e[0, :2]).T) < max(50, 420 * 0.72**g)
            e = e[near]
            m = e.mean(0)
            d = e.std(0) if len(e) > 2 else span * 0.1
            mu = m if mu is None else 0.3 * mu + 0.7 * m
            sd = np.maximum(
                np.minimum(d * 1.15, span * 0.3),
                span * np.array([0.05, 0.05] + [0.2] * 7) * 0.74**g + span * np.array([0.002] * 2 + [0.03] * 7),
            )
            for v, x, b in zip(V, a, B):
                w.writerow(
                    ["search", st, g]
                    + [f"{x:.4g}" if i > 1 else f"{x:.1f}" for i, x in enumerate(v)]
                    + [f"{x:.1f}", f"{b:.0f}"]
                )
            f.flush()
        best["search"] += [(e[1] / (e[2] + 3), e[0]) for e in seen]
        print(
            "start",
            st,
            "leader",
            round(elite[0][1] / elite[0][2]),
            "over",
            elite[0][2],
            "seeds at",
            [round(float(x), 1) for x in elite[0][0]],
            flush=True,
        )
    V = anywhere(total)
    P, B = score("r", V)
    s = P.mean(1)
    for v, a, b in zip(V, s, B):
        w.writerow(
            ["random", 0, 0] + [f"{x:.4g}" if i > 1 else f"{x:.1f}" for i, x in enumerate(v)] + [f"{a:.1f}", f"{b:.0f}"]
        )
    best["random"] = list(zip(s, V))
    print(total, "fires x", len(seeds), "seeds each way")
    for k in best:
        top = [v for _, v in sorted(best[k], key=lambda b: -b[0])[:16]]
        P, B = score("f", np.array(top), range(500001, 500061))
        m = P.mean(1)
        for v, a, b in zip(top, m, B):
            w.writerow([k + "_fresh", 60, 0] + [f"{x:.6g}" for x in v] + [f"{a:.1f}", f"{b:.0f}"])
        v = top[int(np.argmax(m))]
        P, B = score("h", np.array([v]), range(600001, 600101))
        p = P[0]
        boot = np.random.default_rng(3).choice(p, (4000, len(p))).mean(1)
        lo, hi = np.percentile(boot, [2.5, 97.5])
        w.writerow([k + "_final", 100, 0] + [f"{x:.6g}" for x in v] + [f"{p.mean():.1f}", f"{B[0]:.0f}"])
        w.writerow([k + "_ci", 100, 0] + [""] * 9 + [f"{lo:.1f}", f"{hi:.1f}"])
        print(
            k,
            f"best: {p.mean():.0f} people ({lo:.0f} to {hi:.0f}), median {np.median(p):.0f}, worst tenth above {np.percentile(p, 90):.0f}, finalists on 60 seeds {m.max():.0f} to {m.min():.0f}, at",
            [round(float(x), 2) for x in v],
            flush=True,
        )
    f.close()
    pool.close()


if __name__ == "__main__":
    main()

"""Turn the raw CSVs into the numbers and figures used on the page, in the README and in the brief.

    python3 tools/figures.py        writes results/summary.json, page/data/findings.json, docs/fig_*.svg

Means are per simulated fire. Intervals are 95% bootstrap intervals over fires (2,000 resamples, fixed seed).
"""

import csv, json, collections, os
import numpy as np

os.chdir(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
rng = np.random.default_rng(20090207)


def rows(f):
    return list(csv.DictReader(open(f"results/{f}")))


def ci(v):
    v = np.asarray(v, float)
    b = v[rng.integers(0, len(v), (2000, len(v)))].mean(1)
    return [float(v.mean())] + [float(q) for q in np.percentile(b, [2.5, 97.5])]


def group(R):
    d = collections.OrderedDict()
    [d.setdefault(r["tag"], []).append(r) for r in R]
    return d


def col(R, k):
    return np.array([float(r[k]) for r in R])


S = {}
for name in (
    "ablation_outside",
    "ablation_inside",
    "walls_inside",
    "walls_outside",
    "change",
    "sensitivity_outside",
    "sensitivity_inside",
):
    if not os.path.exists(f"results/{name}.csv"):
        continue
    S[name] = {
        t: dict(
            n=len(R),
            people=ci(col(R, "people_burnt")),
            p_inside=ci(col(R, "burnt_city_ha") > 0),
            p_homes=ci(col(R, "people_burnt") > 0),
            homes_ha=ci(col(R, "homes_ha")),
            city_ha=ci(col(R, "burnt_city_ha")),
            one_room=ci(col(R, "rooms_hit") <= 1),
            rooms3=ci(col(R, "rooms_hit") <= 3),
            burnt_ha=ci(col(R, "burnt_ha")),
            p99=float(np.percentile(col(R, "people_burnt"), 99)),
            max=float(col(R, "people_burnt").max()),
            flame=ci(col(R, "crossed_contact") > 0),
            ember_starts=ci(col(R, "starts_inside")),
        )
        for t, R in group(rows(name + ".csv")).items()
    }
    # paired differences against the first layout: every layout met the same fires
    G = group(rows(name + ".csv"))
    first = next(iter(G))
    base = {r["seed_id"]: float(r["people_burnt"]) for r in G[first]}
    for t, R in G.items():
        S[name][t]["ratio"] = float(col(R, "people_burnt").mean() / max(1e-9, np.mean(list(base.values()))))
        S[name][t]["diff"] = ci([float(r["people_burnt"]) - base[r["seed_id"]] for r in R if r["seed_id"] in base])
if os.path.exists("results/embers.csv"):
    K = {1: "grass rim", 2: "forest rim", 3: "ranges rim", 4: "south-east farm rim", 5: "coast rim"}
    reach = collections.defaultdict(set)
    emb = collections.defaultdict(list)
    for r in rows("embers.csv"):
        if r["source_fuel"] == "-1":
            reach[int(r["rim"])].add(r["day"])
        else:
            emb[int(r["rim"])].append(r)
    S["embers"] = {}
    for k in K:
        e = emb[k]
        past = np.array([int(r["past_m"]) for r in e])
        lit = [r for r in e if r["started"] == "1"]
        days = len(reach[k])
        if days:
            S["embers"][K[k]] = dict(
                days_reached=days,
                embers=len(e),
                median_past_m=float(np.median(past)) if len(e) else None,
                p90_past_m=float(np.percentile(past, 90)) if len(e) else None,
                max_past_m=int(past.max()) if len(e) else None,
                beyond_700=float((past >= 700).mean()) if len(e) else None,
                days_with_start=len({r["day"] for r in lit}),
                starts=len(lit),
                starts_beyond_700=sum(int(r["past_m"]) >= 700 for r in lit),
            )
    E = [r for r in rows("embers.csv") if r["source_fuel"] != "-1"]
    days = 800
    past = np.array([int(r["past_m"]) for r in E])
    lit = [r for r in E if r["started"] == "1"]
    d = np.zeros(days)
    d[[int(x) % days for x in {r["day"] for r in E}]] = 1
    f = np.zeros(days)
    f[[int(x) % days for x in {r["day"] for r in lit}]] = 1
    S["embers_all"] = dict(
        days=days,
        embers=len(E),
        any=ci(d),
        started=ci(f),
        starts=len(lit),
        median_m=float(np.median(past)),
        p90_m=float(np.percentile(past, 90)),
        max_m=int(past.max()),
        beyond_700=float((past >= 700).mean()),
        starts_beyond_700=float(np.mean([int(r["past_m"]) >= 700 for r in lit])),
    )


def attack(f):
    if not os.path.exists(f"results/{f}.csv"):
        return None
    R = rows(f + ".csv")
    o = {}
    for k in ("search", "random"):
        a = [r for r in R if r["kind"] == k + "_final"]
        c = [r for r in R if r["kind"] == k + "_ci"]
        if a:
            o[k] = dict(
                people=float(a[0]["people"]),
                lo=float(c[0]["people"]),
                hi=float(c[0]["burnt_ha"]),
                x=float(a[0]["x"]),
                y=float(a[0]["y"]),
                **{q: float(a[0][q]) for q in ("t0", "wind", "dir_a", "dir_b", "t_change", "temp", "rh")},
            )
    o["fires"] = sum(r["kind"] == "search" for r in R)
    return o


S["attack"] = {
    f: attack(f) for f in ("attack_timber", "attack_walls", "attack_rated", "attack", "attack_bush") if attack(f)
}
if os.path.exists("results/repair.csv"):
    S["repair"] = [dict(r) for r in rows("repair.csv")]
    j = json.load(open("results/repair.json"))
    S["repair_total"] = dict(hectares=j["hectares"], displaced=j["displaced"], strips=j["strips"])
if os.path.exists("results/evac.csv"):
    G = group(rows("evac.csv"))
    S["evac"] = {
        t: dict(
            caught=ci(col(R, "caught_home") + col(R, "caught_road")),
            home=ci(col(R, "caught_home")),
            road=ci(col(R, "caught_road")),
            burnt=ci(col(R, "people_burnt")),
            share=float((col(R, "caught_home") + col(R, "caught_road")).sum() / col(R, "people_burnt").sum()),
            warned=ci(col(R, "warned")),
            clear95=float(np.median([c for c in col(R, "clear95") if c > 0] or [0])),
            never_clear=float((col(R, "clear95") < 0).mean()),
            courts=float(col(R, "courts_full").mean()),
        )
        for t, R in G.items()
    }
    P = json.load(open("tools/places.json"))
    w = collections.Counter()
    hit = collections.Counter()

    def place(m):
        x, y = (m % 168 + 0.5) * 16, (m // 168 + 0.5) * 16
        X, Y = x * 5 - 6700, 5900 - y * 5
        return min(
            P, key=lambda p: np.hypot(1372 + (P[p][1] - 144.963) * 8784 - X, 1950 + (P[p][0] + 37.814) * 11110 - Y)
        )

    for r in G["delay10"]:
        q = place(int(float(r["worst_node"])))
        w[q] += float(r["worst_node_caught"])
        hit[q] += 1
    S["evac_weakest"] = [(p, round(v), hit[p]) for p, v in w.most_common(8)]
S["final"] = json.load(open("results/final.json"))
M = group(rows("melton.csv"))
S["melton"] = {
    t: dict(
        n=len(R),
        any_home=float((col(R, "homes_ha") + col(R, "shield_ha") > 0).mean()),
        burns_inside=float((col(R, "first_inside") < 1e8).mean()),
        people=float(col(R, "people_burnt").mean()),
        max=float(col(R, "people_burnt").max()),
    )
    for t, R in M.items()
}
json.dump(S, open("results/summary.json", "w"), indent=1)
json.dump(
    {
        k: S[k]
        for k in (
            "ablation_outside",
            "ablation_inside",
            "walls_inside",
            "walls_outside",
            "change",
            "sensitivity_inside",
            "embers",
            "embers_all",
            "evac",
            "evac_weakest",
            "final",
            "melton",
        )
        if k in S
    },
    open("page/data/findings.json", "w"),
    separators=(",", ":"),
    default=float,
)

# the same charts as the page, as SVG for the README and the brief
say = lambda n: (
    f"{n:.1f}"
    if n < 1
    else f"{n:.1f}".rstrip("0").rstrip(".") if n < 10 else f"{n:,.0f}" if n < 1000 else f"{round(n, -1):,.0f}"
)


def dots(name, title, data, lo, hi, unit="people whose blocks burn, per fire"):
    w, lab, rh = 760, 250, 36
    h = len(data) * rh + 82
    X = lambda v: lab + (w - lab - 70) * (np.log10(max(v, lo)) - np.log10(lo)) / (np.log10(hi) - np.log10(lo))
    o = [
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w}" height="{h}" font-family="Overpass, Helvetica, Arial, sans-serif" fill="#161615"><rect width="{w}" height="{h}" fill="#fff"/><text x="0" y="20" font-size="18" font-weight="700">{title}</text>'
    ]
    for d in range(int(np.log10(lo)), int(np.log10(hi)) + 1):
        x = X(10.0**d)
        o.append(
            f'<path d="M{x:.1f} 34V{h - 44}" stroke="#d3d1cc"/><text x="{x:.1f}" y="{h - 28}" font-size="13" fill="#5c5b58" text-anchor="middle">{10 ** d:,}</text>'
        )
    o.append(
        f'<text x="{(lab + w - 70) / 2}" y="{h - 8}" font-size="13" fill="#5c5b58" text-anchor="middle">{unit}, log scale, bars are 95% intervals</text>'
    )
    for i, (n, v, hot) in enumerate(data):
        y = 52 + i * rh
        c = "#c4261a" if hot else "#161615"
        o.append(
            f'<text x="0" y="{y + 5}" font-size="15" font-weight="{700 if hot else 400}">{n}</text><path d="M{X(v[1]):.1f} {y}H{X(v[2]):.1f}" stroke="{c}" stroke-width="2"/><circle cx="{X(v[0]):.1f}" cy="{y}" r="6" fill="{c}" stroke="#fff" stroke-width="2"/><text x="{X(v[2]) + 10:.1f}" y="{y + 5}" font-size="15" font-weight="600">{say(v[0])}</text>'
        )
    open(f"docs/fig_{name}.svg", "w").write("".join(o) + "</svg>")


A, B, E = S.get("ablation_outside"), S.get("ablation_inside"), S.get("evac")
if A:
    dots(
        "defences",
        "What each defence is worth against a bushfire",
        [
            (n, A[k]["people"], k == "plan")
            for n, k in (
                ("Plan as drawn", "plan"),
                ("No farm belt", "no_farm_belt"),
                ("No rim stack", "no_rim_stack"),
                ("No Shield Rim", "no_shield"),
                ("No rim stack or Shield Rim", "no_rim_no_shield"),
                ("No defences", "nothing"),
            )
        ],
        1,
        100000,
    )
if B:
    dots(
        "homes",
        "A fire that starts on a home block",
        [
            (n, B[k]["people"], k == "plan")
            for n, k in (
                ("Fire-rated homes", "rated_homes"),
                ("Like Canberra's in 2003", "plan"),
                ("Timber homes", "timber_homes"),
                ("Timber, no 20 m lanes", "timber_no_lanes"),
            )
        ],
        10,
        10000,
    )
if E:
    ds = [0, 10, 20, 30, 45, 60, 90, 120]
    V = [E[f"delay{d}"]["caught"] for d in ds]
    top = 10 ** np.floor(np.log10(max(v[2] for v in V)))
    top = float(np.ceil(max(v[2] for v in V) / top * 2) / 2 * top)
    w, h = 760, 360
    X = lambda d: 64 + 640 * d / 120
    Y = lambda v: 296 - 250 * v / top
    pt = lambda L: " ".join(f"{X(d):.1f},{Y(v):.1f}" for d, v in L)
    o = (
        [
            f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w}" height="{h}" font-family="Overpass, Helvetica, Arial, sans-serif" fill="#161615"><rect width="{w}" height="{h}" fill="#fff"/><text y="20" font-size="18" font-weight="700">People caught, by how long the warning waits</text>'
        ]
        + [
            f'<path d="M64 {Y(top * k / 4):.1f}H704" stroke="{"#d3d1cc" if k else "#161615"}"/><text x="56" y="{Y(top * k / 4) + 5:.1f}" font-size="13" fill="#5c5b58" text-anchor="end">{top * k / 4:,.0f}</text>'
            for k in range(5)
        ]
        + [f'<text x="{X(d)}" y="318" font-size="13" fill="#5c5b58" text-anchor="middle">{d}</text>' for d in ds]
    )
    o += (
        [
            f'<polygon points="{pt([(d, v[2]) for d, v in zip(ds, V)])} {pt([(d, v[1]) for d, v in zip(ds, V)][::-1])}" fill="#c4261a" opacity=".13"/><polyline points="{pt([(d, v[0]) for d, v in zip(ds, V)])}" fill="none" stroke="#c4261a" stroke-width="2"/>'
        ]
        + [
            f'<circle cx="{X(d)}" cy="{Y(v[0]):.1f}" r="5" fill="#c4261a" stroke="#fff" stroke-width="2"/>'
            for d, v in zip(ds, V)
        ]
        + [
            '<text x="384" y="344" font-size="13" fill="#5c5b58" text-anchor="middle">minutes from the first fire within 5 km to the warning, band is the 95% interval</text></svg>'
        ]
    )
    open("docs/fig_warning.svg", "w").write("".join(o))
if __name__ == "__main__":
    for k in ("ablation_outside", "ablation_inside", "walls_inside", "walls_outside", "change"):
        for t, v in S.get(k, {}).items():
            print(
                f"{k:17s}{t:26s} n={v['n']:4d} people {v['people'][0]:9.1f} [{v['people'][1]:8.1f},{v['people'][2]:9.1f}] x{v['ratio']:.2f} inside {v['p_inside'][0]:.3f} one room {v['one_room'][0]:.3f} homes {v['p_homes'][0]:.3f}"
            )
    print(
        json.dumps({k: S[k] for k in ("embers", "attack", "repair_total", "evac", "evac_weakest") if k in S}, indent=0)[
            :6000
        ]
    )

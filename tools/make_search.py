"""Pack the recorded search, the replays and their captions for the page. Numbers in the captions come from results/.   python3 tools/make_search.py"""

import csv, json, os
import numpy as np

os.chdir(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
R = list(csv.DictReader(open("results/attack_timber.csv")))
s = [r for r in R if r["kind"] == "search"]
q = [r for r in R if r["kind"] == "random"]
f = lambda r: float(r["people"])
F = json.load(open("results/final.json"))
rep = json.load(open("results/repair.json"))
P = json.load(open("tools/places.json"))
n = lambda v: f"{v:,.0f}" if v < 1000 else f"{round(v, -1):,.0f}"


def place(x, y):
    X, Y = x * 5 - 6700, 5900 - y * 5
    return min(P, key=lambda p: np.hypot(1372 + (P[p][1] - 144.963) * 8784 - X, 1950 + (P[p][0] + 37.814) * 11110 - Y))


def best(L):
    o, b = [], 0
    for r in L:
        b = max(b, f(r))
        o.append(round(b))
    return o


w, l, rated, walls, again, can = (
    F["timber-worst"],
    F["timber-random"],
    F["rated-worst"],
    F["timber_walls-worst"],
    F["timber_walls-again"],
    F["canberra-worst"],
)
rag = max(F["rated-again"], F["rated-again_random"], key=lambda d: d["people"])
wag = max(again, F["timber_walls-again_random"], key=lambda d: d["people"])
day = lambda d: dict(
    t0=(d["t0"] - 6) * 3600,
    wind=d["wind"],
    dir_a=d["dir_a"],
    dir_b=d["dir_b"],
    t_change=(d["t_change"] - 6) * 3600,
    temp=d["temp"],
    rh=d["rh"],
)
here = place(w["x"], w["y"])
each = 4
o = dict(
    each=each,
    seconds=16,
    trace=[[round(float(r["x"])), round(float(r["y"])), round(f(r))] for r in s],
    best=best(s),
    randomBest=best(q),
    title="The worst fires start inside the walls",
    text=f"The search settled on an ordinary block near {here}. It scored {n(max(map(f, s)))} there, but part of that was luck: on 100 new runs that fire burns the blocks of {n(w['people'])} people on average. The worst of as many random fires burns {n(l['people'])}, near {place(l['x'], l['y'])}, too close to call. So there is no single weak spot. Many blocks are about this bad.",
    source=f"Recorded search. Each circle is one fire, tried {each} times; bigger circles burned more people's blocks. The replays run live. This search assumes the ordinary homes are timber, because the plan does not say what they are.",
    rim=dict(
        cell=262 * 2680 + 590,
        params=dict(
            seed=5,
            t0=37800,
            wind=60,
            dir_a=315,
            dir_b=225,
            t_change=46800,
            wall_fail=0.1,
            temp=45,
            rh=7,
            fire_rated=0.5,
        ),
    ),
    worst=dict(
        cell=w["cell"],
        score=max(map(f, s)),
        params={**day(w), "seed": w["seed"], "wall_fail": 0.1, "fire_rated": 0},
        title="The plan as drawn, timber homes",
        text=f"Average over 100 runs: {n(w['people'])} people live in the blocks that burn, 95% interval {n(w['lo'])} to {n(w['hi'])}.",
        note=f"This run burns {n(w['seed_people'])}, the closest of the 100 to that average. Half the runs stay under {n(w['median'])} and one in ten passes {n(w['p90'])}. The plan does not say what ordinary homes are built from. If they burn like Canberra's did in 2003 the same fire averages {n(can['people'])}.",
    ),
    options=[
        dict(
            id="rated",
            button="Same fire, fire-rated homes",
            cells=[],
            params=dict(fire_rated=0.9),
            title="Fire-rated homes, no new walls",
            text=f"The same fire now averages {n(rated['people'])} people, down from {n(w['people'])}.",
            note=f"Both searches went back in against this city. The worst fire they found anywhere averages {n(rag['people'])}. The size of this effect rests on how the model lets fire pass between houses, which is its least certain part.",
        ),
        dict(
            id="walls",
            button=f"Same fire, {rep['hectares']:.0f} ha of new green walls",
            cells=rep["cells"],
            lines=[
                dict(v=5, p=[[x, y - 16], [x, y + 15]] if d == "NS" else [[x - 16, y], [x + 15, y]])
                for x, y, d in rep["strips"]
            ],
            params={},
            cell=walls["cell"],
            title=f"{rep['hectares']:.0f} hectares of new green walls",
            text=f"Ten strips of wet lawn, laid where the searches had hit hardest. The same fire averages {n(walls['people'])} people ({n(walls['lo'])} to {n(walls['hi'])}), down from {n(w['people'])}. That is under half.",
            note=f"But the city is not much safer. Sent back in, the search found another block near {place(wag['x'], wag['y'])} that averages {n(wag['people'])}. The strips would also take homes from about {n(rep['displaced'])} people.",
        ),
    ],
)
json.dump(o, open("page/data/search.json", "w"), separators=(",", ":"))
print(
    o["text"],
    o["worst"]["text"],
    o["worst"]["note"],
    *(q[k] for q in o["options"] for k in ("title", "text", "note")),
    sep="\n",
)
assert (
    walls["people"] * 2 < w["people"] and l["hi"] > w["lo"] and w["hi"] > l["lo"]
), "the captions above no longer fit the results"

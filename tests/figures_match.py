"""Every number on the page and in the README has to come from the result files.

Rebuilds the page's data from the CSVs and checks nothing moved, then looks for each headline figure in the README.
"""
import json
import os
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.chdir(ROOT)
files = ["page/data/findings.json", "page/data/search.json"]
before = {f: open(f).read() for f in files}
for tool in ("figures", "make_search"):
    subprocess.run([sys.executable, f"tools/{tool}.py"], check=True, stdout=subprocess.DEVNULL)
moved = [f for f in files if open(f).read() != before[f]]
assert not moved, f"{moved} did not match the CSVs"

S = json.load(open("results/summary.json"))
readme = " ".join(open("README.md").read().split())


def say(n):
    if n < 10:
        return f"{n:.1f}".rstrip("0").rstrip(".")
    return f"{n:,.0f}" if n < 1000 else f"{round(n, -1):,.0f}"


def span(v):
    lo, hi = (v["lo"], v["hi"]) if isinstance(v, dict) else v[1:]
    mid = v["people"] if isinstance(v, dict) else v[0]
    return f"{say(mid)} ({say(lo)} to {say(hi)})"


A, B, E, F = S["ablation_outside"], S["ablation_inside"], S["evac"], S["final"]
want = {f"outside, {k}": span(A[k]["people"]) for k in "plan no_farm_belt no_rim_stack no_shield no_rim_no_shield no_lanes nothing".split()}
want |= {f"inside, {k}": span(B[k]["people"]) for k in "rated_homes plan timber_homes timber_no_lanes".split()}
want |= {k: span(F[k]) for k in "timber-worst timber-random timber_walls-worst timber_walls-again rated-worst canberra-worst rated-again_random".split()}
want |= {f"warning after {d} min": span(E[f"delay{d}"]["caught"]) for d in (0, 60)}
missing = {k: v for k, v in want.items() if v not in readme}
assert not missing, f"README does not have: {missing}"
print(f"page data matches the CSVs, {len(want)} README figures match")

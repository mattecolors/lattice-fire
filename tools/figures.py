"""Turn the raw CSVs into the numbers and figures used on the page, in the README and in the brief.

    python3 tools/figures.py        writes results/summary.json, page/data/findings.json, docs/fig_*.svg

Means are per simulated fire. Intervals are 95% bootstrap intervals over fires (2,000 resamples, fixed seed).
"""
import csv, json, collections, os
import numpy as np
os.chdir(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
rng = np.random.default_rng(20090207)
def rows(f): return list(csv.DictReader(open(f'results/{f}')))
def ci(v): v = np.asarray(v, float); b = v[rng.integers(0, len(v), (2000, len(v)))].mean(1); return [float(v.mean())] + [float(q) for q in np.percentile(b, [2.5, 97.5])]
def group(R): d = collections.OrderedDict(); [d.setdefault(r['tag'], []).append(r) for r in R]; return d
def col(R, k): return np.array([float(r[k]) for r in R])
S = {}
for name in ('ablation_outside', 'ablation_inside', 'walls_inside', 'walls_outside', 'change', 'sensitivity_outside', 'sensitivity_inside'):
    if not os.path.exists(f'results/{name}.csv'): continue
    S[name] = {t: dict(n=len(R), people=ci(col(R, 'people_burnt')), p_inside=ci(col(R, 'burnt_city_ha') > 0), p_homes=ci(col(R, 'people_burnt') > 0), homes_ha=ci(col(R, 'homes_ha')), city_ha=ci(col(R, 'burnt_city_ha')), one_room=ci(col(R, 'rooms_hit') <= 1), rooms3=ci(col(R, 'rooms_hit') <= 3), burnt_ha=ci(col(R, 'burnt_ha')), p99=float(np.percentile(col(R, 'people_burnt'), 99)), max=float(col(R, 'people_burnt').max()), flame=ci(col(R, 'crossed_contact') > 0), ember_starts=ci(col(R, 'starts_inside'))) for t, R in group(rows(name + '.csv')).items()}
    # paired differences against the first layout: every layout met the same fires
    G = group(rows(name + '.csv')); first = next(iter(G)); base = {r['seed_id']: float(r['people_burnt']) for r in G[first]}
    for t, R in G.items(): S[name][t]['ratio'] = float(col(R, 'people_burnt').mean() / max(1e-9, np.mean(list(base.values())))); S[name][t]['diff'] = ci([float(r['people_burnt']) - base[r['seed_id']] for r in R if r['seed_id'] in base])
if os.path.exists('results/embers.csv'):
    K = {1: 'grass rim', 2: 'forest rim', 3: 'ranges rim', 4: 'south-east farm rim', 5: 'coast rim'}; reach = collections.defaultdict(set); emb = collections.defaultdict(list)
    for r in rows('embers.csv'):
        if r['source_fuel'] == '-1': reach[int(r['rim'])].add(r['day'])
        else: emb[int(r['rim'])].append(r)
    S['embers'] = {}
    for k in K:
        e = emb[k]; past = np.array([int(r['past_m']) for r in e]); lit = [r for r in e if r['started'] == '1']; days = len(reach[k])
        if days: S['embers'][K[k]] = dict(days_reached=days, embers=len(e), median_past_m=float(np.median(past)) if len(e) else None, p90_past_m=float(np.percentile(past, 90)) if len(e) else None, max_past_m=int(past.max()) if len(e) else None, beyond_700=float((past >= 700).mean()) if len(e) else None, days_with_start=len({r['day'] for r in lit} ), starts=len(lit), starts_beyond_700=sum(int(r['past_m']) >= 700 for r in lit))
def attack(f):
    if not os.path.exists(f'results/{f}.csv'): return None
    R = rows(f + '.csv'); o = {}
    for k in ('search', 'random'):
        a = [r for r in R if r['kind'] == k + '_final']; c = [r for r in R if r['kind'] == k + '_ci']
        if a: o[k] = dict(people=float(a[0]['people']), lo=float(c[0]['people']), hi=float(c[0]['burnt_ha']), x=float(a[0]['x']), y=float(a[0]['y']), **{q: float(a[0][q]) for q in ('t0', 'wind', 'dir_a', 'dir_b', 't_change', 'temp', 'rh')})
    o['fires'] = sum(r['kind'] == 'search' for r in R); return o
S['attack'] = {f: attack(f) for f in ('attack_timber', 'attack_repaired', 'attack', 'attack_bush') if attack(f)}
if os.path.exists('results/repair.csv'): S['repair'] = [dict(r) for r in rows('repair.csv')]; j = json.load(open('results/repair.json')); S['repair_total'] = dict(hectares=j['hectares'], displaced=j['displaced'], strips=j['strips'])
if os.path.exists('results/evac.csv'):
    G = group(rows('evac.csv')); S['evac'] = {t: dict(caught=ci(col(R, 'caught_home') + col(R, 'caught_road')), home=ci(col(R, 'caught_home')), road=ci(col(R, 'caught_road')), burnt=ci(col(R, 'people_burnt')), share=float((col(R, 'caught_home') + col(R, 'caught_road')).sum() / col(R, 'people_burnt').sum()), warned=ci(col(R, 'warned')), clear95=float(np.median([c for c in col(R, 'clear95') if c > 0] or [0])), never_clear=float((col(R, 'clear95') < 0).mean())) for t, R in G.items()}
    P = json.load(open('tools/places.json')); w = collections.Counter(); hit = collections.Counter()
    def place(m): x, y = (m % 168 + .5) * 16, (m // 168 + .5) * 16; X, Y = x * 5 - 6700, 5900 - y * 5; return min(P, key=lambda p: np.hypot(1372 + (P[p][1] - 144.963) * 8784 - X, 1950 + (P[p][0] + 37.814) * 11110 - Y))
    for r in G['delay10']: q = place(int(float(r['worst_node']))); w[q] += float(r['worst_node_caught']); hit[q] += 1
    S['evac_weakest'] = [(p, round(v), hit[p]) for p, v in w.most_common(8)]
json.dump(S, open('results/summary.json', 'w'), indent=1)
if __name__ == '__main__':
    for k in ('ablation_outside', 'ablation_inside', 'walls_inside', 'walls_outside', 'change'):
        for t, v in S.get(k, {}).items(): print(f"{k:17s}{t:26s} n={v['n']:4d} people {v['people'][0]:9.1f} [{v['people'][1]:8.1f},{v['people'][2]:9.1f}] x{v['ratio']:.2f} inside {v['p_inside'][0]:.3f} one room {v['one_room'][0]:.3f} homes {v['p_homes'][0]:.3f}")
    print(json.dumps({k: S[k] for k in ('embers', 'attack', 'repair_total', 'evac', 'evac_weakest') if k in S}, indent=0)[:6000])

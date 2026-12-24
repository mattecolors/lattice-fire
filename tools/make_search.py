"""Pack a recorded search for the page.   python3 tools/make_search.py results/attack_timber.csv [results/repair.json]"""
import csv, json, sys, os
R = list(csv.DictReader(open(sys.argv[1]))); f = lambda r: float(r['people'])
s = [r for r in R if r['kind'] == 'search']; q = [r for r in R if r['kind'] == 'random']; fs = [r for r in R if r['kind'] == 'search_fresh']; fr = [r for r in R if r['kind'] == 'random_fresh']
run = lambda L: [round(max(f(x) for x in L[:i + 1])) for i in range(len(L))]
def best(L):
    o, b = [], 0
    for r in L: b = max(b, f(r)); o.append(round(b))
    return o
w = max(fs, key=f); c = int(float(w['y'])) * 2680 + int(float(w['x']))
P = dict(t0=(float(w['t0']) - 6) * 3600, wind=float(w['wind']), dir_a=float(w['dir_a']), dir_b=float(w['dir_b']), t_change=(float(w['t_change']) - 6) * 3600, temp=float(w['temp']), rh=float(w['rh']))
words = json.load(open('tools/page_words.json')) if os.path.exists('tools/page_words.json') else {}
rep = json.load(open(sys.argv[2])) if len(sys.argv) > 2 else dict(cells=[], params={})
o = dict(each=3, seconds=16, trace=[[round(float(r['x'])), round(float(r['y'])), round(f(r))] for r in s], best=best(s), randomBest=best(q),
         worst=dict(cell=c, score=max(f(r) for r in s), fresh=f(w), params={**P, 'wall_fail': .1, 'fire_rated': 0, **words.get('worst_params', {})}, **{k: words.get('worst_' + k, '') for k in ('title', 'text', 'note')}),
         repair=dict(cells=rep['cells'], params=rep.get('params', {}), **{k: words.get('repair_' + k, '') for k in ('title', 'text', 'note')}), **{k: words.get(k, '') for k in ('title', 'text', 'source')})
json.dump(o, open('page/data/search.json', 'w'), separators=(',', ':')); print('search fresh', f(w), 'random fresh', max(map(f, fr)) if fr else None)

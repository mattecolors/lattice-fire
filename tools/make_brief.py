"""The two-page brief for the Future City team.   python3 tools/make_brief.py  -> docs/brief.html

Print it to docs/brief.pdf with tools/print.mjs. Numbers are read from results/summary.json.
"""

import json
import os

os.chdir(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
S = json.load(open("results/summary.json"))
marks = json.load(open("docs/weak_spots.json"))
A, B, W, E, F, M = (S[k] for k in ("ablation_outside", "ablation_inside", "walls_inside", "evac", "final", "melton"))
rep = S["repair_total"]


def say(n):
    if n < 10:
        return f"{n:.1f}".rstrip("0").rstrip(".")
    return f"{n:,.0f}" if n < 1000 else f"{round(n, -1):,.0f}"


def iv(v):
    lo, hi = (v["lo"], v["hi"]) if isinstance(v, dict) else v[1:]
    return f"{say(lo)} to {say(hi)}"


p = lambda d, k: d[k]["people"]
row = lambda name, v: f"<tr><td>{name}<td class=n>{say(v[0])}<td class=i>{iv(v)}"
out = "".join(
    row(n, p(A, k))
    for n, k in (
        ("Plan as drawn", "plan"),
        ("No farm belt", "no_farm_belt"),
        ("No rim stack", "no_rim_stack"),
        ("No 20 m lanes", "no_lanes"),
        ("No Shield Rim", "no_shield"),
        ("No rim stack or Shield Rim", "no_rim_no_shield"),
        ("No defences", "nothing"),
    )
)
inn = "".join(
    row(n, p(B, k))
    for n, k in (
        ("Fire-rated homes", "rated_homes"),
        ("Like Canberra's in 2003", "plan"),
        ("Timber", "timber_homes"),
        ("Timber, no 20 m lanes", "timber_no_lanes"),
    )
)
key = "".join(f"<li><b>{say(float(m['people'].replace(',', '')))}</b> people ({m['lo']} to {m['hi']}): {m['what']}." for m in marks)
G = S["embers_all"]
pct = lambda v: f"{v * 100:.0f}%"
claims = "".join(
    f"<li>{t}"
    for t in (
        f"<b>“Do embers get over the wall? Not tested.”</b> They do. On {pct(G['any'][0])} of bad days one crossed the ring road, and on {pct(G['started'][0])} one started a fire inside. {pct(G['beyond_700'])} of them flew over the whole 700 m rim.",
        f"<b>“63% never leave the first room”</b> with a tenth of the walls failing. Here it is {pct(W['w10']['one_room'][0])} with homes like Canberra's and {pct(W['t10']['one_room'][0])} with timber. The slide's test burned the whole room every time; here most fires die at a lane before they reach a wall.",
        f"<b>The Fire Rivers and bulkheads as the main compartments.</b> With the 20 m lanes in place, taking either out made no measurable difference to bushfires. The bulkheads do matter if homes are timber: {say(p(B, 'timber_no_bulkheads')[0])} people without them or the rivers, {say(p(B, 'timber_homes')[0])} with.",
        f"<b>The Melton story, one house lost.</b> In {M['as_drawn']['n']} runs of that day, {pct(1 - M['as_drawn']['any_home'])} lost no home. The average was the blocks of {say(M['as_drawn']['people'])} people and the worst was {say(M['as_drawn']['max'])}.",
        f"<b>The wind change as the dangerous moment.</b> Not for this city, in this model. Without it, losses from outside fires go from {say(S['change']['plan_change']['people'][0])} to {say(S['change']['plan_none']['people'][0])}. The change also brings cool, damp air.",
    )
)
html = f"""<!DOCTYPE html><html lang="en"><meta charset="utf-8"><title>Lattice City fire test: findings for the team</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Overpass:wght@400;600;700;800&display=swap">
<style>@page{{size:A4;margin:15mm 16mm}}*{{box-sizing:border-box}}body{{font:400 9.6pt/1.42 Overpass,Helvetica,Arial,sans-serif;color:#161615;margin:0 auto;max-width:178mm}}
h1{{font-size:23pt;line-height:1.06;font-weight:800;letter-spacing:-.02em;margin:0 0 3mm;max-width:150mm}}h2{{font-size:12.5pt;line-height:1.2;margin:5mm 0 1.5mm;font-weight:700}}p{{margin:0 0 2.2mm}}
.two{{display:grid;grid-template-columns:1fr 1fr;gap:0 8mm}}table{{border-collapse:collapse;width:100%;font-size:9pt}}td,th{{text-align:left;padding:.9mm 0;border-bottom:.2mm solid #d3d1cc;font-variant-numeric:tabular-nums}}th{{font-weight:600;border-color:#161615}}.n{{text-align:right;font-weight:600;padding-right:4mm}}.i{{color:#5c5b58;white-space:nowrap;text-align:right}}
.map{{display:grid;grid-template-columns:108mm 1fr;gap:7mm;align-items:start}}.map svg{{width:108mm;height:auto;display:block}}ol,ul{{margin:0;padding-left:5mm}}li{{margin:0 0 1.8mm}}.pg{{break-before:page}}.s{{color:#5c5b58;font-size:8.6pt}}</style>
<h1>The walls stop a bushfire. The homes behind them are the open question.</h1>
<p>The Lattice City plan was run through a fire and evacuation model: hundreds of bad days on each version of the plan, then a search for the worst fire. Below is what held, what did not, and what to change. "People" means people who live in blocks that burn, not deaths. Brackets are 95% intervals. A tenth of the green walls are left dry unless it says otherwise.</p>
<div class="two"><div><h2>A bushfire outside the ring</h2><table><tr><th>{A['plan']['n']} bad days, same for each row<th class=n>People<th class=i>95% interval{out}</table>
<p style="margin-top:2mm">The Shield Rim earns its place most. The rim stack in front of it looks idle until the Shield Rim is gone, then it is all that is left. Keep both.</p></div>
<div><h2>A fire on an ordinary block</h2><table><tr><th>{B['plan']['n']:,} random home blocks<th class=n>People<th class=i>95% interval{inn}</table>
<p style="margin-top:2mm">The plan gives concrete or BAL-40 to the rim, the river fronts and the outermost row. It never says what the other homes are built from, and that decides these numbers more than any wall does. The 20 m lane is the narrowest wall in the plan and does the most inside the city.</p></div></div>
<h2>Where it is weakest</h2>
<div class="map">{open('docs/weak_spots.svg').read()}<div><ol>{key}</ol><p style="margin-top:2mm">Red marks assume timber homes. Green bars are the ten extra walls. The search and plain random guessing tied, on blocks far apart, so there is no single weak spot to fix.</p><p>People caught before they could leave, in the six worst places: {say(E['delay0']['caught'][0])} with an instant warning, {say(E['delay60']['caught'][0])} if it takes an hour.</p></div></div>
<div class="pg"></div>
<h2>What to change, in order</h2>
<ol><li><b>Say what ordinary homes are built from, and make it fire-rated.</b> With no new walls, the worst fire falls from {say(F['timber-worst']['people'])} people to {say(F['rated-worst']['people'])}, and the worst then found anywhere was {say(max(F['rated-again']['people'], F['rated-again_random']['people']))}.
<li><b>Protect the 20 m lanes.</b> No sheds, bins, parked cars or timber fences. Without them a timber-home fire goes from {say(p(B, 'timber_homes')[0])} people to {say(p(B, 'timber_no_lanes')[0])}.
<li><b>Keep the Shield Rim and the rim stack.</b> Either one alone does far better than neither. Without both, {say(p(A, 'no_rim_no_shield')[0])} people per bushfire instead of {say(p(A, 'plan')[0])}.
<li><b>Make the first warning automatic.</b> Every ten minutes of waiting adds about eighty people caught. An hour adds {say(E['delay60']['caught'][0] - E['delay0']['caught'][0])}.
<li><b>Do not spend land on more green walls yet.</b> Ten of them, {rep['hectares']:.0f} hectares and the homes of about {say(rep['displaced'])} people, cut the worst fire to {say(F['timber_walls-worst']['people'])}. Then the search found another block at {say(F['timber_walls-again']['people'])}.</ol>
<h2>Where this disagrees with the slides</h2>
<ul>{claims}</ul>
<h2>What the model cannot tell you</h2>
<ul><li>How fire really passes between homes that have not been designed. That part is fitted to one suburb, Duffy in Canberra, 2003, and it is the biggest source of doubt in every number about fires inside the city.
<li>What crews, sprinklers or neighbours would do. There are none, except the roof drenchers the plan puts on the Shield Rim.
<li>Anything about wind between buildings. One wind blows over the whole map.
<li>Whether a wet green wall works at this size. The model assumes that mown, watered lawn does not carry fire. A tenth of it being dry is a guess.
<li>Whether people would do as they are told. Leaving times are a random delay averaging 40 minutes.</ul>
<p>Checked against Kilmore East in 2009, the model with embers reaches Strathewen at 15:26; the real front was reported there at 16:20. It burns 115,000 hectares by midnight against more than 100,000 reported. The ember numbers were tuned to that fire, so this is a fit and not a separate test.</p>
<p class="s">A student model. Not for real fire or evacuation decisions. Every number here comes from the CSV files in the repository's results folder; docs/MODEL.md lists the equations and their sources. The pages were laid out and checked by software and have not been reviewed by a fire engineer.</p></html>"""
open("docs/brief.html", "w").write(html)

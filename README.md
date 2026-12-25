# Lattice Fire

A wildfire and evacuation simulator for Lattice City, a planned city of 14 million people on the ground around Melbourne and Geelong. It runs in the browser in 3D. The same code runs thousands of fires in batch.

**Try it: [mattecolors.github.io/lattice-fire](https://mattecolors.github.io/lattice-fire/)**

**The walls stop a bushfire. A fire that starts in the suburbs is the harder problem, and how bad it gets depends on something the plan never says: what ordinary homes are built from.**

![The rim fire after the wind change](docs/still_change.jpg)

This is a student model. Do not use it for real fire or evacuation decisions.

## What it found

"People" always means people who live in blocks that burn, not deaths. Brackets are 95% intervals. A tenth of the green walls are dry and unmown unless it says otherwise.

**Bushfires from outside.** 800 random bad days, the same days for every layout:

| Layout | People per fire |
|---|---|
| Plan as drawn | 2.2 (1.1 to 3.4) |
| No farm belt | 5.8 (3.8 to 7.9) |
| No rim stack (400 m of road, crops and wet lawn) | 2.9 (1.5 to 4.7) |
| No 20 m lanes between blocks | 37 (18 to 58) |
| No Shield Rim (300 m of concrete homes) | 41 (29 to 55) |
| No rim stack and no Shield Rim | 2,990 (2,760 to 3,220) |
| No defences at all | 27,030 (25,000 to 28,970) |

The Shield Rim does the most by itself. The rim stack looks idle until the Shield Rim is gone; then it is all that is left. Taking out the Fire Rivers or the bulkheads made no difference to bushfires that this could measure.

**Fires that start on a random home block.** 4,000 fires each:

| Ordinary homes | People per fire |
|---|---|
| Fire-rated | 28 (27 to 29) |
| Like Canberra's in 2003 | 117 (113 to 121) |
| Timber, close together | 961 (925 to 998) |
| Timber, without the 20 m lanes | 15,740 (15,310 to 16,150) |

The 20 m lane is the narrowest wall in the plan and does the most inside the city.

**Hunting for the worst fire.** A search tried 1,728 fires, four runs each, and as many random ones ran beside it. On 100 new runs each, the worst the search found scored 3,270 (2,770 to 3,840) and the worst random fire scored 2,950 (2,460 to 3,470). The search did not beat guessing. Both ended on ordinary blocks inside the ring, far apart.

**Fixing it.** Ten new green walls, 212 hectares, cut the worst fire to 1,450 (1,100 to 1,850). Then the search went back in and found another block at 2,640 (2,270 to 3,030). Fire-rated homes cut the same fire to 93 (81 to 107), and the worst either search could then find anywhere was 181 (173 to 189). Homes like Canberra's in 2003 would give 376 (331 to 423).

**Warning time.** Over the six worst places found, timber homes, fires with no delay in the warning still catch 354 (325 to 380) people at home or in traffic. An hour's delay raises that to 836 (772 to 901).

![What each defence is worth](docs/fig_defences.svg)

More, including where this disagrees with the plan's own slides, is on the page under Findings.

## Does it match anything real?

| | Model | Reported |
|---|---|---|
| Kilmore East 2009, flame only, reaches Strathewen | 16:34 | 16:20 |
| With embers | 15:26 (80% of runs 14:35 to 16:08) | 16:20 |
| Burnt by midnight, with embers | 115,000 ha (88,000 to 152,000) | more than 100,000 ha |
| Farthest ember | 19 km (14 to 35) | 35 km |
| Duffy 2003: half of house losses within | 150 m | 145 m |
| Duffy 2003: 95% of house losses within | 400 m | 340 m |

With embers on, the model is about an hour early at Strathewen. The ember numbers and the house-to-house numbers were tuned to these two fires, so this is a fit and not an independent test. The flame-spread equations were not tuned. Against exact answers in uniform fuel, distance is within 1.7% and area within 7.5%.

## How it works

One C core: fire arrival times on 50 m cells, published Australian grass and forest spread equations, embers, houses, then smoke and an evacuation on the 800 m street grid. [docs/MODEL.md](docs/MODEL.md) has every equation, source and assumption. The browser runs it as WebAssembly and gives the same numbers as the batch runs, bit for bit.

## Limits

* How fire passes from house to house, and across a lane, is the weakest part. Two of its numbers are guesses fitted to one suburb. Moving the uncertain ember and house numbers two to three times either way never changed the order of the defences or of the kinds of home. It does move the sizes: if fire could never cross a 20 m lane, the timber figure would be 215; if it crossed four times as often, 7,400. The fire-rated figure stays between 27 and 31.
* One wind for the whole map, no fire crews, 400 m terrain.
* Homes inside a block are alike. Streets, traffic and people are averages over 800 m squares.
* The search assumes timber homes, which is the bad case.
* An early version ran every morning at the afternoon's peak temperature. That was found after the first held-out scoring, so all results were thrown away and rerun, with new held-out seeds. The history keeps both.
* The pictures were checked in a software renderer and judged by a model, not a person. One real machine tried so far, a laptop-class AMD Radeon in Chrome, runs it at about 60 frames a second.

## Run it

```
cd page && python3 -m http.server        # then open http://localhost:8000
make test                                # needs gcc, clang, node, python3 with numpy
sh tools/run_all.sh                      # every result again, about two hours on two cores, needs scipy too
```

`tools/figures.py` turns the CSVs in `results/` into the figures, `page/data/findings.json` and `docs/*.svg`. To try another city see [docs/FORMAT.md](docs/FORMAT.md).

## Licence

The code is MIT. The city plan and everything made from it belongs to the Future City team: see [LICENSE-CITY.md](LICENSE-CITY.md), which also lists third-party parts.

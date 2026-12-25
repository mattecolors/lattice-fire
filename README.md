# Lattice Fire

A wildfire and evacuation simulator for Lattice City, a planned city of 14 million people on the ground around Melbourne and Geelong. It runs in the browser in 3D. The same code runs thousands of fires in batch.

**The walls stop a bushfire. A fire that starts in the suburbs is the harder problem, and how bad it gets depends on something the plan never says: what ordinary homes are built from.**

![The rim fire after the wind change](docs/still_change.jpg)

This is a student model. Do not use it for real fire or evacuation decisions.

## What it found

"People" always means people who live in blocks that burn, not deaths. Brackets are 95% intervals. A tenth of the green walls are dry and unmown unless it says otherwise.

**Bushfires from outside.** @OUT_N@ random bad days, the same days for every layout:

| Layout | People per fire |
|---|---|
| Plan as drawn | @plan@ |
| No farm belt | @no_farm_belt@ |
| No rim stack (400 m of road, crops and wet lawn) | @no_rim_stack@ |
| No 20 m lanes between blocks | @no_lanes@ |
| No Shield Rim (300 m of concrete homes) | @no_shield@ |
| No rim stack and no Shield Rim | @no_rim_no_shield@ |
| No defences at all | @nothing@ |

The Shield Rim does the most by itself. The rim stack looks idle until the Shield Rim is gone; then it is all that is left. Taking out the Fire Rivers or the bulkheads made no difference to bushfires that this could measure.

**Fires that start on a random home block.** @IN_N@ fires each:

| Ordinary homes | People per fire |
|---|---|
| Fire-rated | @rated_homes@ |
| Like Canberra's in 2003 | @in_plan@ |
| Timber, close together | @timber_homes@ |
| Timber, without the 20 m lanes | @timber_no_lanes@ |

The 20 m lane is the narrowest wall in the plan and does the most inside the city.

**Hunting for the worst fire.** A search tried @SEARCH_N@ fires, and as many random ones ran beside it. On 100 new runs each, the worst the search found scored @timber-worst@ and the worst random fire scored @timber-random@. The search did not beat guessing. Both ended on ordinary blocks inside the ring, far apart.

**Fixing it.** Ten new green walls, @HA@ hectares, cut the worst fire to @timber_walls-worst@. Then the search went back in and found another block at @timber_walls-again@. Fire-rated homes cut the same fire to @rated-worst@, and the worst either search could then find anywhere was @rated-again_random@. Homes like Canberra's in 2003 would give @canberra-worst@.

**Warning time.** Over the six worst places found, timber homes, fires with no delay in the warning still catch @delay0@ people at home or in traffic. An hour's delay raises that to @delay60@.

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

* How fire passes from house to house, and across a lane, is the weakest part. Two of its numbers are guesses fitted to one suburb. @SENS@
* One wind for the whole map, no fire crews, 400 m terrain.
* Homes inside a block are alike. Streets, traffic and people are averages over 800 m squares.
* The search assumes timber homes, which is the bad case.
* An early version ran every morning at the afternoon's peak temperature. That was found after the first held-out scoring, so all results were thrown away and rerun, with new held-out seeds. The history keeps both.
* The pictures were checked in a software renderer and judged by a model, not a person. Frame rate on a real graphics card is untested.

## Run it

```
cd page && python3 -m http.server        # then open http://localhost:8000
make test                                # needs gcc, clang, node, python3 with numpy
sh tools/run_all.sh                      # every result again, about two hours on two cores
```

`tools/figures.py` turns the CSVs in `results/` into the figures, `page/data/findings.json` and `docs/*.svg`. To try another city see [docs/FORMAT.md](docs/FORMAT.md).

## Licence

The code is MIT. The city plan and everything made from it belongs to the Future City team: see [LICENSE-CITY.md](LICENSE-CITY.md), which also lists third-party parts.

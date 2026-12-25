#!/bin/sh
# Every result in results/, in order. About two and a half hours on two cores.
set -e; cd "$(dirname "$0")/.."; make -s all build/duffy build/kilmore build/analytic
build/analytic > results/analytic.csv; build/duffy > results/duffy.txt; build/kilmore 1 1 60 > results/kilmore.csv
python3 -u tools/attack.py results/attack_timber.csv seeds=4 base=wall_fail=.1/fire_rated=0 > results/attack_timber.log
python3 -u tools/repair.py results/attack_timber.csv results/repair base=wall_fail=.1/fire_rated=0 > results/repair.log
python3 -u tools/attack.py results/attack_walls.csv seeds=4 base=wall_fail=.1/fire_rated=0 seed0=300 rngseed=77 edits=results/repair.json > results/attack_walls.log
python3 -u tools/attack.py results/attack_rated.csv seeds=4 base=wall_fail=.1/fire_rated=.9 seed0=500 rngseed=78 > results/attack_rated.log
python3 -u tools/final_score.py > results/final.log      # held-out seeds: run once, after everything above is fixed
python3 -u tools/melton.py > results/melton.log
sh tools/experiments.sh 800
python3 -u tools/evac.py results/attack_timber.csv results/evac.csv
python3 tools/figures.py; python3 tools/make_search.py

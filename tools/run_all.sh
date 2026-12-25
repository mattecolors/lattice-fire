#!/bin/sh
# Every result in results/, in order. A bit under two hours on two cores. A step is skipped when its output is newer
# than the core, so the script can be stopped and started again.
set -e; cd "$(dirname "$0")/.."; make -s build/batch build/duffy build/kilmore build/analytic
fresh() { [ -s "$1" ] && [ "$1" -nt core/fire.c ] && [ "$1" -nt core/evac.c ]; }
say() { echo "$(date +%H:%M) $*"; }
fresh results/analytic.csv || build/analytic > results/analytic.csv
fresh results/duffy.txt || build/duffy > results/duffy.txt
fresh results/kilmore.csv || build/kilmore 1 1 60 > results/kilmore.csv
T=base=wall_fail=.1/fire_rated=0
fresh results/attack_timber.csv || { say timber search; python3 -u tools/attack.py results/attack_timber.csv seeds=4 $T > results/attack_timber.log; }
fresh results/repair.json || { say repair; python3 -u tools/repair.py results/attack_timber.csv results/repair $T > results/repair.log; }
fresh results/attack_walls.csv || { say search again, new walls; python3 -u tools/attack.py results/attack_walls.csv seeds=4 $T seed0=300 rngseed=77 edits=results/repair.json > results/attack_walls.log; }
fresh results/attack_rated.csv || { say search again, fire-rated; python3 -u tools/attack.py results/attack_rated.csv seeds=4 base=wall_fail=.1/fire_rated=.9 seed0=500 rngseed=78 > results/attack_rated.log; }
# held-out seeds: once, after everything above is fixed
[ -z "$BEFORE_FINAL" ] || sh -c "$BEFORE_FINAL"
fresh results/final.json || { say held-out scores; python3 -u tools/final_score.py > results/final.log; }
fresh results/melton.csv || { say Melton; python3 -u tools/melton.py > results/melton.log; }
say experiments; sh tools/experiments.sh 800
fresh results/evac.csv || { say warning times; python3 -u tools/evac.py results/attack_timber.csv results/evac.csv; }
say done

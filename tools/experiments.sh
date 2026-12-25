#!/bin/sh
# Every experiment behind the figures and the README. Fixed seeds. About 40 minutes on two cores.
#   sh tools/experiments.sh [days]     days = random fires per layout (default 1000)
cd "$(dirname "$0")/.." && make -s build/batch && N=${1:-1000}; H=$((N / 2)); B=build/batch
# fires that start inside the ring stay small and cost little, so those runs use five times as many
# finished files newer than the core are kept, so the script can be stopped and restarted
fresh() { [ -s "$1" ] && [ "$1" -nt core/fire.c ] && [ "$1" -nt core/evac.c ]; }
two() { out=$1; mode=$2; shift 2; fresh results/$out && return; k=1; [ $mode = inside ] && k=5; h=$((H * k)); n=$((N * k)); $B data $mode 0 $h "$@" > /tmp/lf_a.csv & $B data $mode $h $n "$@" > /tmp/lf_b.csv; wait; sed 1d /tmp/lf_b.csv >> /tmp/lf_a.csv; mv /tmp/lf_a.csv results/$out; echo "$out $(wc -l < results/$out)"; }
F=wall_fail=.1
# 2. ablation, fires starting in the bush on random bad days; 0x1fe = everything
two ablation_outside.csv random plan:$F no_farm_belt:$F/remove=192 no_rim_stack:$F/remove=2 no_shield:$F/remove=4 no_rim_no_shield:$F/remove=6 no_belt_no_rim_no_shield:$F/remove=198 no_rivers:$F/remove=8 no_bulkheads:$F/remove=16 no_reserve_rings:$F/remove=32 no_lanes:$F/remove=256 no_walls_inside:$F/remove=280 nothing:remove=510 timber_plan:$F/fire_rated=0 timber_no_shield:$F/fire_rated=0/remove=4
#    the same layouts with a fire that starts on a random home block
two ablation_inside.csv inside plan:$F no_rivers:$F/remove=8 no_bulkheads:$F/remove=16 no_lanes:$F/remove=256 no_walls_inside:$F/remove=280 timber_homes:$F/fire_rated=0 rated_homes:$F/fire_rated=.9 timber_no_lanes:$F/fire_rated=0/remove=256 timber_no_bulkheads:$F/fire_rated=0/remove=24
# 3. wall failure
two walls_inside.csv inside w0:wall_fail=0 w2:wall_fail=.02 w5:wall_fail=.05 w10:wall_fail=.1 w15:wall_fail=.15 w20:wall_fail=.2 w30:wall_fail=.3 t0:wall_fail=0/fire_rated=0 t10:wall_fail=.1/fire_rated=0 t30:wall_fail=.3/fire_rated=0
two walls_outside.csv random w0:wall_fail=0 w5:wall_fail=.05 w10:wall_fail=.1 w20:wall_fail=.2 w30:wall_fail=.3
# 4. the wind change
two change.csv random plan_change:$F plan_none:$F/t_change=90000 bare_change:remove=510 bare_none:remove=510/t_change=90000
# 1. embers past each kind of rim
fresh results/embers.csv || { $B data embers 0 $H $F > /tmp/lf_a.csv & $B data embers $H $N $F > /tmp/lf_b.csv; wait; { echo day,source_fuel,rim,past_m,flew_m,hit,started; cat /tmp/lf_a.csv /tmp/lf_b.csv | grep '^[0-9]'; } > results/embers.csv; }
# 6. sensitivity: does the ranking of the defences survive the least certain numbers?
M=$((N * 2 / 5)); keep=$N; N=$M; H=$((N / 2)); set --
for s in emberN_third:ember_n=.333 emberN_triple:ember_n=3 emberD_half:ember_d=.5 emberD_double:ember_d=2 catch_half:house_catch=.05 catch_triple:house_catch=.3 throw_half:house_embers=.25 throw_triple:house_embers=1.5 jump_none:lane_jump=0 jump_quad:lane_jump=.2; do t=${s%%:*}; v=${s#*:}
  set -- "$@" $t-plan:$F/$v $t-no_belt:$F/$v/remove=192 $t-no_shield:$F/$v/remove=4 $t-no_rim_no_shield:$F/$v/remove=6; done
two sensitivity_outside.csv random "$@"; N=$keep; H=$((N / 2)); set --
for s in base:evac=0 emberN_third:ember_n=.333 emberN_triple:ember_n=3 catch_half:house_catch=.05 catch_triple:house_catch=.3 throw_half:house_embers=.25 throw_triple:house_embers=1.5 jump_none:lane_jump=0 jump_quad:lane_jump=.2; do t=${s%%:*}; v=${s#*:}; set -- "$@" $t-canberra:$F/$v $t-timber:$F/$v/fire_rated=0 $t-rated:$F/$v/fire_rated=.9; done
two sensitivity_inside.csv inside "$@"

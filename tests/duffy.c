/* A forest front reaching ordinary suburbs, weather like Canberra on 18 January 2003. Compare how far in houses burn
   with Duffy (Chen & McAneney; 206 houses: half within 145 m, 95% within 340 m, no house closer than 37 m). */
#include "../core/fire.h"
#include <stdio.h>
#include <stdlib.h>
int main(int argc, char **argv) {
  int w = 240, h = 200, edge = 100;
  fire_alloc(w, h, 50);
  long hist[100] = {0}, tot = 0;
  int runs = 400;
  static int line[240];
  for (int c = 0; c < w * h; c++) {
    L_fuel[c] = c / w < edge ? FOREST : HOMES;
    L_city[c] = c / w >= edge;
  }
  for (int i = 0; i < w; i++) line[i] = 40 * w + i;
  for (int r = 0; r < runs; r++) {
    Params p;
    fire_defaults(&p);
    if (argc > 1) p.house_catch = atof(argv[1]);
    if (argc > 2) p.house_embers = atof(argv[2]);
    if (argc > 3) p.lane_jump = atof(argv[3]);
    p.seed = r + 1;
    p.dir_a = 0;
    p.wind = 45;
    p.temp = 38;
    p.rh = 8;
    p.t_change = 1e8;
    p.t0 = 8 * 3600;
    p.t_end = 12 * 3600;
    plan_dirty = 1;
    fire_plan(&p);
    fire_weather(&p);
    Result R;
    fire_run(&p, line, w, &R);
    for (int c = 0; c < w * h; c++)
      if (L_city[c] && arr[c] < NEVER && c % w >= 40 && c % w < 200) {
        hist[c / w - edge]++;
        tot++;
      }
  }
  printf("home cells burnt per km of edge %.1f\n", tot / (runs * 8.));
  long a = 0;
  float q[4] = {.5, .8, .9, .95};
  int k = 0, tgt[4] = {145, 238, 305, 340};
  for (int i = 0; i < 100; i++) {
    a += hist[i];
    while (k < 4 && a >= q[k] * tot) {
      printf("%2.0f%% of losses within %d m (Duffy %d)\n", q[k] * 100, i * 50 + 50, tgt[k]);
      k++;
    }
  }
}

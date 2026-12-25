/* Kilmore East, 7 February 2009, on a simplified strip of country, 100 random days inside the reported weather.
   Also an "ordinary" forest fire, to compare spotting with the 338 fires mapped by Storey et al. (2020).
   Published targets are listed with sources in docs/MODEL.md. Usage: kilmore [ember_n ember_d]  -> CSV on stdout */
#include "../core/fire.h"
#include <stdio.h>
#include <stdlib.h>
#include <math.h>

static float u01(unsigned *s) {
  *s = *s * 1664525u + 1013904223u;
  return (*s >> 8) / 16777216.f;
}
int main(int argc, char **argv) {
  float en = argc > 1 ? atof(argv[1]) : 1, ed = argc > 2 ? atof(argv[2]) : 1;
  int runs = argc > 3 ? atoi(argv[3]) : 100;
  int w = 2000, h = 1900, ox = 300, oy = 300;
  fire_alloc(w, h, 50);
  unsigned s = 42;
  puts("case,run,wind,change_h,arrive_39km_h,run_km_at_change,area_change_ha,area_midnight_ha,farthest_spot_km,spots_"
       "gt500m,main_ros_kmh");
  for (int spot = 1; spot >= 0; spot--)
    for (int r = 0; r < (spot ? runs : 10); r++) {
      /* paddocks and bush mixed for 11 km, forest to 33 km, then mixed again, measured along the south-east run */
      for (int y = 0; y < h; y++)
        for (int x = 0; x < w; x++) {
          float d = ((x - ox) + (y - oy)) * .7071f * .05f;
          unsigned q = (x / 16 * 73856093u) ^ (y / 16 * 19349663u);
          q ^= q >> 13;
          q *= 1274126177u;
          int mixd = (q >> 16) % 100;
          L_fuel[y * w + x] = d < 11   ? (mixd < 40 ? FOREST : GRAZED)
                              : d < 33 ? (mixd < 92 ? FOREST : GRAZED)
                                       : (mixd < 55 ? FOREST : GRAZED);
        }
      Params p;
      fire_defaults(&p);
      p.seed = r + 1;
      p.t0 = 5.78f * 3600;
      p.t_end = 18 * 3600;
      p.wind = 50 + 15 * u01(&s);
      p.t_change = (11.5f + u01(&s)) * 3600;
      p.temp = 43 + 2 * u01(&s);
      p.rh = 6 + 4 * u01(&s);
      p.dir_a = 315;
      p.dir_b = 225;
      p.ember_n = spot ? en : 0;
      p.ember_d = ed;
      plan_dirty = 1;
      fire_plan(&p);
      fire_weather(&p);
      int c0 = oy * w + ox;
      Result R;
      fire_run(&p, &c0, 1, &R);
      float t39 = NEVER, run = 0, a1 = 0, a2 = 0;
      for (int c = 0; c < w * h; c++)
        if (arr[c] < NEVER) {
          float dx = c % w - ox, dy = c / w - oy, al = (dx + dy) * .7071f * .05f, ac = fabsf(dx - dy) * .7071f * .05f;
          a2 += .25f;
          if (arr[c] < p.t_change) {
            a1 += .25f;
            if (al > run && ac < 8) run = al;
          }
          if (al > 39.5f && ac < 4 && arr[c] < t39) t39 = arr[c];
        }
      printf("%s,%d,%.1f,%.2f,%.2f,%.1f,%.0f,%.0f,%.1f,,%.2f\n", spot ? "kilmore" : "kilmore_no_embers", r + 1, p.wind,
             6 + p.t_change / 3600, t39 < NEVER ? 6 + t39 / 3600 : -1, run, a1, a2, R.farthest_ember / 1000,
             t39 < NEVER ? 39.5f / ((t39 - p.t0) / 3600) : 0);
    }
  for (int c = 0; c < w * h; c++) L_fuel[c] = FOREST;
  for (int r = 0; r < runs; r++) {
    Params p;
    fire_defaults(&p);
    p.seed = 1000 + r;
    p.t0 = 6 * 3600;
    p.wind = 15 + 15 * u01(&s);
    p.t_change = 1e8;
    p.temp = 24 + 10 * u01(&s);
    p.rh = 15 + 25 * u01(&s);
    p.ember_n = en;
    p.ember_d = ed;
    float hrs = 2 + 6 * u01(&s);
    p.t_end = p.t0 + hrs * 3600;
    plan_dirty = 1;
    fire_plan(&p);
    fire_weather(&p);
    int c0 = 700 * w + 700;
    Result R;
    fire_run(&p, &c0, 1, &R);
    float a = 0;
    for (int c = 0; c < w * h; c++)
      if (arr[c] < NEVER) a += .25f;
    /* a spot counts if it is still at least 500 m from ground burnt by flame from the main fire: use embers landed in
     * the last hour */
    int n = 0;
    float far = 0;
    for (int i = 0; i < nelog; i++)
      if (elog[i].lit) {
        float dx = elog[i].from % w - elog[i].to % w, dy = elog[i].from / w - elog[i].to / w, d = hypotf(dx, dy) * .05f;
        if (elog[i].t1 > p.t_end - 3600 && elog[i].t1 < p.t_end) {
          if (d > .5f) n++;
          if (d > far) far = d;
        }
      }
    printf("ordinary,%d,%.1f,,,,,%.0f,%.2f,%d,\n", r + 1, p.wind, a, far, n);
  }
}

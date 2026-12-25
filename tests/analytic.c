/* Core against closed-form answers in uniform fuel: no-wind circle, wind-driven ellipse at seven angles, three cell
 * sizes. */
#include "../core/fire.h"
#include <stdio.h>
#include <math.h>
#include <time.h>
int main(void) {
  float cells[3] = {50, 25, 100};
  int bad = 0;
  puts("cell_m,fuel,wind_kmh,angle_deg,head_ratio,area_ratio,width_ratio,cells,seconds");
  for (int ci = 0; ci < 3; ci++) {
    int n = ci == 2 ? 700 : ci == 1 ? 2400 : 1200;
    fire_alloc(n, n, cells[ci]);
    for (int fu = 0; fu < 2; fu++)
      for (int i = 0; i < 8; i++) {
        float ang[8] = {0, 10, 22.5, 30, 45, 315, 337.5, 0};
        Params p;
        fire_defaults(&p);
        p.wind = i == 7 ? 0 : 45;
        p.t_change = 1e8;
        p.ember_n = 0;
        p.house_embers = 0;
        p.dir_a = ang[i] + 180;
        int f = fu ? GRASS : FOREST;
        for (int c = 0; c < n * n; c++) L_fuel[c] = f;
        plan_dirty = 1;
        fire_plan(&p);
        fire_weather(&p);
        for (int k = 0; k < NSTEP; k++)
          if (k != 50)
            for (int g = 0; g < NFUEL; g++) {
              headR[k][g] = headR[50][g];
              ecc[k][g] = ecc[50][g];
            }
        float R = headR[50][f], e = ecc[50][f], T = (i == 7 ? 6000 : 20000) / R, Rb = R * (1 - e) / (1 + e);
        p.t0 = 3600;
        p.t_end = 3600 + T;
        float a = ang[i] * M_PI / 180, off = i == 7 ? 0 : .35f * n * 1.0f;
        int sx = n / 2 - (int)(sin(a) * off * .8), sy = n / 2 + (int)(cos(a) * off * .8), s = sy * n + sx;
        Result r;
        clock_t t0 = clock();
        fire_run(&p, &s, 1, &r);
        double sec = (double)(clock() - t0) / CLOCKS_PER_SEC, hd = 0, area = 0, wid = 0;
        for (int c = 0; c < n * n; c++)
          if (arr[c] < NEVER) {
            double dx = (c % n - sx) * cells[ci], dy = (c / n - sy) * cells[ci], al = dx * sin(a) - dy * cos(a),
                   ac = dx * cos(a) + dy * sin(a);
            if (al > hd) hd = al;
            if (fabs(ac) > wid) wid = fabs(ac);
            area++;
          }
        double m = area;
        area *= cells[ci] * cells[ci];
        double A = (R + Rb) / 2 * T, B = A * sqrt(1 - e * e);
        double h1 = hd / (R * T), a1 = area / (M_PI * A * B);
        if (ci == 0 && (fabs(h1 - 1) > .06 || fabs(a1 - 1) > .15)) bad++;
        printf("%g,%s,%g,%g,%.3f,%.3f,%.3f,%.0f,%.2f\n", cells[ci], fu ? "grass" : "forest", p.wind, ang[i], h1, a1,
               wid / B, m, sec);
      }
  }
  fprintf(stderr, bad ? "FAIL: %d cases off at 50 m\n" : "analytic checks pass\n", bad);
  return bad > 0;
}

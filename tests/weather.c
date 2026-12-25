/* The day has the right shape, and our maths matches the C library's. */
#include <stdio.h>
#include <math.h>
#undef M_PI
#include "../core/mathx.h"
#include "../core/fire.h"
static int bad;
static void near(const char *what, double got, double want, double tol) {
  int ok = fabs(got - want) <= tol;
  bad += !ok;
  printf("%-34s %8.3f  want %8.3f  %s\n", what, got, want, ok ? "ok" : "WRONG");
}
int main(void) {
  Params p;
  fire_defaults(&p);
  p.temp = 46;
  p.rh = 6;
  p.wind = 60;
  p.t_change = 12 * 3600;
  fire_weather(&p);
  int six = 0, noon = 6 * 6, three = 9 * 6, after = 12 * 6 + 4;
  near("temperature at 06:05", wxT[six], 24 + 22 * exp(-pow((6 + 1 / 12. - 15) / 5.2, 2)), .01);
  near("temperature at 12:05", wxT[noon], 24 + 22 * exp(-pow((12 + 1 / 12. - 15) / 5.2, 2)), .01);
  near("temperature at 15:05", wxT[three], 46, .05);
  near("humidity at 06:05", wxH[six], 6 + 39 * (1 - exp(-pow((6 + 1 / 12. - 15) / 5.2, 2))) * .8, .01);
  near("wind at 15:05", wxU[three], 60, .01);
  near("direction before the change", wxD[three], 315, 0);
  near("direction after the change", wxD[after], 225, 0);
  double worst = 0;
  for (double x = -20; x < 20; x += .0137) {
    worst = fmax(worst, fabs(x_exp(x) / exp(x) - 1));
    worst = fmax(worst, fabs(x_sin(x) - sin(x)));
    if (x > 0) worst = fmax(worst, fabs(x_log(x) - log(x)));
    if (fabs(x) <= .5) worst = fmax(worst, fabs(x_atan(x) - atan(x)));
  }
  near("exp, log, sin, atan: worst error", worst, 0, 1e-8);
  return bad > 0;
}

/* Our own exp, log, pow, sin, cos, atan. The browser build has no C library, and using one implementation everywhere
   (with contraction off) makes the native and WebAssembly cores agree bit for bit, so a fire found in a batch run
   replays exactly on the page. Accurate to about 1e-9 relative, far finer than the float32 results need. */
#ifndef MATHX_H
#define MATHX_H
#include <stdint.h>
static inline double x_exp(double x) {
  if (x < -700) return 0;
  if (x > 700) x = 700;
  double k = __builtin_floor(x * 1.4426950408889634 + .5), r = x - k * .6931471805599453, t = 1, s = 1;
  for (int i = 1; i < 12; i++) {
    t *= r / i;
    s += t;
  }
  union {
    uint64_t u;
    double d;
  } v = {(uint64_t)((int64_t)k + 1023) << 52};
  return s * v.d;
}
static inline double x_log(double x) {
  union {
    double d;
    uint64_t u;
  } v = {x};
  int e = (int)(v.u >> 52 & 2047) - 1023;
  v.u = (v.u & 0xfffffffffffffULL) | 0x3ff0000000000000ULL;
  double m = v.d;
  if (m > 1.4142135623730951) {
    m *= .5;
    e++;
  }
  double s = (m - 1) / (m + 1), q = s * s, t = s, r = 0;
  for (int i = 1; i < 20; i += 2) {
    r += t / i;
    t *= q;
  }
  return 2 * r + e * .6931471805599453;
}
static inline double x_sin(double x) {
  x -= __builtin_floor(x * .15915494309189535 + .5) * 6.283185307179586;
  if (x > 1.5707963267948966) x = 3.141592653589793 - x;
  if (x < -1.5707963267948966) x = -3.141592653589793 - x;
  double q = x * x, t = x, s = x;
  for (int i = 1; i < 9; i++) {
    t *= -q / ((2 * i) * (2 * i + 1));
    s += t;
  }
  return s;
}
static inline double x_atan(double x) {
  double q = x * x, t = x, s = 0;
  for (int i = 0; i < 30; i++) {
    s += t / (2 * i + 1);
    t *= -q;
  }
  return s;
} /* |x| <= 0.5 only */
#define expf(x) ((float)x_exp(x))
#define logf(x) ((float)x_log(x))
/* for a >= 0 only: a negative base gives 0 */
#define powf(a, b) ((a) <= 0 ? 0.f : (float)x_exp((b) * x_log(a)))
#define sinf(x) ((float)x_sin(x))
#define cosf(x) ((float)x_sin((x) + 1.5707963267948966))
#define atanf(x) ((float)x_atan(x))
#define sqrtf __builtin_sqrtf
#define fabsf __builtin_fabsf
#define floorf __builtin_floorf
static inline float x_min(float a, float b) { return a < b ? a : b; }
static inline float x_max(float a, float b) { return a > b ? a : b; }
#define fminf x_min
#define fmaxf x_max
#define roundi(x) ((int)__builtin_floorf((x) + .5f))
#define M_PI 3.14159265358979
#endif

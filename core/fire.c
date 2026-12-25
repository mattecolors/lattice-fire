/* Fire spread by arrival time. One event queue holds the active front; everything else is untouched.
   Rates of spread, moisture, ember and house models are published ones; see docs/MODEL.md for sources. */
#include "fire.h"
#include "mathx.h"
#ifdef __wasm__
void *malloc(unsigned long);
void *calloc(unsigned long, unsigned long);
void *realloc(void *, unsigned long);
#define memset __builtin_memset
#define memcpy __builtin_memcpy
int memcmp(const void *, const void *, unsigned long);
static inline int abs(int a) { return a < 0 ? -a : a; }
#else
#include <stdlib.h>
#include <string.h>
#endif

int W, H;
float CELL;
#define RAY 40
float *arr;
uint8_t *eff, *how;
static int *par;
static uint8_t *uni_r;
int plan_dirty = 1; /* set after editing the fuel layers by hand */
int *touched, ntouched;
static int *order;
float homes_in[EN_W * EN_H];
uint8_t *L_fuel, *L_alt, *L_part, *L_city;
uint16_t *L_seg, *L_room;
uint8_t *L_edge;
float wxU[NSTEP], wxD[NSTEP], wxT[NSTEP], wxH[NSTEP];
float headR[NSTEP][NFUEL], ecc[NSTEP][NFUEL], wux[NSTEP], wuy[NSTEP], pign[NSTEP];
static float *gx, *gy;
static int ew, eh;
Ember *elog;
int nelog, elog_cap;

/* fuel burnt by the front, kg/m2 */
static const float LOAD[NFUEL] = {[FOREST] = 1.85f, [GRASS] = .45f,  [GRAZED] = .25f, [SALTBUSH] = .10f,
                                  [CROP] = .30f,    [THINNED] = .8f, [HEATH] = 1.2f};
/* how readily an ember starts a fire, next to dry forest litter */
static const float CATCH[NFUEL] = {[FOREST] = 1,     [GRASS] = 1,  [GRAZED] = .5f,  [GREEN] = .01f,
                                   [SALTBUSH] = .1f, [CROP] = .3f, [THINNED] = .7f, [HEATH] = 1};

/* random numbers are a pure function of seed and cell, so two versions of the city see the same luck */
static inline uint32_t mix(uint32_t x) {
  x ^= x >> 16;
  x *= 0x7feb352dU;
  x ^= x >> 15;
  x *= 0x846ca68bU;
  return x ^ (x >> 16);
}
typedef struct {
  uint32_t s;
} Rng;
static inline float uni(Rng *r) {
  r->s += 0x9e3779b9U;
  return (mix(r->s) >> 8) * (1.f / 16777216.f);
}
static inline float gauss(Rng *r) {
  float u = uni(r), v = uni(r);
  return sqrtf(-2.f * logf(u + 1e-9f)) * cosf(6.2831853f * v);
}
static int poisson(Rng *r, float l) {
  float L = expf(-l), p = 1;
  int k = 0;
  do {
    k++;
    p *= uni(r);
  } while (p > L && k < 200);
  return k - 1;
}

/* 4-ary heap of (time, cell) */
typedef struct {
  float t;
  uint32_t c;
} Ev;
static Ev *hp;
static int hn, hcap, lost;
static void push(float t, uint32_t c) {
  if (hn >= hcap) {
    lost++;
    return;
  }
  int i = hn++;
  while (i) {
    int p = (i - 1) >> 2;
    if (hp[p].t <= t) break;
    hp[i] = hp[p];
    i = p;
  }
  hp[i].t = t;
  hp[i].c = c;
}
static Ev pop(void) {
  Ev r = hp[0], x = hp[--hn];
  int i = 0;
  for (;;) {
    int b = i * 4 + 1;
    if (b >= hn) break;
    int e = b + 4 < hn ? b + 4 : hn;
    for (int k = b + 1; k < e; k++)
      if (hp[k].t < hp[b].t) b = k;
    if (hp[b].t >= x.t) break;
    hp[i] = hp[b];
    i = b;
  }
  hp[i] = x;
  return r;
}

void fire_alloc(int w, int h, float cell) {
  W = w;
  H = h;
  CELL = cell;
  plan_dirty = 1;
  size_t n = (size_t)w * h;
  arr = malloc(n * 4);
  eff = malloc(n);
  how = calloc(n, 1);
  par = malloc(n * 4);
  uni_r = malloc(n);
  touched = malloc(n * 4);
  order = malloc(n * 4);
  ntouched = 0;
  for (size_t i = 0; i < n; i++) arr[i] = NEVER;
  L_fuel = calloc(n, 1);
  L_alt = calloc(n, 1);
  L_part = calloc(n, 1);
  L_city = calloc(n, 1);
  L_edge = calloc(n, 1);
  L_seg = calloc(n, 2);
  L_room = calloc(n, 2);
  hcap = 2000000;
  hp = malloc((size_t)hcap * sizeof(Ev));
  elog_cap = 400000;
  elog = malloc(elog_cap * sizeof(Ember));
}
void fire_terrain(const int16_t *e, int w, int h) {
  ew = w;
  eh = h;
  gx = realloc(gx, w * h * 4);
  gy = realloc(gy, w * h * 4);
  float sx = W * CELL / w, sy = H * CELL / h;
  for (int j = 0; j < h; j++)
    for (int i = 0; i < w; i++) {
      int l = i ? i - 1 : 0, r = i < w - 1 ? i + 1 : i, u = j ? j - 1 : 0, d = j < h - 1 ? j + 1 : j;
      gx[j * w + i] = (e[j * w + r] - e[j * w + l]) / (sx * (r - l));
      gy[j * w + i] = (e[d * w + i] - e[u * w + i]) / (sy * (d - u));
    }
}

void fire_defaults(Params *p) {
  memset(p, 0, sizeof *p);
  p->seed = 1;
  p->t0 = 6 * 3600;
  p->t_end = 18 * 3600;
  p->wind = 55;
  p->dir_a = 315;
  p->dir_b = 225;
  p->t_change = 11.5f * 3600;
  p->temp = 44;
  p->rh = 7;
  p->ember_n = 1;
  p->ember_d = 1;
  p->house_catch = .10f;
  p->house_embers = .5f;
  p->fire_rated = .5f;
  p->warn_km = 5;
  p->warn_delay = 10;
  p->drive = .5f;
  p->depart_min = 40;
  p->lane_cap = 7000;
  p->shield_catch = .001f;
  p->lane_jump = .05f;
  p->evac = 1;
}

/* A Black Saturday shaped day scaled to the chosen peak values. The clock starts at 06:00. */
void fire_weather(const Params *p) {
  for (int k = 0; k < NSTEP; k++) {
    float t = (k + .5f) * DTW, hr = 6 + t / 3600, U, D, T, R;
    float off = (hr - 15) / 5.2f, warm = expf(-off * off);
    T = 24 + (p->temp - 24) * warm;
    R = p->rh + (45 - p->rh) * (1 - warm) * .8f;
    float ramp = (hr - 7) / 5;
    ramp = ramp < 0 ? 0 : ramp > 1 ? 1 : ramp;
    U = p->wind * (.55f + .45f * ramp);
    D = p->dir_a;
    if (hr > 18) U *= fmaxf(.5f, 1 - (hr - 18) * .08f);
    float s = t - p->t_change;
    if (s > 0) {
      D = p->dir_b;
      T -= fminf(15, s / 60);
      if (T < 18) T = 18;
      R += fminf(30, s / 45); /* 15 C drop in 15 min, as observed in 2009 */
      U = p->wind * .9f * fmaxf(.35f, 1 - s / 3600 * .11f);
    }
    if (R > 95) R = 95;
    wxU[k] = U;
    wxD[k] = D;
    wxT[k] = T;
    wxH[k] = R;
    float a = (D + 180) * (float)M_PI / 180;
    wux[k] = sinf(a);
    wuy[k] = -cosf(a); /* grid y runs south */

    /* fuel moisture: grass (McArthur 1966), forest litter (Vesta: noon to 17:00, other daylight, night) */
    float mg = 9.58f - .205f * T + .138f * R;
    if (mg < 2) mg = 2;
    float mf = hr >= 12 && hr < 17  ? 2.76f + .124f * R - .0187f * T
               : hr >= 9 && hr < 20 ? 3.60f + .169f * R - .045f * T
                                    : 3.08f + .198f * R - .0483f * T;
    if (mf < 2) mf = 2;
    float phg = mg <= 12 ? expf(-.108f * mg) : U <= 10 ? .684f - .0342f * mg : .547f - .0228f * mg;
    if (phg < 0) phg = 0;
    float phf =
        mf <= 4.1f ? 1
        : mf > 24 ? 0
                  : .9082f + .1206f * mf - .03106f * mf * mf + .001853f * mf * mf * mf - .00003467f * mf * mf * mf * mf;
    float x5 = powf(U > 5 ? U - 5 : 0, .844f);
#define CURE(c) (1.036f / (1 + 103.989f * expf(-.0996f * ((c) - 20))))
    float nat = (U > 5 ? 1.4f + .838f * x5 : .054f + .269f * U) * phg,
          cut = (U > 5 ? 1.1f + .715f * x5 : .054f + .209f * U) * phg,
          eat = (U > 5 ? .55f + .3575f * x5 : .027f + .1045f * U) * phg;
    float *h = headR[k], *e = ecc[k];
    memset(h, 0, sizeof headR[k]);
    h[GRASS] = nat * CURE(100);
    h[GRAZED] = cut * CURE(100);
    h[SALTBUSH] = eat * CURE(80);
    h[CROP] = cut * CURE(55);
    /* Vesta Mk 2 (Cruz et al. 2022): fuel load Ws t/ha, understorey height hu m, wind reduction to 2 m */
    for (int q = 0; q < 2; q++) {
      float Ws = q ? 8 : 20, hu = q ? .3f : 1.f, U2 = U / (q ? 2.5f : 3.f);
      float r1 = U2 > 2 ? (.03f + .05024f * powf(U2 - 1, .92628f) * powf(Ws / 10, .79928f)) * phf : .03f * phf;
      float r2 = .19591f * powf(U2, .8257f) * powf(Ws / 10, .4672f) * powf(hu, .495f) * phf,
            r3 = .05235f * powf(U, 1.19128f) * phf;
      float p2 = 1 / (1 + expf(23.9315f - 1.7033f * U2 - 12.0822f * phf - .95236f * Ws)), R12 = r1 * (1 - p2) + r2 * p2;
      float p3 = r2 < .3f ? 0 : 1 / (1 + expf(32.3074f - .2951f * U - 26.8734f * phf));
      h[q ? THINNED : FOREST] = p2 < .5f ? R12 : R12 * (1 - p3) + r3 * p3;
    }
    h[HEATH] = h[THINNED]; /* shortcut: no heath model; this map has 2 km2 of heath, add one if yours has more */
    float lbg = U < 5 ? 1 : 1.1f * powf(U, .464f), lbf = 1 + 8.729f * powf(1 - expf(-.030f * U), 2.155f);
    for (int f = 0; f < NFUEL; f++) {
      float lb = f == FOREST || f == THINNED || f == HEATH ? lbf : lbg;
      e[f] = sqrtf(1 - 1 / (lb * lb));
      h[f] /= 3.6f;
    }
    /* Hamada: minutes to pass from one house to the next, downwind and upwind; V in m/s */
    for (int q = 0; q < 2; q++) {
      float V = U / 3.6f, a0 = 12, d = q ? 14 : 5, f = p->fire_rated;
      float Td =
          ((1 - f) * (3 + .375f * a0 + 8 * d / (25 + 2.5f * V)) + f * (5 + .625f * a0 + 16 * d / (25 + 2.5f * V))) /
          (1.6f * (1 + .1f * V + .007f * V * V));
      float Tu = ((1 - f) * (3 + .375f * a0 + 8 * d / (5 + .2f * V)) + f * (5 + .625f * a0 + 16 * d / (5 + .2f * V))) /
                 (1 + .002f * V * V);
      float vd = (a0 + d) / Td / 60, vu = (a0 + d) / Tu / 60;
      int g = q ? GARDEN : HOMES;
      h[g] = vd;
      e[g] = (vd - vu) / (vd + vu);
    }
    /* Schroeder 1969: chance a firebrand ignites fine fuel */
    float m = mf / 100, Q = 144.5f - .266f * T - .00058f * T * T - T * m + 18.54f * (1 - expf(-15.1f * m)) + 640 * m,
          X = (400 - Q) / 10;
    pign[k] = X > 0 ? fminf(1, .000048f * powf(X, 4.3f) / 50) : 0;
  }
}

#define SAME(a, b) (eff[a] == eff[b] && (L_part[a] == P_BELT) == (L_part[b] == P_BELT))
static void rebuild(int rm);
/* The city as built for this run: parts removed, failed wall segments dry and unmown. */
void fire_plan(const Params *p) {
  static float was[3] = {-1, -1, -1};
  static int *green, ngreen;
  int rm = (int)p->remove;
  float now[3] = {p->remove, p->wall_fail, p->wall_fail > 0 ? p->seed : 0};
  if (!plan_dirty && !memcmp(was, now, sizeof was)) return;
  int whole = plan_dirty || was[0] != now[0];
  memcpy(was, now, sizeof was);
  plan_dirty = 0;
  if (whole) {
    rebuild(rm);
    size_t n = (size_t)W * H;
    ngreen = 0;
    for (int pass = 0; pass < 2; pass++) {
      ngreen = 0;
      for (size_t i = 0; i < n; i++)
        if (eff[i] == GREEN && L_seg[i] && L_part[i] && L_part[i] < P_BELT) {
          if (pass) green[ngreen] = (int)i, uni_r[i] = 0;
          ngreen++;
        }
      if (!pass) green = realloc(green, (ngreen + 1) * sizeof(int));
    }
  }
  uint32_t sd = mix((uint32_t)p->seed * 7919u + 13u);
  static uint8_t bad[65536];
  for (int s = 0; s < 65536; s++) {
    Rng r = {mix(sd ^ (uint32_t)s * 2654435761u)};
    bad[s] = uni(&r) < p->wall_fail;
  }
  for (int i = 0; i < ngreen; i++) eff[green[i]] = bad[L_seg[green[i]]] ? GRASS : GREEN;
}
static void rebuild(int rm) {
  for (size_t i = 0, n = (size_t)W * H; i < n; i++) {
    uint8_t q = L_part[i];
    eff[i] = q && rm >> q & 1 ? L_alt[i] : L_fuel[i];
  }
  /* cells to the nearest change of fuel, so a ray inside one fuel needs no cell-by-cell check */
  for (int y = 0; y < H; y++)
    for (int x = 0; x < W; x++) {
      int c = y * W + x, m = RAY;
      if (eff[c] == HOMES) {
        uni_r[c] = 0;
        continue;
      }
      int nb[4] = {x ? c - 1 : -1, y ? c - W : -1, x && y ? c - W - 1 : -1, y && x < W - 1 ? c - W + 1 : -1};
      for (int k = 0; k < 4; k++) {
        int v = nb[k] < 0 ? RAY : SAME(nb[k], c) ? uni_r[nb[k]] + 1 : 0;
        if (v < m) m = v;
      }
      uni_r[c] = m;
    }
  for (int y = H - 1; y >= 0; y--)
    for (int x = W - 1; x >= 0; x--) {
      int c = y * W + x, m = uni_r[c];
      if (!m) continue;
      int nb[4] = {x < W - 1 ? c + 1 : -1, y < H - 1 ? c + W : -1, x < W - 1 && y < H - 1 ? c + W + 1 : -1,
                   x && y < H - 1 ? c + W - 1 : -1};
      for (int k = 0; k < 4; k++) {
        int v = nb[k] < 0 ? RAY : SAME(nb[k], c) ? uni_r[nb[k]] + 1 : 0;
        if (v < m) m = v;
      }
      uni_r[c] = m;
    }
  memset(homes_in, 0, sizeof homes_in);
  int st = (int)(800 / CELL);
  for (int y = 0; y < H; y++)
    for (int x = 0; x < W; x++)
      if (LIVES(eff[y * W + x]) && y / st < EN_H && x / st < EN_W) homes_in[y / st * EN_W + x / st]++;
}

static const int DX[8] = {1, 1, 0, -1, -1, -1, 0, 1}, DY[8] = {0, 1, 1, 1, 0, -1, -1, -1};
static inline int wstep(float t) {
  int k = (int)(t / DTW);
  return k < 0 ? 0 : k >= NSTEP ? NSTEP - 1 : k;
}
static float slope_tab[257]; /* by tangent of slope along the direction of travel, -0.5 to 0.5 */
static void slope_init(void) {
  for (int i = 0; i < 257; i++) {
    float s = atanf((i - 128) / 256.f) * 57.29578f, q = expf(.0693f * fminf(fabsf(s), 25));
    slope_tab[i] = s >= 0 ? q : fmaxf(.5f, q / (2 * q - 1));
  }
} /* doubles every 10 degrees up; Sullivan et al. 2014 down */
static inline float slopef(int c, float ux, float uy) {
  if (!gx) return 1;
  int g = (c / W) * eh / H * ew + (c % W) * ew / W, i = (int)((gx[g] * ux + gy[g] * uy) * 256 + 128.5f);
  return slope_tab[i < 0 ? 0 : i > 256 ? 256 : i];
}
static int belt_shelter;
static inline float rate(int f, int belt, int k, float ux, float uy) {
  float cs = ux * wux[k] + uy * wuy[k], e = ecc[k][f], r = headR[k][f] * (1 - e) / (1 - e * cs);
  return belt && belt_shelter
             ? r * .62f
             : r; /* tree belts hold wind near 60%; the grass model then gives about 0.62 of the rate */
}
/* seconds to cross dist metres from a to b starting at t, half in each cell, through changing weather */
static float cross(float t, int a, int b, float ux, float uy, float dist, float tmax) {
  float sf = slopef(b, ux, uy), todo = dist, t0 = t;
  int fa = eff[a], fb = eff[b], ba = L_part[a] == P_BELT, bb = L_part[b] == P_BELT;
  if (headR[0][fa] <= 0) fa = fb, ba = bb;
  while (t < tmax) {
    int k = wstep(t);
    float ra = rate(fa, ba, k, ux, uy) * sf, rb = rate(fb, bb, k, ux, uy) * sf;
    if (k == NSTEP - 1 && (ra <= 0 || rb <= 0)) return NEVER;
    if (ra <= 0 || rb <= 0) {
      t = (k + 1) * DTW + .01f;
      continue;
    }
    float r = 2 / (1 / ra + 1 / rb), dt = (k + 1) * DTW - t, need = todo / r;
    if (need <= dt || k == NSTEP - 1) return t + need - t0;
    todo -= r * dt;
    t = (k + 1) * DTW + .01f;
  }
  return NEVER;
}
static int no_lanes;
static inline int lane(int a, int b) { /* 20 m lanes and pocket parks cut homes into 200 m blocks */
  if (no_lanes || eff[a] != HOMES || eff[b] != HOMES) return 0;
  return (a % W) >> 2 != (b % W) >> 2 || (a / W) >> 2 != (b / W) >> 2;
}
static inline int burns(int f) { return f != WATER && f != BARE && f != GREEN && f != ROAD && f != SHIELD; }

/* every cell on the straight line from a to b can burn */
static int clear_ray(int a, int b) {
  if ((eff[a] == GARDEN) != (eff[b] == GARDEN)) return 0;
  int x0 = a % W, y0 = a / W, rx = b % W - x0, ry = b / W - y0, m = abs(rx) > abs(ry) ? abs(rx) : abs(ry), pc = a;
  for (int i = 1; i <= m; i++) {
    int x = x0 + roundi((float)rx * i / m), y = y0 + roundi((float)ry * i / m), c = y * W + x;
    if (!burns(eff[c]) || lane(pc, c)) return 0;
    if (x != pc % W && y != pc / W && !burns(eff[pc / W * W + x]) && !burns(eff[y * W + pc % W])) return 0;
    pc = c;
  }
  return 1;
}
static float ray(float t, int a, int b, float ux, float uy, float dist, int uniform, float tmax) {
  float t0 = t;
  int x0 = a % W, y0 = a / W, rx = b % W - x0, ry = b / W - y0, m = abs(rx) > abs(ry) ? abs(rx) : abs(ry);
  if (uniform) {
    float sf = .5f * (slopef(b, ux, uy) + slopef(a, ux, uy)), todo = dist;
    int f = eff[b], bel = L_part[b] == P_BELT;
    while (t < tmax) {
      int k = wstep(t);
      float r = rate(f, bel, k, ux, uy) * sf, dt = (k + 1) * DTW - t;
      if (r <= 0) return NEVER;
      if (todo <= r * dt || k == NSTEP - 1) return t + todo / r - t0;
      todo -= r * dt;
      t = (k + 1) * DTW + .01f;
    }
    return NEVER;
  }
  int pc = a;
  for (int i = 1; i <= m && t < tmax; i++) {
    int c = (y0 + roundi((float)ry * i / m)) * W + x0 + roundi((float)rx * i / m);
    t += cross(t, pc, c, ux, uy, dist / m, tmax);
    pc = c;
  }
  return t - t0;
}

#define EMB_N .0035f
#define EMB_D .55f
#define NEAR_N .06f
#define NEAR_D 60.f
static uint32_t runseed;
static inline Rng cellrng(int c, uint32_t salt) {
  Rng r = {mix(runseed ^ mix((uint32_t)c * 2654435761u + salt))};
  return r;
}

static void throw_embers(const Params *p, int c, float t, float inten, Result *R) {
  int k = wstep(t), f = eff[c];
  float lam, med, sig;
  int house = f == HOMES || f == GARDEN || f == SHIELD;
  if (f == FOREST || f == THINNED || f == HEATH) {
    /* Distance: a Weibull (shape 1/1.95, scale 204 m) reproduces every distance figure in Storey et al. 2020: median
       0.1 km, mean 0.4, 10% past 1 km, 2% past 3 km. Number per hectare and growth of the scale with rate of spread are
       fitted to the same data and to Kilmore East, see docs/MODEL.md */
    lam = EMB_N * p->ember_n;
    if (f == THINNED) lam *= .5f;
    med = 204 * p->ember_d * powf(fmaxf(headR[k][f] * 3.6f, .1f), EMB_D);
    sig = 0;
  } else if (house) {
    lam = p->house_embers * wxU[k] / 50;
    if (f == SHIELD) lam *= .2f;
    med = 45 * p->ember_d * wxU[k] / 50;
    sig = 1.f;
  } else {
    lam = .02f * p->ember_n * inten / 20000;
    med = 30 * p->ember_d;
    sig = .8f;
  }
  if (lam <= 0) return;
  Rng r = cellrng(c, 77);
  int n = poisson(&r, lam);
  /* The dense shower just ahead of a forest front, which is what burns houses near bush. Rates of spread already
     include its effect on vegetation, so it only counts where it lands on buildings or beyond a break. Fitted to Duffy,
     Canberra 2003 */
  int near = sig == 0 && inten > 4000 ? poisson(&r, NEAR_N * p->ember_n * fminf(inten / 30000, 2)) : 0;
  for (int i = 0; i < n + near; i++) {
    float d = i >= n    ? -NEAR_D * p->ember_d * logf(uni(&r) + 1e-9f) * wxU[k] / 50
              : sig > 0 ? med * expf(sig * gauss(&r))
                        : med * powf(-logf(uni(&r) + 1e-9f), 1.95f),
          a = .2f * gauss(&r), off = uni(&r), wait = uni(&r), luck = uni(&r), px = uni(&r), py = uni(&r);
    if (d > 40000) d = 40000;
    float tl = t + (house ? 300 + 3300 * off : 0);
    int kl = wstep(tl);
    float U = wxU[kl] / 3.6f, ca = cosf(a), sa = sinf(a);
    float x = (c % W + px) + d / CELL * (wux[kl] * ca - wuy[kl] * sa),
          y = (c / W + py) + d / CELL * (wuy[kl] * ca + wux[kl] * sa);
    if (x < 0 || y < 0 || x >= W || y >= H) continue;
    int j = (int)y * W + (int)x;
    float th = tl + d / (U * 1.2f + 1),
          ti = th + 60 + 600 * wait +
               (house ? 0 : 522); /* 522 s: time a new fire loses while building to full speed (FBP, 0.115/min) */
    int g = eff[j];
    float q = CATCH[g];
    if (g == HOMES)
      q = p->house_catch;
    else if (g == GARDEN)
      q = p->house_catch * 1.5f;
    else if (g == SHIELD)
      q = p->shield_catch;
    q *= pign[wstep(th)] / .85f;
    if (i >= n && burns(g) && g != HOMES && g != GARDEN && (q <= 0 || clear_ray(c, j))) continue;
    int lit = luck < q && arr[j] > ti;
    R->embers++;
    if (L_city[j] && !L_city[c]) R->embers_inside++;
    if (lit) {
      push(ti, (uint32_t)j | 0x80000000u);
      if (d > R->farthest_ember) R->farthest_ember = d;
    }
    if (nelog < elog_cap && (lit || d > 300)) elog[nelog++] = (Ember){t, th, c, j, lit};
  }
}

void fire_run(const Params *p, const int *cells, int n, Result *R) {
  for (int i = 0; i < ntouched; i++) {
    arr[touched[i]] = NEVER;
    how[touched[i]] = 0;
  }
  ntouched = 0;
  memset(R, 0, sizeof *R);
  R->first_inside = NEVER;
  slope_init();
  hn = 0;
  lost = 0;
  nelog = 0;
  runseed = mix((uint32_t)p->seed * 104729u + 7u);
  belt_shelter = !((int)p->remove >> P_BELT & 1);
  no_lanes = (int)p->remove >> P_LANES & 1;
  for (int i = 0; i < n; i++) push(p->t0, (uint32_t)cells[i] | 0x80000000u);
  int nb = 0;
  while (hn) {
    Ev e = pop();
    if (e.t > p->t_end) break;
    int c = e.c & 0x7fffffff, spot = e.c >> 31;
    float t = e.t;
    if (how[c] & 1) continue;
    if (spot ? arr[c] <= t : arr[c] != t) continue;
    if (arr[c] >= NEVER) touched[ntouched++] = c;
    order[nb++] = c;
    arr[c] = t;
    how[c] |= 1 | (spot ? 2 : 0);
    if (spot) par[c] = c;
    int k = wstep(t), f = eff[c], x = c % W, y = c / W;
    if (spot && L_city[c] && t > p->t0) {
      R->starts_inside++;
      if (f == HOMES || f == GARDEN || f == SHIELD)
        R->starts_homes++;
      else if (f == FOREST)
        R->starts_bush++;
      else
        R->starts_grass++;
    }
    if (L_edge[c] >= 100 && L_edge[c] <= 110) R->edge_cells++;
    if (L_city[c] && t < R->first_inside) R->first_inside = t;
    /* intensity from the rate at which flame came through this cell; spot fires start at half the head rate */
    float vin = .5f * headR[k][f];
    if (!spot) {
      vin = 0;
      for (int d = 0; d < 8; d++) {
        int nx = x + DX[d], ny = y + DY[d];
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        int b = ny * W + nx;
        if (!(how[b] & 1) || arr[b] >= t) continue;
        float s = d & 1 ? .70710678f : 1, q = rate(f, L_part[c] == P_BELT, k, -DX[d] * s, -DY[d] * s);
        if (q > vin) vin = q;
      }
    }
    throw_embers(p, c, t, 18600 * LOAD[f] * vin, R);
    if (f == SHIELD) continue; /* non-combustible: the fire stays in that building */
    for (int d = 0; d < 8; d++) {
      int nx = x + DX[d], ny = y + DY[d];
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      int b = ny * W + nx;
      if (how[b] & 1) continue;
      int g = eff[b];
      float ux = DX[d], uy = DY[d], len = CELL;
      if (d & 1) {
        ux *= .70710678f;
        uy *= .70710678f;
        len *= 1.41421356f;
      }
      if (g == ROAD &&
          LOAD[f] > 0) { /* Wilson 1988: chance per 100 m of front that fire breaches a break w metres wide */
        if (how[b] & 4) continue;
        int w = L_part[b] == P_RIM ? 30 : 40;
        float I = 18600 * LOAD[f] * rate(f, 0, k, ux, uy);
        float pb = 1 / (1 + expf(-(1.36f + .00036f * I - .38f * w)));
        Rng r = cellrng(b, 5);
        if (uni(&r) >= 1 - sqrtf(1 - pb)) continue;
        if (arr[b] >= NEVER) touched[ntouched++] = b, arr[b] = NEVER * .99f;
        how[b] |= 4;
        if (t + 30 < arr[b]) {
          if (arr[b] >= NEVER) touched[ntouched++] = b;
          arr[b] = t + 30;
          par[b] = b;
          push(t + 30, b);
        }
        continue;
      }
      if (!burns(g)) continue;
      if (d & 1 && !burns(eff[y * W + nx]) && !burns(eff[ny * W + x])) continue;
      if (lane(c, b)) {
        Rng r = cellrng(b, 40 + d);
        if (uni(&r) >= p->lane_jump * (1 - p->fire_rated)) continue;
      }
      if (f == GARDEN && g != GARDEN)
        continue; /* sealed ring lane and wet apron round every cluster: 16 m; embers can still cross */
      if (g == GARDEN && f != GARDEN) {
        float pb = 1 / (1 + expf(-(1.36f + .00036f * 18600 * LOAD[f] * rate(f, 0, k, ux, uy) - .38f * 16)));
        Rng r = cellrng(b, 6);
        if (uni(&r) >= 1 - sqrtf(1 - pb)) continue;
      }
      if (g == HOMES || g == GARDEN) {
        Rng r = cellrng(b, 9);
        if (uni(&r) < .9f * p->fire_rated) continue;
      } /* houses that shrug off the one next door */
      /* Straight rays from up to RAY cells back, not only from the cell next door. Cell-to-cell steps can only head in
         eight directions, and a wind-driven head fire is so narrow that 10 degrees off axis halves its speed. */
      float tn = NEVER;
      int from = c, P = par[c], done = 0;
      if (P != c) {
        int rx = nx - P % W, ry = ny - P / W, m = abs(rx) > abs(ry) ? abs(rx) : abs(ry), un = m <= uni_r[P];
        if (m <= RAY && (un || (m <= 12 && clear_ray(P, b)))) {
          float l = sqrtf(rx * rx + ry * ry);
          tn = arr[P] + ray(arr[P], P, b, rx / l, ry / l, l * CELL, un, p->t_end);
          from = P;
          done = un && wxD[wstep(arr[P])] == wxD[k];
        }
      } /* same fuel, same wind: no shorter way through c */
      if (!done) {
        float tc = t + cross(t, c, b, ux, uy, len, p->t_end);
        if (tc < tn) tn = tc, from = c;
      }
      if (tn < t) tn = t;
      if (tn < arr[b] && tn < p->t_end) {
        if (arr[b] >= NEVER) touched[ntouched++] = b;
        arr[b] = tn;
        par[b] = from;
        push(tn, b);
        if (L_city[b] && !L_city[c]) R->crossed_contact++;
      }
    }
  }
  for (int i = 0; i < ntouched; i++) {
    int c = touched[i];
    if (!(how[c] & 1)) arr[c] = NEVER, how[c] = 0;
  }
  memcpy(touched, order, (size_t)nb * sizeof(int));
  ntouched = nb; /* leave the burnt cells in the order they burnt */
  R->overflow = lost;
}

void fire_tally(const Params *p, const float *pop, Result *R) {
  static float bur[EN_W * EN_H];
  static uint8_t hit[65536];
  memset(bur, 0, sizeof bur);
  memset(hit, 0, sizeof hit);
  float ha = CELL * CELL / 1e4f;
  int step = (int)(800 / CELL);
  (void)p;
  for (int i = 0; i < ntouched; i++) {
    int c = touched[i], f = eff[c];
    if (f == ROAD) continue;
    R->burnt_ha += ha;
    if (L_city[c]) R->burnt_city_ha += ha;
    if (f == HOMES || f == GARDEN) R->homes_ha += ha;
    if (f == SHIELD) R->shield_ha += ha;
    if (LIVES(f)) bur[c / W / step * EN_W + c % W / step]++;
    if (L_room[c] && !hit[L_room[c]]) {
      hit[L_room[c]] = 1;
      R->rooms_hit++;
    }
  }
  if (pop)
    for (int m = 0; m < EN_W * EN_H; m++)
      if (bur[m] > 0) R->people_burnt += pop[m] * bur[m] / homes_in[m];
}

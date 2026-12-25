/* Smoke on a 1 km grid and people on the 800 m Green Street grid, stepped through one fire. */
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
#define N (EN_W * EN_H)
#define S (SM_W * SM_H)
#define FR NSTEP
uint8_t *h_smoke, *h_dir;
uint16_t *h_move, *h_safe, *h_left;
static float pop0[N], room[N];
static uint8_t kind[N];   /* kind: 0 not city, 1 street node, 2 Refuge Court, 3 bay shore */
static float *src, *newb; /* smoke source and share of homes newly burnt, by frame */
static const int EX[4] = {1, 0, -1, 0}, EY[4] = {0, 1, 0, -1};

void evac_init(const float *pop, const int *courts, int nc) {
  int st = (int)(800 / CELL);
  memcpy(pop0, pop, sizeof pop0);
  for (int m = 0; m < N; m++) {
    int x0 = m % EN_W * st, y0 = m / EN_W * st, in = 0, sea = 0, k = 0;
    for (int y = y0; y < y0 + st && y < H; y++)
      for (int x = x0; x < x0 + st && x < W; x++) {
        k++;
        in += L_city[y * W + x];
        sea += L_fuel[y * W + x] == WATER && !L_city[y * W + x];
      }
    kind[m] = in * 3 > k ? sea * 5 > k ? 3 : 1 : pop0[m] > 0 && in ? 1 : 0;
    room[m] = kind[m] == 3 ? 30000 : 0;
  }
  for (int i = 0; i < nc; i++) {
    int m = courts[i];
    kind[m] = 2;
    room[m] += 50000;
  }
  h_smoke = malloc(FR * S);
  h_dir = malloc(FR * N);
  h_move = malloc(FR * N * 2);
  h_safe = malloc(FR * N * 2);
  h_left = malloc(FR * N * 2);
  src = malloc(FR * S * 4);
  newb = malloc(FR * N * 4);
}

static float cost[N];
static int hq[N * 4 + 8];
static float hk[N * 4 + 8];
static int hsz;
static void hpush(int c, float k) {
  int i = hsz++;
  while (i) {
    int p = (i - 1) / 2;
    if (hk[p] <= k) break;
    hk[i] = hk[p];
    hq[i] = hq[p];
    i = p;
  }
  hk[i] = k;
  hq[i] = c;
}
static int hpop(float *k) {
  int r = hq[0];
  *k = hk[0];
  float x = hk[--hsz];
  int xc = hq[hsz], i = 0;
  for (;;) {
    int c = 2 * i + 1;
    if (c >= hsz) break;
    if (c + 1 < hsz && hk[c + 1] < hk[c]) c++;
    if (hk[c] >= x) break;
    hk[i] = hk[c];
    hq[i] = hq[c];
    i = c;
  }
  hk[i] = x;
  hq[i] = xc;
  return r;
}

void evac_run(const Params *p, Result *R) {
  int st = (int)(800 / CELL), last = (int)(p->t_end / DTW), first = (int)(p->t0 / DTW);
  if (last > FR) last = FR;
  static float tb[N], tw[N], left[N], walk[N][2], Q[N], in[N], safe[N], free_[N], lost[N];
  static const float LOADS[NFUEL] = {[FOREST] = 1.85f, [GRASS] = .45f, [GRAZED] = .25f, [SALTBUSH] = .1f, [CROP] = .3f,
                                     [THINNED] = .8f,  [HEATH] = 1.2f, [HOMES] = 12,    [GARDEN] = 5,     [SHIELD] = 3};
  memset(src, 0, FR * S * 4);
  memset(newb, 0, FR * N * 4);
  for (int m = 0; m < N; m++) tb[m] = NEVER;
  float sx = SM_W / (float)W, sy = SM_H / (float)H, km2 = W * CELL / SM_W * (H * CELL / SM_H);
  for (int i = 0; i < ntouched; i++) {
    int c = touched[i], x = c % W, y = c / W, f = eff[c], m = y / st * EN_W + x / st, lives = LIVES(f);
    if (arr[c] < tb[m] && f != ROAD) tb[m] = arr[c];
    int k = (int)(arr[c] / DTW);
    if (k >= last) continue;
    if (lives) newb[k * N + m]++;
    int g = (int)(y * sy) * SM_W + (int)(x * sx),
        spread = lives ? 9 : 3; /* homes smoke for 90 min, bush and grass for 30 */
    for (int q = k; q < k + spread && q < last; q++) src[q * S + g] += LOADS[f] * CELL * CELL / spread;
  }
  for (int m = 0; m < N; m++) {
    tw[m] = NEVER;
    left[m] = pop0[m];
    walk[m][0] = walk[m][1] = Q[m] = safe[m] = lost[m] = 0;
    free_[m] = room[m];
    if (homes_in[m] > 0)
      for (int k = 0; k < last; k++) newb[k * N + m] /= homes_in[m];
  }
  int rad = (int)(p->warn_km * 1000 / 800 + .5f);
  for (int m = 0; m < N; m++)
    if (tb[m] < NEVER)
      for (int dy = -rad; dy <= rad; dy++)
        for (int dx = -rad; dx <= rad; dx++) {
          int x = m % EN_W + dx, y = m / EN_W + dy;
          if (x < 0 || y < 0 || x >= EN_W || y >= EN_H || dx * dx + dy * dy > rad * rad) continue;
          int q = y * EN_W + x;
          if (tb[m] + p->warn_delay * 60 < tw[q]) tw[q] = tb[m] + p->warn_delay * 60;
        }
  static float sm[S], s2[S], spd[N];
  memset(sm, 0, sizeof sm);
  memset(h_smoke, 0, FR * S);
  memset(h_dir, 4, FR * N);
  memset(h_move, 0, FR * N * 2);
  double warned = 0, chome = 0, croad = 0, reached = 0, walked = 0;
  float mean = p->depart_min * 60;
  double tot_gone = 0;
  static float gone_t[FR];
  for (int m = 0; m < N; m++)
    if (tw[m] < p->t_end) warned += pop0[m];
  for (int k = 0; k < last; k++) {
    if (k >= first) {
      /* smoke: 2% of fuel becomes fine particles, a fifth of it stays in the lowest kilometre; carried by the wind,
       * thinning over 3 h */
      for (int u = 0; u < 5; u++) {
        float dx = wux[k] * wxU[k] / 3.6f * 120 / 1000, dy = wuy[k] * wxU[k] / 3.6f * 120 / 1000;
        for (int y = 0; y < SM_H; y++)
          for (int x = 0; x < SM_W; x++) {
            float fx = x - dx, fy = y - dy, v = 0;
            int ix = (int)floorf(fx), iy = (int)floorf(fy);
            fx -= ix;
            fy -= iy;
            for (int q = 0; q < 4; q++) {
              int a = ix + (q & 1), b = iy + (q >> 1);
              if (a >= 0 && b >= 0 && a < SM_W && b < SM_H)
                v += sm[b * SM_W + a] * (q & 1 ? fx : 1 - fx) * (q >> 1 ? fy : 1 - fy);
            }
            s2[y * SM_W + x] = v * .9889f + src[k * S + y * SM_W + x] / 5 * .02f * .2f * 1000 / (km2 * 1000);
          }
        memcpy(sm, s2, sizeof sm);
      }
      for (int g = 0; g < S; g++) {
        float v = 600 * sqrtf(sm[g] * 100);
        h_smoke[k * S + g] = v > 255 ? 255 : (uint8_t)v;
      }
    }
    for (int m = 0; m < N; m++) {
      int g = (int)((m / EN_W + .5f) * st * sy) * SM_W + (int)((m % EN_W + .5f) * st * sx);
      if (g >= S) g = S - 1;
      float vis = 3 / (4.7f * sm[g] + 1e-6f), a = 3.53f,
            v = -2.5f * a +
                sqrtf(6.25f * a * a + 2 * a * vis); /* drive only as fast as you can stop in what you can see */
      spd[m] = v > 16.7f ? 1 : v / 16.7f;
      if (tb[m] <= k * DTW && tb[m] > k * DTW - 5400 && vis < 60) spd[m] = 0;
    }
    if (k < first) continue;
    /* cheapest way to any refuge that has room and no fire within 2.5 km, given today's queues */
    hsz = 0;
    for (int m = 0; m < N; m++) cost[m] = NEVER;
    for (int m = 0; m < N; m++)
      if (kind[m] >= 2 && free_[m] > 500 && spd[m] > 0) {
        int near = 0;
        for (int dy = -3; dy <= 3 && !near; dy++)
          for (int dx = -3; dx <= 3; dx++) {
            int q = m + dy * EN_W + dx;
            if (q >= 0 && q < N && tb[q] < k * DTW + 600) {
              near = 1;
              break;
            }
          }
        if (!near) {
          cost[m] = 0;
          hpush(m, 0);
        }
      }
    while (hsz) {
      float c;
      int m = hpop(&c);
      if (c > cost[m]) continue;
      for (int d = 0; d < 4; d++) {
        int x = m % EN_W + EX[d], y = m / EN_W + EY[d];
        if (x < 0 || y < 0 || x >= EN_W || y >= EN_H) continue;
        int q = y * EN_W + x;
        if (!kind[q] || spd[q] <= 0) continue;
        float cap = p->lane_cap * (x % 5 == 0 || y % 5 == 0 ? 2 : 1), n = c + 72 / spd[q] + Q[q] / cap * 3600;
        if (n < cost[q] - .5f) {
          cost[q] = n;
          hpush(q, n);
        }
      }
    }
    for (int it = 0; it < 10; it++) {
      float t = k * DTW + it * 60;
      memset(in, 0, sizeof in);
      for (int m = 0; m < N; m++) {
        if (!kind[m]) continue;
        if (left[m] > 0 && t > tw[m]) {
          float z = (t - tw[m]) / mean, haz = 1.5708f * z / mean * 60, go = left[m] * (1 - expf(-haz)),
                dr = go * p->drive;
          if (Q[m] > 4000 || cost[m] >= NEVER) dr = 0;
          left[m] -= dr + go * (1 - p->drive);
          Q[m] += dr;
          walk[m][0] += go * (1 - p->drive);
        }
        float a = walk[m][0] / 8;
        walk[m][0] -= a;
        safe[m] += a;
        walked += a;
        if (Q[m] > 0 && cost[m] < NEVER) {
          if (kind[m] >= 2 && cost[m] == 0) {
            float g = fminf(Q[m], free_[m]);
            free_[m] -= g;
            safe[m] += g;
            Q[m] -= g;
            reached += g;
            tot_gone += g;
            if (free_[m] <= 500 && kind[m] == 2) R->courts_full++;
            continue;
          }
          int ord[4], no = 0;
          for (int d = 0; d < 4; d++) {
            int x = m % EN_W + EX[d], y = m / EN_W + EY[d];
            if (x < 0 || y < 0 || x >= EN_W || y >= EN_H) continue;
            int q = y * EN_W + x;
            if (!kind[q] || cost[q] >= cost[m]) continue;
            int j = no++;
            while (j && cost[m + EX[ord[j - 1]] + EY[ord[j - 1]] * EN_W] > cost[q]) {
              ord[j] = ord[j - 1];
              j--;
            }
            ord[j] = d;
          }
          for (int j = 0; j < no; j++) {
            int d = ord[j], q = m + EX[d] + EY[d] * EN_W, big = (EX[d] ? m / EN_W : m % EN_W) % 5 == 0;
            float cap = p->lane_cap * (big ? 2 : 1) / 60 * spd[m], sp = 8000 - Q[q] - in[q],
                  g = fminf(Q[m], fminf(cap, sp > 0 ? sp : 0));
            Q[m] -= g;
            in[q] += g;
            if (j == 0) h_dir[k * N + m] = d;
            int z = h_move[k * N + m] + (int)(g + .5f);
            h_move[k * N + m] = z > 65535 ? 65535 : z;
          }
        }
      }
      for (int m = 0; m < N; m++) Q[m] += in[m];
    }
    for (int m = 0; m < N; m++) {
      float f = newb[k * N + m];
      if (f > 0) {
        float a = left[m] * f, b = Q[m] * fminf(1, 2 * f);
        left[m] -= a;
        Q[m] -= b;
        chome += a;
        croad += b;
        lost[m] += a + b;
      }
      h_safe[k * N + m] = (uint16_t)fminf(65535, safe[m]);
      h_left[k * N + m] = (uint16_t)fminf(65535, left[m] + Q[m]);
    }
    gone_t[k] = (float)(tot_gone + walked);
  }
  double still = 0;
  for (int m = 0; m < N; m++) {
    still += Q[m];
    if (lost[m] > R->worst_node_caught) {
      R->worst_node_caught = lost[m];
      R->worst_node = m;
    }
  }
  R->warned = warned;
  R->caught_home = chome;
  R->caught_road = croad;
  R->reached = reached;
  R->walked = walked;
  R->still_moving = still;
  R->clear95 = -1;
  for (int k = first; k < last; k++)
    if (gone_t[k] >= .95 * warned && warned > 0) {
      R->clear95 = (k * DTW - p->t0) / 3600;
      break;
    }
}

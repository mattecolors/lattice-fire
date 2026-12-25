/* Native driver: loads a city and runs experiments on every core given. Usage at the bottom. */
#include "fire.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>
static float pop[EN_W * EN_H];
static int courts[400], nc;
static int *wild, nwild;
static void rd(const char *dir, const char *f, void *to, size_t n) {
  char b[512];
  snprintf(b, 512, "%s/%s", dir, f);
  FILE *h = fopen(b, "rb");
  if (!h || fread(to, 1, n, h) != n) {
    fprintf(stderr, "cannot read %s\n", b);
    exit(1);
  }
  fclose(h);
}
static void load(const char *d) {
  fire_alloc(2680, 2360, 50);
  size_t n = (size_t)W * H;
  rd(d, "fuel.u8", L_fuel, n);
  rd(d, "alt.u8", L_alt, n);
  rd(d, "part.u8", L_part, n);
  rd(d, "city.u8", L_city, n);
  rd(d, "edge.u8", L_edge, n);
  rd(d, "wall.u16", L_seg, n * 2);
  rd(d, "room.u16", L_room, n * 2);
  int16_t *e = malloc(336 * 296 * 2);
  rd(d, "elev.i16", e, 336 * 296 * 2);
  fire_terrain(e, 336, 296);
  free(e);
  rd(d, "pop.f32", pop, sizeof pop);
  int32_t c[401];
  char b[512];
  snprintf(b, 512, "%s/courts.i32", d);
  FILE *h = fopen(b, "rb");
  nc = (int)fread(c, 4, 400, h);
  fclose(h);
  memcpy(courts, c, nc * 4);
  evac_init(pop, courts, nc);
  wild = malloc(n * 4);
  for (size_t i = 0; i < n; i++)
    if (!L_city[i] && (L_fuel[i] == FOREST || L_fuel[i] == GRASS)) wild[nwild++] = (int)i;
}
/* the same edit the page's drawing tools make: 5 = wet green wall that can fail like any other, 3 = dry grass, -1 = as
 * planned */
static uint8_t *o_fuel, *o_part;
static uint16_t *o_seg;
static void edit(int i, int len, int v) {
  if (!o_fuel) {
    size_t n = (size_t)W * H;
    o_fuel = malloc(n);
    o_part = malloc(n);
    o_seg = malloc(n * 2);
    memcpy(o_fuel, L_fuel, n);
    memcpy(o_part, L_part, n);
    memcpy(o_seg, L_seg, n * 2);
  }
  if (i < 0) {
    size_t n = (size_t)W * H;
    memcpy(L_fuel, o_fuel, n);
    memcpy(L_part, o_part, n);
    memcpy(L_seg, o_seg, n * 2);
  } else
    for (int k = i; k < i + len; k++) {
      L_fuel[k] = v < 0 ? o_fuel[k] : v;
      L_part[k] = v < 0 ? o_part[k] : v == GREEN ? P_SEAM : 0;
      L_seg[k] = v < 0 ? o_seg[k] : v == GREEN ? 20000 + (k / W / 16) * 168 + (k % W) / 16 : 0;
    }
  plan_dirty = 1;
}
static unsigned rs;
static float u(void) {
  rs ^= rs << 13;
  rs ^= rs >> 17;
  rs ^= rs << 5;
  return (rs >> 8) / 16777216.f;
}
static void seed(unsigned a, unsigned b) {
  rs = a * 2654435761u ^ (b + 1) * 40503u ^ 0x5bd1e995u;
  if (!rs) rs = 1;
  for (int i = 0; i < 8; i++) u();
}

const char *PN[] = {"seed",     "t0",          "t_end",        "wind",         "dir_a",     "dir_b",
                    "t_change", "temp",        "rh",           "wall_fail",    "remove",    "ember_n",
                    "ember_d",  "house_catch", "house_embers", "fire_rated",   "warn_km",   "warn_delay",
                    "drive",    "depart_min",  "lane_cap",     "shield_catch", "lane_jump", "evac"};
const char *RN[] = {"burnt_ha",     "burnt_city_ha", "homes_ha",      "shield_ha",    "people_burnt",
                    "embers",       "embers_inside", "starts_inside", "first_inside", "crossed_contact",
                    "starts_homes", "starts_bush",   "starts_grass",  "rooms_hit",    "farthest_ember",
                    "warned",       "caught_home",   "caught_road",   "reached",      "walked",
                    "still_moving", "clear95",       "courts_full",   "worst_node",   "worst_node_caught",
                    "overflow",     "edge_cells"};
#define NP (int)(sizeof(Params) / 4)
#define NR (int)(sizeof(Result) / 4)

/* A bad day drawn at random: wild ignition on the windward side, Black Saturday to very-high fire weather. */
static int draw(Params *p, unsigned s) {
  seed(20090207u, s);
  p->seed = s;
  p->wind = 40 + 25 * u();
  p->dir_a = 300 + 45 * u();
  p->dir_b = 210 + 30 * u();
  p->t_change = (9 + 4 * u()) * 3600;
  p->temp = 38 + 8.4f * u();
  p->rh = 5 + 10 * u();
  p->t0 = (4 + 5 * u()) * 3600;
  p->t_end = 18 * 3600;
  for (;;) {
    int c = wild[(int)(u() * nwild)];
    if (c / W < 1500 && c % W < 2500) return c;
  }
}
static void row(const char *tag, int s, int cell, const Params *p, const Result *r) {
  printf("%s,%d,%d", tag, s, cell);
  const float *a = (const float *)p, *b = (const float *)r;
  for (int i = 1; i < NP; i++) printf(",%.6g", a[i]);
  for (int i = 0; i < NR; i++) printf(",%.6g", b[i]);
  putchar('\n');
}
static void header(void) {
  printf("tag,seed_id,cell");
  for (int i = 1; i < NP; i++) printf(",%s", PN[i]);
  for (int i = 0; i < NR; i++) printf(",%s", RN[i]);
  putchar('\n');
  fflush(stdout);
}
static void setp(Params *p, const char *kv) {
  char b[256];
  strncpy(b, kv, 255);
  b[255] = 0;
  for (char *t = strtok(b, "/"); t; t = strtok(0, "/")) {
    char *e = strchr(t, '=');
    if (!e) continue;
    *e = 0;
    int ok = 0;
    for (int i = 0; i < NP; i++)
      if (!strcmp(PN[i], t)) ((float *)p)[i] = atof(e + 1), ok = 1;
    if (!ok) {
      fprintf(stderr, "no parameter %s\n", t);
      exit(1);
    }
  }
}

/* batch DATA embers  FROM TO [param=v/...]              one line per ember that crossed the ring: rim kind, metres past
   it, what it hit batch DATA random  FROM TO tag[:param=v/param=v] ...   random days FROM..TO-1, every variant sees the
   same days and luck batch DATA inside  FROM TO tag[:...] ...               the same, but fires start on a random home
   block inside the ring batch DATA list    tag:...                             reads "seed cell param=v/..." lines on
   stdin (attacker, repair, replays); batch DATA list [param=v/...] [OUT.f32]                also takes "@set cell
   length fuel" and "@reset"; OUT gets how often each cell burnt */
int main(int argc, char **argv) {
  if (argc < 3) return fprintf(stderr, "usage: see batch.c\n"), 1;
  load(argv[1]);
  header();
  Params p;
  Result r;
  static char line[4096];
  if (!strcmp(argv[2], "list")) {
    float *burn = argc > 4 ? calloc((size_t)W * H, 4) : 0;
    while (fgets(line, sizeof line, stdin)) {
      int s, c, k = 0;
      char tag[64], kv[512] = "";
      if (!strcmp(line, "@reset\n")) {
        edit(-1, 0, 0);
        continue;
      }
      if (sscanf(line, "@set %d %d %d", &s, &c, &k) == 3) {
        edit(s, c, k);
        continue;
      }
      if (sscanf(line, "%63s %d %d %511s", tag, &s, &c, kv) < 3) continue;
      (void)k;
      fire_defaults(&p);
      p.seed = s;
      if (argc > 3) setp(&p, argv[3]);
      setp(&p, kv);
      fire_plan(&p);
      fire_weather(&p);
      fire_run(&p, &c, 1, &r);
      fire_tally(&p, pop, &r);
      if (p.evac > 0) evac_run(&p, &r);
      row(tag, s, c, &p, &r);
      fflush(stdout);
      if (burn)
        for (int i = 0; i < ntouched; i++) burn[touched[i]]++;
    }
    if (burn) {
      FILE *h = fopen(argv[4], "wb");
      fwrite(burn, 4, (size_t)W * H, h);
      fclose(h);
    }
    return 0;
  }
  if (!strcmp(argv[2], "embers")) {
    uint8_t *kind = malloc((size_t)W * H);
    rd(argv[1], "rimkind.u8", kind, (size_t)W * H);
    puts("day,source_fuel,rim,past_m,flew_m,hit,started");
    for (int s = atoi(argv[3]); s < atoi(argv[4]); s++) {
      fire_defaults(&p);
      int cell = draw(&p, s);
      if (argc > 5) setp(&p, argv[5]);
      fire_plan(&p);
      fire_weather(&p);
      fire_run(&p, &cell, 1, &r);
      int reach[8] = {0};
      for (int i = 0; i < ntouched; i++)
        if (L_edge[touched[i]] >= 100 && L_edge[touched[i]] <= 110) reach[kind[touched[i]]]++;
      for (int k = 1; k < 6; k++)
        if (reach[k]) printf("%d,-1,%d,0,0,%d,0\n", s, k, reach[k]);
      for (int i = 0; i < nelog; i++) {
        Ember *e = elog + i;
        if (!L_city[e->to] || L_city[e->from]) continue;
        float dx = e->from % W - e->to % W, dy = e->from / W - e->to / W;
        printf("%d,%d,%d,%d,%.0f,%d,%d\n", s, eff[e->from], kind[e->to], L_edge[e->to] * 100, hypotf(dx, dy) * 50,
               eff[e->to], e->lit);
      }
    }
    return 0;
  }
  int a = atoi(argv[3]), b = atoi(argv[4]), in = !strcmp(argv[2], "inside");
  static int homes[2000000];
  int nh = 0;
  if (in)
    for (int i = 0; i < W * H; i++)
      if (L_fuel[i] == HOMES && nh < 2000000) homes[nh++] = i;
  for (int v = 5; v < argc; v++)
    for (int s = a; s < b; s++) {
      char tag[256];
      strncpy(tag, argv[v], 255);
      tag[255] = 0;
      char *c = strchr(tag, ':');
      if (c) *c = 0;
      fire_defaults(&p);
      p.evac = 0;
      int cell = draw(&p, s);
      if (in) cell = homes[(int)(u() * nh)];
      if (c) setp(&p, c + 1);
      fire_plan(&p);
      fire_weather(&p);
      fire_run(&p, &cell, 1, &r);
      fire_tally(&p, pop, &r);
      if (p.evac > 0) evac_run(&p, &r);
      row(tag, s, cell, &p, &r);
      fflush(stdout);
    }
}

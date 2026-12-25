/* Browser entry points. JS writes the layers and a Params block, calls run(), and reads the results in place. */
#include "fire.h"
extern unsigned char __heap_base;
static unsigned long top;
void *malloc(unsigned long n) { /* never freed: everything is allocated once at start */
  if (!top) top = (unsigned long)&__heap_base;
  top = (top + 15) & ~15ul;
  void *p = (void *)top;
  top += n;
  long need = (long)((top + 65535) >> 16) - (long)__builtin_wasm_memory_size(0);
  if (need > 0 && __builtin_wasm_memory_grow(0, need) == (unsigned long)-1) __builtin_trap();
  return p;
}
void *memset(void *d, int c, unsigned long n) {
  unsigned char *p = d;
  while (n--) *p++ = c;
  return d;
}
void *memcpy(void *d, const void *s, unsigned long n) {
  unsigned char *p = d;
  const unsigned char *q = s;
  while (n--) *p++ = *q++;
  return d;
}
int memcmp(const void *a, const void *b, unsigned long n) {
  const unsigned char *p = a, *q = b;
  for (; n--; p++, q++)
    if (*p != *q) return *p - *q;
  return 0;
}
void *calloc(unsigned long a, unsigned long b) { return memset(malloc(a * b), 0, a * b); }
void *realloc(void *p, unsigned long n) {
  void *q = malloc(n);
  if (p) memcpy(q, p, n);
  return q;
}
#define E(n) __attribute__((export_name(#n)))
static Params P;
static Result R;
static float pop[EN_W * EN_H];
static int court[400], start[64];
E(init) void init(void) {
  fire_alloc(2680, 2360, 50);
  fire_defaults(&P);
}
E(ptr) void *ptr(int k) {
  switch (k) {
  case 0:
    return L_fuel;
  case 1:
    return L_alt;
  case 2:
    return L_part;
  case 3:
    return L_city;
  case 4:
    return L_seg;
  case 5:
    return L_edge;
  case 6:
    return pop;
  case 7:
    return court;
  case 8:
    return &P;
  case 9:
    return &R;
  case 10:
    return arr;
  case 11:
    return eff;
  case 12:
    return elog;
  case 13:
    return h_smoke;
  case 14:
    return h_dir;
  case 15:
    return h_move;
  case 16:
    return h_safe;
  case 17:
    return h_left;
  case 18:
    return wxU;
  case 19:
    return wxD;
  case 20:
    return wxT;
  case 21:
    return wxH;
  case 22:
    return start;
  case 23:
    return touched;
  }
  return 0;
}
E(count) int count(int k) {
  return k == 0 ? nelog : k == 1 ? ntouched : k == 2 ? (int)(sizeof(Params) / 4) : (int)(sizeof(Result) / 4);
}
E(city) void city(const int16_t *elev, int w, int h, int courts) {
  fire_terrain(elev, w, h);
  evac_init(pop, court, courts);
}
E(grab) void *grab(int n) { return malloc(n); }
E(edited) void edited(void) { plan_dirty = 1; }
E(defaults) void defaults(void) { fire_defaults(&P); }
E(run) void run(int n) {
  fire_plan(&P);
  fire_weather(&P);
  fire_run(&P, start, n, &R);
  fire_tally(&P, pop, &R);
  if (P.evac > 0) evac_run(&P, &R);
}

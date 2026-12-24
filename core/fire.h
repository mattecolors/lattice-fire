#ifndef FIRE_H
#define FIRE_H
#include <stddef.h>
#include <stdint.h>
enum { WATER, BARE, FOREST, GRASS, GRAZED, GREEN, SALTBUSH, CROP, HOMES, SHIELD, THINNED, HEATH, GARDEN, ROAD, NFUEL };
enum { P_NONE, P_RIM, P_SHIELD, P_RIVER, P_SEAM, P_RING, P_BELT, P_BAND, P_LANES /* only ever removed, never a cell value */ };
#define EN_W 168             /* 800 m squares: population, streets */
#define EN_H 148
#define SM_W 134             /* 1 km squares: smoke */
#define SM_H 118
#define NEVER 1e9f
#define NSTEP 180            /* weather steps */
#define DTW 600.f            /* seconds per weather step */

/* Everything a run can vary. JS and the batch driver fill the same struct by index (all floats). */
typedef struct {
  float seed;
  float t0;                  /* ignition, seconds after 06:00 */
  float t_end;
  float wind, dir_a, dir_b;  /* peak mean wind km/h at 10 m; direction it blows FROM before and after the change */
  float t_change;            /* seconds after 06:00; >= t_end for no change */
  float temp, rh;            /* day's maximum temperature, minimum humidity */
  float wall_fail;           /* share of wall segments that are dry and unmown */
  float remove;              /* bit mask of plan parts taken out: 1 << P_xxx */
  float ember_n, ember_d;    /* multipliers on ember number and distance */
  float house_catch;         /* chance that a viable ember landing among homes starts a house fire (dry day) */
  float house_embers;        /* embers thrown per burning 50 m cell of homes at 50 km/h */
  float fire_rated;          /* share of ordinary homes built fire-resistant (Hamada's f) */
  float warn_km;             /* people are told to go when fire is this close */
  float warn_delay;          /* minutes between fire getting that close and the message going out */
  float drive;               /* share of warned people who take the road; the rest walk to the block refuge */
  float depart_min;          /* mean minutes from warning to leaving home */
  float lane_cap;            /* people per hour per ordinary Green Street, outbound */
  float shield_catch;        /* like house_catch, for the Shield Rim with drenchers working */
  float lane_jump;           /* chance flame crosses a 20 m lane between facing 50 m stretches, times (1 - fire_rated) */
  float evac;                /* 0 skips smoke and evacuation */
} Params;

typedef struct {
  float burnt_ha, burnt_city_ha, homes_ha, shield_ha;
  float people_burnt;        /* people whose block burns */
  float embers, embers_inside, starts_inside;   /* embers launched; landed inside the ring from outside; fires started inside by embers */
  float first_inside;        /* when fire first burns inside the ring, seconds */
  float crossed_contact;     /* cells inside the ring reached by flame, not ember, from outside */
  float starts_homes, starts_bush, starts_grass;
  float rooms_hit;
  float farthest_ember;      /* metres, embers that started a fire */
  float warned, caught_home, caught_road, reached, walked, still_moving, clear95, courts_full;
  float worst_node, worst_node_caught;
  float overflow;
  float edge_cells;          /* burnt cells within 500 m outside the Great Ring */
} Result;

#define LIVES(f) ((f) == HOMES || (f) == GARDEN || (f) == SHIELD)
extern int *touched, ntouched, plan_dirty; extern float homes_in[];    /* burnt cells; home cells per 800 m square */
extern int W, H; extern float CELL;
extern float *arr; extern uint8_t *eff; extern uint8_t *how;
extern uint8_t *L_fuel, *L_alt, *L_part, *L_city; extern uint16_t *L_seg, *L_room; extern uint8_t *L_edge;
void fire_alloc(int w, int h, float cell);
void fire_terrain(const int16_t *e, int ew, int eh);
void fire_defaults(Params *p);
void fire_weather(const Params *p);
void fire_plan(const Params *p);
void fire_run(const Params *p, const int *cells, int n, Result *r);
void fire_tally(const Params *p, const float *pop, Result *r);
void evac_init(const float *pop, const int *courts, int nc);
void evac_run(const Params *p, Result *r);
extern float wxU[NSTEP], wxD[NSTEP], wxT[NSTEP], wxH[NSTEP];
extern float headR[NSTEP][NFUEL], ecc[NSTEP][NFUEL], wux[NSTEP], wuy[NSTEP], pign[NSTEP];
/* log of embers that landed, for drawing: launch s, land s, from, to, started a fire? */
typedef struct { float t0, t1; int from, to, lit; } Ember;
extern Ember *elog; extern int nelog, elog_cap;
/* what the page draws of smoke and people, one frame every 10 minutes from 06:00 */
extern uint8_t *h_smoke, *h_dir; extern uint16_t *h_move, *h_safe, *h_left;
#endif

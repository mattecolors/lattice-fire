// Draws one simulated fire. Everything burning, smoking, moving or lit here is read from the core's output;
// heights (land, buildings, flames) are drawn VX times real so they show from the air.
import * as THREE from 'three'
export const W = 2680,
  H = 2360,
  VX = 2.5,
  KM = 10 // world units: 1 = 100 m; a cell is half a unit
const NEVER = 1e8,
  EN = 168,
  EM = 148,
  SW = 134,
  SH = 118
const F = {
  WATER: 0,
  BARE: 1,
  FOREST: 2,
  GRASS: 3,
  GRAZED: 4,
  GREEN: 5,
  SALTBUSH: 6,
  CROP: 7,
  HOMES: 8,
  SHIELD: 9,
  THINNED: 10,
  HEATH: 11,
  GARDEN: 12,
  ROAD: 13,
}
export const cellToWorld = (x, y) => [(x - W / 2) / 2, (y - H / 2) / 2],
  worldToCell = (x, z) => [x * 2 + W / 2, z * 2 + H / 2]

/* ---------- shared GLSL */
const COMMON = /* glsl */ `
uniform highp sampler2D tArr;
uniform sampler2D tEff, tLines, tNoise, tHeat, tFlow, tSmoke;
uniform float uT, uClock, uDusk, uDay;
uniform vec3 uSun, uSunCol, uSky, uHazeCol, uCool;
uniform vec2 uWind;
uniform float uHaze, uFk; /* uFk: flames keep one brightness on screen as the exposure opens up at dusk */
#define NEVER 1.0e8
vec4 ns(vec2 p) { return texture2D(tNoise, p); }
/* a stripe pattern that settles to its average once a stripe is under about three pixels */
float stripe(float x) {
  float w = fwidth(x), v = smoothstep(.30, .5, abs(fract(x) - .5));
  return mix(v, .35, smoothstep(.12, .32, w));
}
float h21(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * .1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
int effAt(vec2 c) { return int(texelFetch(tEff, ivec2(clamp(c, vec2(0.), vec2(2679., 2359.))), 0).r * 255. + .5); }
int partAt(vec2 c) { return int(texelFetch(tEff, ivec2(clamp(c, vec2(0.), vec2(2679., 2359.))), 0).g * 255. + .5); }
/* fuel with the largest say among the four nearest cells: cuts the corners off the 50 m squares */
int fuelAt(vec2 c) {
  vec2 p = c - .5, i = floor(p), f = p - i;
  int a = effAt(i), b = effAt(i + vec2(1., 0.)), d = effAt(i + vec2(0., 1.)), e = effAt(i + 1.);
  vec4 w = vec4((1. - f.x) * (1. - f.y), f.x * (1. - f.y), (1. - f.x) * f.y, f.x * f.y);
  float wa = w.x + (b == a ? w.y : 0.) + (d == a ? w.z : 0.) + (e == a ? w.w : 0.),
        wb = w.y + (d == b ? w.z : 0.) + (e == b ? w.w : 0.) + (a == b ? w.x : 0.),
        wd = w.z + (e == d ? w.w : 0.) + (a == d ? w.x : 0.) + (b == d ? w.y : 0.);
  float m = max(max(wa, wb), max(wd, w.w));
  return m == wa ? a : m == wb ? b : m == wd ? d : e;
}
/* seconds since fire reached here, smoothed between cells; negative if it has not */
float ageAt(vec2 c) {
  vec2 p = c - .5, i = floor(p), f = p - i;
  float w = 0., a = 0.;
  for (int k = 0; k < 4; k++) {
    vec2 o = vec2(float(k & 1), float(k >> 1));
    float v = texelFetch(tArr, ivec2(clamp(i + o, vec2(0.), vec2(2679., 2359.))), 0).r,
          q = mix(1. - f.x, f.x, o.x) * mix(1. - f.y, f.y, o.y);
    if (v < NEVER) {
      w += q;
      a += q * v;
    }
  }
  return w < .42 ? -1.0e6 : uT - a / w;
}
float smokeAt(vec2 w) { return texture2D(tSmoke, vec2(w.x / 1340. + .5, w.y / 1180. + .5)).r; }
/* light left after smoke between here and the sun */
float sunThrough(vec3 p) {
  float s = 0.;
  vec2 d = uSun.xz / max(uSun.y, .12);
  s += smokeAt(p.xz + d * 4.);
  s += smokeAt(p.xz + d * 14.);
  s += smokeAt(p.xz + d * 30.) * .7;
  return exp(-min(s, 2.4) * .95);
}
vec3 hazeAt(vec3 d) {
  float mu = dot(d, uSun);
  return mix(uCool, uHazeCol, pow(.5 + .5 * mu, 3.5)) + uSunCol * pow(max(mu, 0.), 22.) * .16;
}
vec3 air(vec3 c, vec3 p) {
  vec3 r = p - cameraPosition;
  float z = length(r), hc = max(cameraPosition.y, .5), H = 15.;
  vec3 d = r / z;
  float od = z * exp(-hc / H) * (abs(r.y) > .01 ? (1. - exp(-r.y / H)) / (r.y / H) : 1.);
  return mix(c, hazeAt(d), clamp(1. - exp(-od * .0021 * uHaze), 0., .97));
}
vec3 fire(float h) {
  h = uFk * 2.6 * (1. - exp(-h / 2.6));
  return vec3(1., .25, .025) * h + vec3(.10, .085, .012) * h * h * .22;
}
`

/* ---------- ground */
const GROUND = /* glsl */ `
varying vec3 vWp;
varying vec3 vWn;
vec3 gCol, gEm, gN;
float gWater, gCrowd;
vec3 sat(vec3 c, float s) { return mix(vec3(dot(c, vec3(.3, .59, .11))), c, s); }
void ground() {
  vec2 c0 = vWp.xz * 2. + vec2(1340., 1180.), c = abs(c0 - 4.) + 4., m;
  c = vec2(2675., 2355.) - abs(vec2(2675., 2355.) - c);
  bool beyond = c0.x < 0. || c0.y < 0. || c0.x > 2679. || c0.y > 2359.;
  m = c0 * 50.;
  float px = max(fwidth(m.x), fwidth(m.y)) * 1.2, near = 1. - smoothstep(2., 26., px), mid = 1. - smoothstep(20., 170., px);
  vec4 A = ns(c * .0061), B = ns(c * .047 + A.xy * .1), C = ns(c * .33), D = ns(m / 97.), E = ns(m / 13.);
  int f0 = effAt(c), pc = partAt(c), part = pc & 15;
  bool city = (pc & 16) != 0;
  float rough = city || part == 6 ? .16 : 1.;
  vec2 wc = c + ((B.xy - .5) * .9 + (C.xy - .5) * .7) * rough;
  int f = fuelAt(wc);
  if (f == 0 || f == 13) f = f0;
  float fence = 1e3, pad = 0.;
  if (part == 6 && !city && f >= 3 && f <= 7) {
    const mat2 turn = mat2(.956, -.292, .292, .956);
    vec2 g = turn * c, sz = vec2(15., 10.), id = floor(g / sz);
    float cut = step(.55, h21(id + 5.));
    if (cut > 0.) {
      sz.x = 7.5;
      id = floor(g / sz) + 900.;
      g.x = mod(g.x, 7.5) + 0.;
      g.y = mod(g.y, 10.);
    } else
      g = mod(g, sz);
    vec2 e = min(g, sz - g) * 50.;
    fence = min(e.x, e.y);
    pad = h21(id + 31.);
    vec2 mc = transpose(turn) * ((cut > 0. ? id - 900. : id) * sz + sz * .5);
    int fc = effAt(mc);
    if ((partAt(mc) & 15) == 6 && fc >= 3 && fc <= 7) f = fc;
  }
  vec4 L = texture2D(tLines, c / vec2(2680., 2360.));
  float ring = (L.r * 255. - 128.) * 5., river = L.g * 637.5, street = L.b * 255.;
  gEm = vec3(0.);
  gN = vec3(0.);
  gWater = 0.;
  gCrowd = 0.;
  float bump = 0.;
  vec3 dry = mix(vec3(.46, .36, .19), vec3(.60, .49, .28), A.x),
       canopy = mix(vec3(.060, .068, .038), vec3(.118, .120, .070), B.y);
  float gully = smoothstep(.42, .30, abs(A.x - .5) * 1.4 + .25 * B.x);
  canopy = mix(canopy, vec3(.042, .058, .030), gully * .55);
  vec3 lawn = mix(vec3(.105, .155, .050), vec3(.185, .215, .085), B.x),
       yard = mix(vec3(.30, .255, .145), vec3(.205, .205, .095), D.y), col = dry;
  float lanes = 0.;
  bool plan = city || abs(ring) < 300.;
  if (f == 2 || f == 10 || f == 11) {
    float crown = mix(.5, D.x, mid) * mix(1., .55 + .9 * E.x, near);
    col = canopy * (.55 + 1.05 * crown) * (.75 + .5 * A.y);
    col = mix(col, vec3(.20, .165, .10), smoothstep(.60, .85, A.y) * .45);
    float tr = abs(ns(c * .021 + .37).x - .5);
    float tw = fwidth(tr) * 1.5; /* a track thinner than a pixel fades out instead of breaking into dots */
    col = mix(col, vec3(.40, .32, .21), (1. - smoothstep(.0012, .0030 + tw, tr)) * mid * .8 * smoothstep(1., .25, tw / .0042));
    if (f == 10) col = mix(col, dry * .75, smoothstep(.45, .6, D.y) * .55);
    gN.xz = (D.zw - .5) * 1.5 * mid + (B.zw - .5) * .8;
    bump = 1.;
  } else if (f == 3) {
    col = dry * (.82 + .36 * C.x) * (.85 + .3 * D.x * mid);
    float wv = ns(m / 420. - uWind * uClock * .012).x;
    col *= 1. + (wv - .5) * .3 * mid;
    gN.xz = (B.zw - .5) * .5 + (E.zw - .5) * near * .7;
    col = mix(col, canopy * 1.4, smoothstep(.66, .72, ns(c * .8).y) * step(.55, A.y) * .8);
  } else if (f == 4) {
    col = mix(dry * 1.02, vec3(.40, .37, .20), .3 + .5 * pad) * (.84 + .16 * C.x + .14 * A.y);
    col *= 1. - .10 * mid * smoothstep(.55, .75, D.y);
  } else if (f == 6) { /* solar rows over saltbush: glass, gravel and a service track */
    vec2 q = vec2(dot(m, vec2(.956, -.292)), dot(m, vec2(.292, .956)));
    float row = stripe(q.y / 12.), glass = mix(.62, smoothstep(.36, .44, row), 1. - smoothstep(3., 9., px));
    vec3 soil = mix(vec3(.31, .30, .20), dry * .62, C.x), pane = mix(vec3(.030, .042, .066), vec3(.050, .066, .092), pad);
    float track = 1. - smoothstep(4., 6. + px, abs(mod(q.x, 260.) - 130.));
    col = mix(soil, pane, glass * (1. - track));
    if (pad < .34) {
      col = mix(vec3(.25, .27, .20), vec3(.33, .32, .24), D.x) * (.8 + .4 * C.x);
      glass = 0.;
    }
    gWater = glass * .20 * (1. - track);
  } else if (f == 7) {
    vec2 q = vec2(dot(m, vec2(.956, -.292)), dot(m, vec2(.292, .956)));
    float vine = step(.5, pad), row = stripe((vine > .5 ? q.x : q.y) / (vine > .5 ? 9. : 26.));
    row = mix(.5, row, 1. - smoothstep(3., 10., px * (vine > .5 ? 1. : .4)));
    vec3 stubble = mix(vec3(.42, .34, .18), vec3(.36, .27, .15), fract(pad * 7.)),
         leaf = mix(vec3(.150, .165, .070), vec3(.205, .205, .090), fract(pad * 11.));
    col = mix(stubble, leaf, vine) * (.80 + .34 * row) * (.86 + .28 * C.x);
  } else if (f == 5) {
    col = lawn;
    if (!city && ring < -140.) {
      col = mix(vec3(.10, .19, .10), vec3(.06, .13, .13), step(.5, B.x));
      gWater = step(.5, B.x) * .35;
    }
    col *= .86 + .28 * mix(.5, stripe(m.x / 11.), part == 0 ? .5 : 0.);
    col *= .8 + .4 * D.x;
    if (part == 4) col = mix(col, canopy * 1.7, smoothstep(.52, .6, ns(m / 260.).y) * .7);
  } else if (f == 12) {
    col = mix(yard, lawn, .3 * D.x) * (.75 + .5 * D.y);
  } else if (f == 8 || f == 9 || f == 13) {
    col = mix(vec3(.20, .185, .165), vec3(.265, .24, .21), h21(floor(m / 40.)) * .7 + .3 * D.x);
    if (f == 8) {
      col = mix(col, yard, .72 * smoothstep(.40, .56, C.y));
      vec2 q = abs(fract(c / 4.) - .5) * 200.;
      lanes = max(smoothstep(88., 91., q.x), smoothstep(88., 91., q.y));
      col = mix(col, vec3(.15, .165, .10), lanes * .75);
    }
  }
  if (f0 == 9) {
    vec2 b = floor(m / 50. + .001), q = abs(fract(m / 50.) - .5) * 50.;
    float k = h21(b), court = 1. - smoothstep(9. - px * .2, 10. + px * .4, max(q.x, q.y));
    vec3 roof = mix(vec3(.27, .235, .175), mix(vec3(.17, .150, .115), lawn * .9, step(.62, fract(k * 7.))), k);
    col = mix(roof * (.85 + .25 * D.x), mix(lawn, canopy * 1.5, step(.4, k)), court * .8);
    col *= 1. - .35 * smoothstep(19., 23., max(q.x, q.y));
  } /* Shield blocks: concrete round a planted court */
  if (f0 == 9 && ring > 0.) {
    vec2 q = mod(c, 16.) * 50.;
    float d = min(abs(q.x - 75.), abs(q.y - 75.));
    vec3 s = d < 8. ? vec3(.075, .075, .08) : d < 22. ? vec3(.23, .21, .185) * (.85 + .3 * D.x) : col;
    if (d < .35) s = mix(s, vec3(.55), near * step(.5, fract((m.x + m.y) / 9.)));
    if (abs(d - 8.) < .3) s = mix(s, vec3(.42), near);
    col = s;
  } /* streets through the Shield, one every 800 m */
  if (fence < 400.) {
    float w = 3. + px * .55;
    col = mix(col, vec3(.33, .28, .19), (1. - smoothstep(w, w + 1.5 + px * .5, fence)) * .75);
    float belt = step(.62, fract(pad * 5.3)) * smoothstep(.40, .55, D.x);
    col = mix(col, canopy * 1.25, belt * (1. - smoothstep(14., 18. + px, abs(fence - 14.))) * .85);
    if (fence < 26.) gWater *= .2;
  }
  /* strips drawn from the plan's cross-sections */
  if (city && part == 3 && river < 330.) {
    float d = river;
    vec3 s = lawn * (.9 + .2 * D.x);
    if (d < 120.) {
      gWater = 1.;
      s = vec3(.012, .028, .034);
    } else if (d < 200.) {
      s = canopy * 1.5 * (.6 + .9 * mix(.5, D.x, mid));
      gN.xz = (D.zw - .5) * mid;
    } else if (d < 275.) {
      s = lawn * 1.12;
      if (abs(d - 238.) < 2.5) s = vec3(.42, .37, .29);
    } else if (d < 300.)
      s = vec3(.10, .10, .105);
    else
      s = vec3(.27, .245, .21);
    col = s;
  }
  if (plan && ring > -135. && ring < 285. && (part == 1 || ring > 0.) && part != 2) {
    float d = ring;
    vec3 s = lawn;
    if (d < 0.) s = mix(vec3(.31, .30, .15), vec3(.24, .28, .11), D.x);
    if (d > -70. && d < -52.) {
      s = vec3(.015, .035, .045);
      gWater = 1.;
    }
    if (d >= 0. && d < 30.) {
      s = vec3(.075, .075, .08);
      if (abs(d - 15.) < .6 || abs(abs(d - 15.) - 13.) < .3) s = mix(s, vec3(.62), near);
    } else if (d >= 30. && d < 90.) {
      float row = stripe(d / 10.);
      s = mix(vec3(.10, .14, .055), vec3(.25, .225, .12), row);
      gN.xz = (D.zw - .5) * mid;
    } else if (d >= 90. && d < 150.) {
      gWater = .8 * smoothstep(.42, .55, C.x);
      s = mix(vec3(.09, .15, .06), vec3(.02, .045, .05), gWater);
    } else if (d >= 150. && d < 230.)
      s = lawn * 1.1;
    else if (d >= 230. && d < 260.)
      s = vec3(.085, .085, .09);
    else if (d >= 260.)
      s = vec3(.36, .34, .31);
    col = s;
    if (d > 30.) gN.xz += (C.zw - .5) * .2;
  }
  float isStreet = 0.;
  if (city && street < 60. && part != 3 && part != 1 && f0 != 0) {
    float d = street, aa = px * .7 + .4;
    vec3 s = d < 8. ? vec3(.082, .082, .088) : vec3(.105, .15, .06) * (.7 + .8 * mix(.5, E.x, near));
    if (d < .5 + aa * .2) s = mix(s, vec3(.5), near * step(.5, fract((m.x + m.y) / 9.)));
    float w = 1. - smoothstep(16. - aa, 20. + aa, d);
    col = mix(col, s, w);
    isStreet = 1. - smoothstep(8. - aa, 9. + aa, d);
  }
  if (beyond) {
    city = false;
    if (f == 8 || f == 9 || f == 13 || f == 12) {
      f = 4;
      f0 = 4;
    }
  }
  if (f0 == 0 && !city) {
    float coast = 0.;
    for (int k = 0; k < 4; k++) {
      vec2 o = vec2(k < 2 ? 1. : -1., (k & 1) == 0 ? 1. : -1.) * 2.2;
      if (effAt(c + o + (C.xy - .5) * 2.) != 0) coast += .25;
    }
    gWater = 1.;
    col = mix(vec3(.010, .034, .046), vec3(.03, .10, .095), smoothstep(0., 1., coast) * .8 + .1 * A.x);
    float foam = smoothstep(.55, .8, coast + .35 * ns(m / 60. + uClock * .01).x) * mid;
    col = mix(col, vec3(.55, .56, .53), foam * .5);
    gWater -= foam * .6;
  }
  if (gWater > .5) {
    vec2 q = m / 31.;
    float r = uClock * .05;
    vec4 w1 = ns(q * .31 + uWind * r * .4), w2 = ns(q * 1.7 - uWind.yx * r * .5), w3 = ns(m / 900. + uWind * r * .05);
    gN.xz = ((w1.zw - .5) * .22 * mix(.35, 1., mid) + (w2.zw - .5) * .16 * near + (w3.zw - .5) * .10);
  }
  /* burnt ground: black, then grey ash, with seams that smoulder for hours */
  vec2 bc = c + (C.xy - .5) * 1.3 + (B.xy - .5) * 1.;
  float age = beyond ? -1.0e6 : ageAt(bc);
  bool wood = f == 2 || f == 10 || f == 11, built = f == 8 || f == 9 || f == 12;
  if (age > 0. && gWater < .5 && f != 5 && f != 13) {
    float ash = smoothstep(200., 2600., age), k = built ? smoothstep(600., 4000., age) * .75 : 1.;
    vec3 b = mix(vec3(.012, .011, .010), mix(vec3(.050, .046, .043), vec3(.115, .108, .10), D.x * D.x + .25 * C.y), ash * .85);
    if (wood) b *= .65 + .6 * E.x * near + .25 * D.x;
    col = mix(col, b, k);
    /* embers glow in a few clusters just behind the edge and die down within the hour or two */
    float knot = smoothstep(.60, .74, ns(c * .043 + .17).x), sm = knot * smoothstep(.62, .80, D.y) * mix(.35, 1., mid);
    float coals = (wood ? 1. : built ? .9 : .10) * exp(-age / (built ? 5200. : 2100.));
    gEm += vec3(1., .22, .03) * sm * coals * 1.3 * (.7 + .6 * ns(m / 40. + uClock * .03).x);
  }
  /* the front itself, as a line of light that stays at least a couple of pixels wide */
  float life = built ? 3600. : wood ? 520. : 260.;
  if (age > 0. && gWater < .5) {
    float wpx = fwidth(age), tail = max(life, min(wpx * 2.4, 2100.)), a = age / tail;
    if (a < 1.) {
      float n = ns(m / 75. + vec2(uClock * .07, -uClock * .11)).x, n2 = ns(m / 22. - uClock * .16).y;
      float q = pow(1. - a, 1.7) * (.35 + 1.3 * n * mix(.8, n2 + .3, near));
      gEm += fire(q * (wood ? 4.2 : built ? 1.3 * step(.45, n) : 3.4));
    }
  }
  /* light from the flames on whatever is near them */
  float heat = beyond ? 0. : texture2D(tHeat, c / vec2(2680., 2360.)).r;
  gEm += (col * 1.6 + .006) * uFk * vec3(1., .33, .08) * heat * 3.2;
  /* street lamps and headlights once the sun is low; traffic is the modelled flow on this street */
  vec4 fl = texelFetch(tFlow, ivec2(clamp(c / 16., vec2(0.), vec2(167., 147.))), 0);
  if (isStreet > 0.) {
    vec2 g = vec2(dFdx(street), dFdy(street));
    vec2 gs = vec2(texture2D(tLines, (c + vec2(.7, 0.)) / vec2(2680., 2360.)).b -
                       texture2D(tLines, (c - vec2(.7, 0.)) / vec2(2680., 2360.)).b,
                   texture2D(tLines, (c + vec2(0., .7)) / vec2(2680., 2360.)).b -
                       texture2D(tLines, (c - vec2(0., .7)) / vec2(2680., 2360.)).b);
    bool ew = abs(gs.y) > abs(gs.x);
    float along = ew ? m.x : m.y, lane = floor(street / 4.);
    int dir = int(fl.r * 255. + .5) & 127;
    float amt = fl.g;
    float sgn = (dir == 0 || dir == 1) ? 1. : -1.;
    float gap = mix(90., 11., sqrt(amt)), sp = mix(13., 5., amt),
          x = along / gap - sgn * uClock * sp * 2.2 / gap + lane * .37 + .5 * sin(along / 310. + lane), id = floor(x),
          on = step(h21(vec2(id, lane + 7.)), min(1., amt * 2.5)) * step(.004, amt);
    float dot1 = smoothstep(.5, .3, abs(fract(x) - .5) * gap / 5.) * smoothstep(1.7, 1.2, abs(mod(street, 4.) - 2.)) * on * near,
          avg = min(1., amt * 1.6) * step(.004, amt);
    vec3 car = mix(vec3(.75, .72, .66), vec3(1., .78, .5), uDusk);
    col = mix(col, mix(vec3(.5), vec3(.12, .13, .16), step(.45, h21(vec2(id, 3.)))), dot1 * (1. - uDusk));
    gEm += car * (dot1 * (1.6 * uDusk) + avg * (1. - near) * (.04 + .9 * uDusk)) * isStreet;
  }
  if (city && uDusk > .01 && gWater < .5) {
    float lamp = 0.;
    if (street < 14.) {
      vec2 g2 = fract(m / 34.) - .5;
      lamp = exp(-dot(g2, g2) * 26.) * near * 2.2 + 1.5 * (1. - near) * (.5 + D.x);
    }
    float lived = fl.b;
    gEm += vec3(1., .62, .28) * lamp * uDusk * .32 * (age > 0. ? .1 : 1.) +
           vec3(1., .66, .36) * uDusk * .045 * lived * float(built) * (age > 0. ? 0. : 1.);
  }
  /* people who have reached a refuge, one mark per person at close range */
  float full = fl.a;
  if ((pc & 32) != 0)
    for (int k = 0; k < 9; k++) {
      vec4 q =
          texelFetch(tFlow, ivec2(clamp(c / 16. + vec2(float(k % 3) - 1., float(k / 3) - 1.), vec2(0.), vec2(167., 147.))), 0);
      if (q.r > .45) full = q.a;
    }
  if (city && f0 == 5 && (part == 0 || (pc & 32) != 0) && full > .004) {
    vec2 mj = m + (E.xy - .5) * 7.;
    mj.x += 1.3 * floor(mj.y / 2.2);
    vec2 g = floor(mj / 2.2), o = vec2(h21(g), h21(g + 9.));
    float d = length(fract(mj / 2.2) - .28 - .44 * o), on = step(h21(g + 3.), sqrt(full) * .95) * smoothstep(.34, .22, d);
    vec3 cl = mix(vec3(.05, .055, .075), mix(vec3(.50, .46, .40), vec3(.50, .13, .08), step(.72, o.y)), step(.35, o.x));
    float cn = 1. - smoothstep(.5, 2.6, px);
    col = mix(col, cl, on * cn);
    col = mix(col, vec3(.20, .17, .15), full * .62 * (1. - cn) * (.6 + .8 * D.x));
    gCrowd = full;
    gEm += vec3(1., .8, .55) * full * uDusk * .10;
  }
  if (beyond) {
    float k = smoothstep(260., 620., cameraPosition.y);
    col = mix(col, vec3(.030, .027, .024), k);
    gWater *= 1. - k;
  } /* from high up the simulated map stands alone */
  gCol = col;
  if (gWater < .5) gN.xz += (E.zw - .5) * near * .35;
}
`

const BUILD_V = /* glsl */ `
attribute vec2 iPos;
attribute vec3 iDim;
attribute float iRot;
attribute vec3 iWall, iRoof;
attribute float iY;
varying vec3 vWp, vWn, vDim, vWall, vRoof, vL;
varying float vAge, vSeed;
varying vec2 vC;
uniform highp sampler2D tArr;
uniform float uT;
float cellAge(vec2 c) {
  float b = 2.0e8;
  for (int k = 0; k < 5; k++) {
    vec2 o = k == 0 ? vec2(0.) : vec2((k & 1) == 0 ? .9 : -.9, k < 3 ? .9 : -.9);
    b = min(b, texelFetch(tArr, ivec2(c + o), 0).r);
  }
  return b < 1.0e8 ? uT - b : -1.0e6;
}
`
const BUILD_POS = /* glsl */ `
vC = iPos; vDim = iDim; vWall = iWall; vRoof = iRoof; vL = position; vSeed = fract(sin(dot(iPos, vec2(12.9898, 78.233))) * 43758.5453); vAge = cellAge(iPos);
vec3 q = position; float part = floor(q.y * .5 + .001); float up = q.y - part * 2.; 
#ifdef DETAIL
float hs = fract(vSeed * 7.13 + part * .618); float tall = mix(.62, 1.12, hs); q.y = up * tall; 
#else
q.y = up;
#endif
float fall = vAge > 5400. ? .55 : 1.; q.y *= fall;
float cs = cos(iRot), sn = sin(iRot); vec2 h = vec2(q.x * iDim.x, q.z * iDim.y) * .01; vec3 transformed = vec3((iPos.x - 1340.) * .5 + h.x * cs - h.y * sn, iY + q.y * iDim.z * .01 * ${VX.toFixed(1)}, (iPos.y - 1180.) * .5 + h.x * sn + h.y * cs);
vWp = transformed; vL.y = up;
`
const BUILD_F = /* glsl */ `
varying vec3 vWp, vWn, vDim, vWall, vRoof, vL;
varying float vAge, vSeed;
varying vec2 vC;
vec3 gCol, gEm, gN;
float gWater, gCrowd;
void ground() {
  gN = vec3(0.);
  gWater = 0.;
  gEm = vec3(0.);
  vec3 n = normalize(vWn);
  bool roof = n.y > .5;
  vec2 m = roof ? vec2(vL.x * vDim.x, vL.z * vDim.y) : vec2(abs(n.x) > abs(n.z) ? vWp.z * 100. : vWp.x * 100., vL.y * vDim.z);
  float px = max(fwidth(m.x), fwidth(m.y)), near = 1. - smoothstep(.7, 5., px);
  vec4 N = texture2D(tNoise, m / 61. + vSeed), M = texture2D(tNoise, m / 9. + vSeed);
  vec4 fl = texelFetch(tFlow, ivec2(clamp(vC / 16., vec2(0.), vec2(167., 147.))), 0);
  vec3 wall = mix(vec3(dot(vWall, vec3(.33))), vWall, .62) * (.86 + .22 * N.x);
  if (roof) {
    float t = fract(vSeed * 5.3);
    vec2 g = fract(m / 6.) - .5;
    float grid = step(.43, max(abs(g.x), abs(g.y)));
    if (vDim.x < 30.) grid = step(.62, fract((abs(n.x) > abs(n.z) ? m.y : m.x) / 1.1)) * .6;
    vec3 rf = mix(vec3(dot(vRoof, vec3(.33))), vRoof, .7);
    rf = mix(rf, vec3(.20, .19, .175), .28 + .3 * step(.6, fract(vSeed * 31.7)));
    gCol = rf * (.72 + .5 * N.x);
    if (vRoof.g > vRoof.r * 1.25 && vRoof.g > vRoof.b * 1.2)
      gCol *= .55 + .8 * M.x;
    else
      gCol = mix(gCol, gCol * .55, grid * near * .7);
    float edge = max(abs(vL.x), abs(vL.z));
    gCol *= edge > .465 ? 1.25 : 1.;
  } else {
    bool small = vDim.x < 30.;
    vec2 b = small ? vec2(3.2, 2.9) : vec2(3.6, 3.3), q = m / b, f = fract(q), id = floor(q);
    float glass = step(.16, f.x) * step(f.x, .84) * step(.28, f.y) * step(f.y, .86);
    float r = h21(id + floor(vSeed * 971.));
    glass *= step(id.y + 1.35, vDim.z / b.y);
    if (small) glass *= step(.45, h21(id * 1.7 + vSeed));
    float slab = smoothstep(.05, .0, abs(f.y - .04));
    vec3 pane =
        mix(vec3(.045, .055, .065),
            uSky * .5 + uSunCol * pow(max(0., dot(reflect(normalize(vWp - cameraPosition), n), uSun)), 24.) * .5, .35 + .5 * r);
    float g = mix(.42, glass, near);
    gCol = mix(wall, pane, g * .86);
    gCol *= 1. - slab * .25 * near;
    float lived = fl.b, lit = step(1. - .42 * lived, r) * uDusk * (vAge > 0. ? 0. : 1.);
    gEm += mix(vec3(1., .63, .30), vec3(.95, .85, .68), h21(id * 3.1)) * lit * mix(1.15, glass * 1.5, near) * .95;
    gCol *= mix(.50, 1., smoothstep(0., .5, vL.y * vDim.z / 22.));
  } /* streets are darker at the bottom of the walls */
  if (vAge > 0.) {
    float k = smoothstep(200., 3600., vAge), a = vAge / 5400.;
    gCol = mix(gCol, vec3(.020, .018, .017) + .05 * N.x * k, .35 + .6 * k);
    if (a < 1.) {
      float n2 = texture2D(tNoise, m / 34. + vec2(0., -uClock * .16)).x,
            n3 = texture2D(tNoise, m / 11. + vec2(uClock * .05, -uClock * .4)).y, env = smoothstep(0., .06, a) * pow(1. - a, .8),
            body = smoothstep(.40, .82, n2 * .7 + n3 * .42);
      vec2 f = fract(m / vec2(3.4, 3.1));
      float hole = step(.18, f.x) * step(f.x, .82) * step(.2, f.y);
      gEm += fire(
          env * (roof ? body * 2.0 : mix(body * .62, hole * (.35 + 1.5 * n3) * smoothstep(.34, .6, n2) * 1.5 + body * .3, near)));
    } else
      gEm += vec3(1., .2, .03) * smoothstep(.66, .8, M.y) * smoothstep(.45, .7, N.y) * exp(-(vAge - 5400.) / 9000.) * .4;
  }
  float heat = texture2D(tHeat, (vWp.xz * 2. + vec2(1340., 1180.)) / vec2(2680., 2360.)).r;
  vec2 e = vec2(2.2, 0.);
  vec2 u = (vWp.xz * 2. + vec2(1340., 1180.)) / vec2(2680., 2360.), s = vec2(1. / 268., 1. / 236.);
  vec3 toward = vec3(texture2D(tHeat, u + vec2(s.x, 0.) * 1.5).r - texture2D(tHeat, u - vec2(s.x, 0.) * 1.5).r, .0,
                     texture2D(tHeat, u + vec2(0., s.y) * 1.5).r - texture2D(tHeat, u - vec2(0., s.y) * 1.5).r);
  float face = roof ? .5 : clamp(.35 + dot(n, toward) / (length(toward) + .02), 0., 1.4);
  gEm += (gCol + .01) * uFk * vec3(1., .33, .08) * heat * 2.4 * face;
}
`

/* rewires three's Lambert material: our colour, normal, emission, smoke shade and water; its lights and shadows */
function lambert(U, kind, defines = {}) {
  const m = new THREE.MeshLambertMaterial()
  m.defines = { ...defines }
  m.onBeforeCompile = s => {
    Object.assign(s.uniforms, U)
    s.vertexShader =
      (kind === 'ground' ? 'varying vec3 vWp, vWn;\n' : BUILD_V) +
      s.vertexShader
        .replace(
          '#include <beginnormal_vertex>',
          kind === 'ground'
            ? '#include <beginnormal_vertex>\nvWn = normal;'
            : `#include <beginnormal_vertex>\n{ float a = cos(iRot), b = sin(iRot); objectNormal = vec3(normal.x * a - normal.z * b, normal.y, normal.x * b + normal.z * a); } vWn = objectNormal;`,
        )
        .replace('#include <begin_vertex>', kind === 'ground' ? '#include <begin_vertex>\nvWp = position;' : BUILD_POS)
    s.fragmentShader =
      COMMON +
      (kind === 'ground' ? GROUND : BUILD_F) +
      '\n' +
      s.fragmentShader
        .replace('#include <color_fragment>', 'ground(); diffuseColor.rgb = gCol;')
        .replace(
          '#include <normal_fragment_maps>',
          'normal = normalize((viewMatrix * vec4(normalize(vWn + vec3(gN.x, 0., gN.z)), 0.)).xyz);',
        )
        .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += gEm;')
        .replace(
          '#include <opaque_fragment>',
          /* glsl */ `
float thru = sunThrough(vWp);
outgoingLight = reflectedLight.directDiffuse * thru + reflectedLight.indirectDiffuse * mix(.45, 1., thru) + totalEmissiveRadiance;
if (gWater > .05) {
  vec3 V = normalize(vWp - cameraPosition), Nw = normalize(vec3(gN.x, 1., gN.z)), Rr = reflect(V, Nw);
  Rr.y = abs(Rr.y);
  float fr = .02 + .98 * pow(1. - max(0., dot(-V, Nw)), 5.);
  vec3 sky = mix(uHazeCol, uSky, pow(clamp(Rr.y, 0., 1.), .45));
  sky += uSunCol * (pow(max(0., dot(Rr, uSun)), 340.) * 9. + pow(max(0., dot(Rr, uSun)), 24.) * .22) * thru;
  vec2 u = (vWp.xz * 2. + vec2(1340., 1180.)) / vec2(2680., 2360.);
  vec2 rd = normalize(Rr.xz + 1e-4) / vec2(1340., 1180.);
  float gl = 0.;
  for (int k = 1; k < 6; k++) gl += texture2D(tHeat, u + rd * float(k) * 11.).r / float(k + 1);
  sky += vec3(1., .33, .08) * gl * .55;
  outgoingLight = mix(outgoingLight, sky, clamp(fr * 1.05, 0., 1.) * min(1., gWater));
}
outgoingLight = air(outgoingLight, vWp);
#include <opaque_fragment>
`,
        )
        .replace('#include <tonemapping_fragment>', '')
        .replace('#include <colorspace_fragment>', '')
  }
  m.customProgramCacheKey = () => kind + JSON.stringify(defines)
  return m
}

/* ---------- noise */
function noise2(n = 512) {
  // rg: two octaves-summed fields, ba: slope of the first. Tiles.
  const mk = seed => {
    let s = seed
    const rnd = () => ((s = (Math.imul(s, 1664525) + 1013904223) | 0) >>> 0) / 4294967296,
      out = new Float32Array(n * n)
    let amp = 0.5,
      tot = 0
    for (let c = 8; c <= n / 2; c *= 2) {
      const g = new Float32Array(c * c)
      for (let i = 0; i < c * c; i++) g[i] = rnd()
      tot += amp
      for (let y = 0; y < n; y++) {
        const v = (y / n) * c,
          j = v | 0
        let f = v - j
        f = f * f * (3 - 2 * f)
        for (let x = 0; x < n; x++) {
          const u = (x / n) * c,
            i = u | 0
          let e = u - i
          e = e * e * (3 - 2 * e)
          const i1 = (i + 1) % c,
            j1 = (j + 1) % c
          out[y * n + x] +=
            amp *
            ((g[j * c + i] * (1 - e) + g[j * c + i1] * e) * (1 - f) +
              (g[j1 * c + i] * (1 - e) + g[j1 * c + i1] * e) * f)
        }
      }
      amp *= 0.55
    }
    let a = 9,
      b = -9
    for (const v of out) {
      a = Math.min(a, v)
      b = Math.max(b, v)
    }
    for (let i = 0; i < out.length; i++) out[i] = Math.min(1, Math.max(0, ((out[i] - a) / (b - a) - 0.5) * 1.35 + 0.5))
    return out
  }
  const A = mk(7),
    B = mk(99),
    d = new Uint8Array(n * n * 4)
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const i = y * n + x,
        gx = A[y * n + ((x + 1) % n)] - A[y * n + ((x + n - 1) % n)],
        gy = A[((y + 1) % n) * n + x] - A[((y + n - 1) % n) * n + x]
      d.set(
        [A[i] * 255, B[i] * 255, 127.5 - gx * 900, 127.5 - gy * 900].map(v => Math.max(0, Math.min(255, v))),
        i * 4,
      )
    }
  const t = new THREE.DataTexture(d, n, n)
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.magFilter = THREE.LinearFilter
  t.minFilter = THREE.LinearMipmapLinearFilter
  t.generateMipmaps = true
  t.anisotropy = 4
  t.needsUpdate = true
  return t
}
function noise3(n = 48) {
  let s = 5
  const rnd = () => ((s = (Math.imul(s, 1664525) + 1013904223) | 0) >>> 0) / 4294967296,
    d = new Float32Array(n ** 3)
  let amp = 0.55
  for (const c of [3, 6, 12, 24]) {
    const pts = new Float32Array(c ** 3 * 3).map(rnd),
      g = n / c // inverted cell noise: billows
    for (let z = 0; z < n; z++)
      for (let y = 0; y < n; y++)
        for (let x = 0; x < n; x++) {
          const cx = (x / g) | 0,
            cy = (y / g) | 0,
            cz = (z / g) | 0
          let best = 9
          for (let k = -1; k < 2; k++)
            for (let j = -1; j < 2; j++)
              for (let i = -1; i < 2; i++) {
                const q = (((cz + k + c) % c) * c + ((cy + j + c) % c)) * c + ((cx + i + c) % c),
                  dx = cx + i + pts[q * 3] - x / g,
                  dy = cy + j + pts[q * 3 + 1] - y / g,
                  dz = cz + k + pts[q * 3 + 2] - z / g
                best = Math.min(best, dx * dx + dy * dy + dz * dz)
              }
          d[(z * n + y) * n + x] += amp * (1 - Math.min(1, Math.sqrt(best)))
        }
    amp *= 0.5
  }
  let hi = 0
  for (const v of d) hi = Math.max(hi, v)
  const t = new THREE.Data3DTexture(
    Uint8Array.from(d, v => (v / hi) * 255),
    n,
    n,
    n,
  )
  t.format = THREE.RedFormat
  t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping
  t.minFilter = t.magFilter = THREE.LinearFilter
  t.unpackAlignment = 1
  t.needsUpdate = true
  return t
}

/* ---------- sun over Melbourne on 7 February, clock in hours (UTC+11) */
export function sunAt(clock) {
  const D = Math.PI / 180,
    dec = -15.6 * D,
    lat = -37.8 * D,
    ha = (clock - 1.57 - 12) * 15 * D,
    se = Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(ha),
    el = Math.asin(se)
  const az = Math.atan2(
    -Math.cos(dec) * Math.sin(ha),
    Math.sin(dec) * Math.cos(lat) - Math.cos(dec) * Math.sin(lat) * Math.cos(ha),
  )
  return { el: el / D, dir: new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)) }
}

export function createScene(canvas, city, tier = 'high') {
  const Q = {
    high: { pr: 1.5, msaa: 4, shadow: 2048, steps: 40, smokeDiv: 3, trees: 9000, flames: 5000, plumes: 70, detail: 1 },
    low: { pr: 1, msaa: 0, shadow: 0, steps: 18, smokeDiv: 5, trees: 1800, flames: 1200, plumes: 26, detail: 0 },
    film: { pr: 1, msaa: 4, shadow: 3072, steps: 44, smokeDiv: 3, trees: 14000, flames: 9000, plumes: 110, detail: 1 },
  }[tier]
  const gl = new THREE.WebGLRenderer({
    canvas,
    antialias: false,
    powerPreference: 'high-performance',
    preserveDrawingBuffer: tier === 'film',
  })
  gl.toneMapping = THREE.NoToneMapping
  gl.outputColorSpace = THREE.LinearSRGBColorSpace
  gl.info.autoReset = false
  gl.shadowMap.enabled = !!Q.shadow
  gl.shadowMap.type = THREE.PCFSoftShadowMap
  gl.shadowMap.autoUpdate = false
  const scene = new THREE.Scene(),
    cam = new THREE.PerspectiveCamera(34, 1, 0.12, 2600)

  const rnd = (a, b) => {
    let h = (Math.imul(a, 374761393) + Math.imul(b, 668265263)) | 0
    h = Math.imul(h ^ (h >>> 13), 1274126177)
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296
  }
  /* textures */
  const tex = (d, w, h, f, t, filt = THREE.NearestFilter) => {
    const x = new THREE.DataTexture(d, w, h, f, t)
    x.minFilter = x.magFilter = filt
    x.unpackAlignment = 1
    x.needsUpdate = true
    return x
  }
  const arrD = new Float32Array(W * H).fill(1e9),
    effD = new Uint8Array(W * H * 2),
    heatD = new Float32Array(268 * 236),
    flowD = new Uint8Array(EN * EM * 4),
    smokeD = new Float32Array(SW * SH)
  for (let i = 0; i < W * H; i++) {
    effD[i * 2] = city.fuel[i]
    effD[i * 2 + 1] = city.part[i] | (city.city[i] << 4)
  }
  const lawn = new Set()
  for (const [x, y] of city.pins.courts)
    for (let b = -6; b < 7; b++)
      for (let a = -6; a < 7; a++) {
        const i = (Math.round(y) + b) * W + Math.round(x) + a
        if (Math.hypot(a, b) < 6.5 && city.fuel[i] === 5 && (city.part[i] === 0 || city.part[i] === 4)) {
          effD[i * 2 + 1] |= 32
          lawn.add(i)
        }
      }
  const half = a => {
    const o = new Uint16Array(a.length)
    for (let i = 0; i < a.length; i++) o[i] = THREE.DataUtils.toHalfFloat(a[i])
    return o
  }
  const heatH = new Uint16Array(268 * 236),
    smokeH = new Uint16Array(SW * SH),
    smokeS = new Float32Array(SW * SH)
  const tArr = tex(arrD, W, H, THREE.RedFormat, THREE.FloatType),
    tEff = tex(effD, W, H, THREE.RGFormat, THREE.UnsignedByteType),
    tHeat = tex(heatH, 268, 236, THREE.RedFormat, THREE.HalfFloatType, THREE.LinearFilter),
    tFlow = tex(flowD, EN, EM, THREE.RGBAFormat, THREE.UnsignedByteType),
    tSmoke = tex(smokeH, SW, SH, THREE.RedFormat, THREE.HalfFloatType, THREE.LinearFilter)
  const tLines = tex(city.lines, W, H, THREE.RGBAFormat, THREE.UnsignedByteType, THREE.LinearFilter),
    tNoise = noise2(),
    tVol = noise3()
  const v3 = (r, g, b) => ({ value: new THREE.Vector3(r, g, b) }),
    U = {
      tArr: { value: tArr },
      tEff: { value: tEff },
      tLines: { value: tLines },
      tNoise: { value: tNoise },
      tHeat: { value: tHeat },
      tFlow: { value: tFlow },
      tSmoke: { value: tSmoke },
      uT: { value: 0 },
      uClock: { value: 0 },
      uDusk: { value: 0 },
      uDay: { value: 1 },
      uSun: v3(0, 1, 0),
      uSunCol: v3(1, 1, 1),
      uSky: v3(0.3, 0.4, 0.5),
      uHazeCol: v3(0.6, 0.5, 0.4),
      uCool: v3(0.3, 0.35, 0.4),
      uWind: { value: new THREE.Vector2(1, 0) },
      uHaze: { value: 1.5 },
      uFk: { value: 1 },
    }

  /* land */
  const EW = 336,
    EH = 296,
    ez = city.elev,
    heightAt = (x, z) => {
      const u = Math.min(EW - 1.001, Math.max(0, (x / 1340 + 0.5) * (EW - 1))),
        v = Math.min(EH - 1.001, Math.max(0, (z / 1180 + 0.5) * (EH - 1))),
        i = u | 0,
        j = v | 0,
        a = u - i,
        b = v - j
      return (
        (((ez[j * EW + i] * (1 - a) + ez[j * EW + i + 1] * a) * (1 - b) +
          (ez[(j + 1) * EW + i] * (1 - a) + ez[(j + 1) * EW + i + 1] * a) * b) /
          100) *
        VX
      )
    }
  {
    const mat = lambert(U, 'ground')
    {
      const g = new THREE.PlaneGeometry(1340, 1180, EW - 1, EH - 1)
      g.rotateX(-Math.PI / 2)
      const p = g.attributes.position
      for (let k = 0; k < p.count; k++) p.setY(k, (ez[k] / 100) * VX)
      g.computeVertexNormals()
      const m = new THREE.Mesh(g, mat)
      m.receiveShadow = true
      m.frustumCulled = false
      scene.add(m)
    }
    /* past the edge of the map the land is mirrored, only as a backdrop: nothing out there is simulated */
    const fold = (v, h) => h - Math.abs(h - Math.abs(v))
    for (const [dx, dz] of [
      [-1, -1],
      [0, -1],
      [1, -1],
      [-1, 0],
      [1, 0],
      [-1, 1],
      [0, 1],
      [1, 1],
    ]) {
      const g = new THREE.PlaneGeometry(1340, 1180, 66, 58)
      g.rotateX(-Math.PI / 2)
      g.translate(dx * 1340, 0, dz * 1180)
      const p = g.attributes.position
      for (let k = 0; k < p.count; k++)
        p.setY(k, heightAt(fold(p.getX(k) + 670, 1340) - 670, fold(p.getZ(k) + 590, 1180) - 590))
      g.computeVertexNormals()
      g.computeBoundingSphere()
      const m = new THREE.Mesh(g, mat)
      scene.add(m)
    }
    const under = new THREE.Mesh(
      new THREE.PlaneGeometry(4020, 3540).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0x34351f }),
    )
    under.position.y = -4
    scene.add(under)
  }

  /* buildings: plain boxes by tile, and a finer version of the nearest few thousand */
  const nb = city.buildings.length / 9,
    B = city.buildings,
    bu = new Uint16Array(B.buffer, B.byteOffset, B.length),
    TILE = 128,
    tiles = new Map(),
    S = new THREE.Vector3()
  const box = parts => {
    const pos = [],
      nor = [],
      idx = []
    parts.forEach(([x0, x1, z0, z1, h, id]) => {
      const q = (a, b, c, d, n) => {
        const k = pos.length / 3
        ;[a, b, c, d].forEach(v => {
          pos.push(v[0], v[1] + id * 2, v[2])
          nor.push(...n)
        })
        idx.push(k, k + 1, k + 2, k, k + 2, k + 3)
      }
      q([x0, h, z1], [x1, h, z1], [x1, h, z0], [x0, h, z0], [0, 1, 0])
      q([x0, 0, z1], [x1, 0, z1], [x1, h, z1], [x0, h, z1], [0, 0, 1])
      q([x1, 0, z0], [x0, 0, z0], [x0, h, z0], [x1, h, z0], [0, 0, -1])
      q([x1, 0, z1], [x1, 0, z0], [x1, h, z0], [x1, h, z1], [1, 0, 0])
      q([x0, 0, z0], [x0, 0, z1], [x0, h, z1], [x0, h, z0], [-1, 0, 0])
    })
    return { pos: new Float32Array(pos), nor: new Float32Array(nor), idx }
  }
  const plain = box([[-0.5, 0.5, -0.5, 0.5, 1, 0]]),
    fine = box([
      [-0.5, -0.2, -0.5, -0.18, 1, 0],
      [-0.19, 0.16, -0.5, -0.24, 1, 1],
      [0.17, 0.5, -0.5, -0.2, 1, 2],
      [-0.5, -0.24, -0.17, 0.19, 1, 3],
      [0.24, 0.5, -0.19, 0.16, 1, 4],
      [-0.5, -0.17, 0.2, 0.5, 1, 5],
      [-0.16, 0.19, 0.24, 0.5, 1, 6],
      [0.2, 0.5, 0.17, 0.5, 1, 7],
      [-0.4, -0.3, -0.4, -0.32, 0.999, 8],
      [0.28, 0.36, 0.3, 0.42, 0.999, 9],
    ])
  const gable = (() => {
    const pos = [],
      nor = [],
      idx = [],
      e = 0.58,
      f = (v, n) => {
        const k = pos.length / 3
        v.forEach(q => {
          pos.push(...q)
          nor.push(...n)
        })
        idx.push(k, k + 1, k + 2)
        if (v.length > 3) idx.push(k, k + 2, k + 3)
      },
      x = 0.5,
      o = 0.56
    f(
      [
        [-x, 0, x],
        [x, 0, x],
        [x, e, x],
        [-x, e, x],
      ],
      [0, 0, 1],
    )
    f(
      [
        [x, 0, -x],
        [-x, 0, -x],
        [-x, e, -x],
        [x, e, -x],
      ],
      [0, 0, -1],
    )
    f(
      [
        [x, 0, x],
        [x, 0, -x],
        [x, e, -x],
        [x, e, x],
      ],
      [1, 0, 0],
    )
    f(
      [
        [-x, 0, -x],
        [-x, 0, x],
        [-x, e, x],
        [-x, e, -x],
      ],
      [-1, 0, 0],
    )
    f(
      [
        [-o, e - 0.05, o],
        [o, e - 0.05, o],
        [0.32, 1, 0],
        [-0.32, 1, 0],
      ],
      [0, 0.8, 0.6],
    )
    f(
      [
        [o, e - 0.05, -o],
        [-o, e - 0.05, -o],
        [-0.32, 1, 0],
        [0.32, 1, 0],
      ],
      [0, 0.8, -0.6],
    )
    f(
      [
        [o, e - 0.05, o],
        [o, e - 0.05, -o],
        [0.32, 1, 0],
      ],
      [0.6, 0.8, 0],
    )
    f(
      [
        [-o, e - 0.05, -o],
        [-o, e - 0.05, o],
        [-0.32, 1, 0],
      ],
      [-0.6, 0.8, 0],
    )
    return { pos: new Float32Array(pos), nor: new Float32Array(nor), idx }
  })()
  const inst = (src, cap) => {
    const g = new THREE.InstancedBufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(src.pos, 3))
    g.setAttribute('normal', new THREE.BufferAttribute(src.nor, 3))
    g.setIndex(src.idx)
    for (const [n, k] of [
      ['iPos', 2],
      ['iDim', 3],
      ['iRot', 1],
      ['iWall', 3],
      ['iRoof', 3],
      ['iY', 1],
    ])
      g.setAttribute(n, new THREE.InstancedBufferAttribute(new Float32Array(cap * k), k))
    g.instanceCount = 0
    return g
  }
  const lin = v => Math.pow(v / 255, 2.2)
  const fill = (g, k, i) => {
    const a = g.attributes,
      o = i * 9,
      cx = ((B[o] + 16384) / 16) * 1,
      cy = (B[o + 1] + 16384) / 16
    const X = cx,
      Y = cy
    a.iPos.setXY(k, X, Y)
    a.iDim.setXYZ(k, B[o + 2] * 1, B[o + 3] * 1, B[o + 4] / 10)
    a.iRot.setX(k, B[o + 5] / 1000)
    a.iWall.setXYZ(k, lin(bu[o + 6] & 255), lin(bu[o + 6] >> 8), lin(bu[o + 7] & 255))
    a.iRoof.setXYZ(k, lin(bu[o + 7] >> 8), lin(bu[o + 8] & 255), lin(bu[o + 8] >> 8))
    a.iY.setX(k, heightAt((X - W / 2) / 2, (Y - H / 2) / 2))
  }
  for (let i = 0; i < nb; i++) {
    const bx = ((B[i * 9] + 16384) / 16) | 0,
      by = ((B[i * 9 + 1] + 16384) / 16) | 0,
      bc = by * W + bx
    if (
      !city.city[bc] ||
      (city.fuel[bc] === F.SHIELD && (bx % 16 < 4 || by % 16 < 4 || bx % 16 === 15 || by % 16 === 15))
    )
      continue
    const k = (((B[i * 9 + 1] + 16384) / 16 / TILE) | 0) * 100 + (((B[i * 9] + 16384) / 16 / TILE) | 0)
    tiles.has(k) ? tiles.get(k).push(i) : tiles.set(k, [i])
  }
  const matP = lambert(U, 'build'),
    matD = lambert(U, 'build', { DETAIL: 1 }),
    depthOf = d => {
      const m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking })
      m.defines = { ...m.defines, ...d }
      m.onBeforeCompile = s => {
        Object.assign(s.uniforms, U)
        s.vertexShader = BUILD_V + s.vertexShader.replace('#include <begin_vertex>', BUILD_POS)
      }
      m.customProgramCacheKey = () => 'd' + JSON.stringify(d)
      return m
    },
    dP = depthOf({}),
    dD = depthOf({ DETAIL: 1 })
  const tileMeshes = []
  for (const [key, list] of tiles) {
    const g = inst(plain, list.length)
    list.forEach((i, k) => fill(g, k, i))
    g.instanceCount = list.length
    const tx = key % 100,
      ty = (key / 100) | 0
    g.boundingSphere = new THREE.Sphere(
      new THREE.Vector3(((tx + 0.5) * TILE) / 2 - W / 4, 2, ((ty + 0.5) * TILE) / 2 - H / 4),
      (TILE / 2) * 0.75 + 3,
    )
    const m = new THREE.Mesh(g, matP)
    m.customDepthMaterial = dP
    m.castShadow = m.receiveShadow = true
    m.userData = { list, tx, ty, g }
    scene.add(m)
    tileMeshes.push(m)
  }
  const FCAP = 5000,
    fineG = inst(fine, FCAP),
    fineM = new THREE.Mesh(fineG, matD)
  fineM.customDepthMaterial = dD
  fineM.castShadow = fineM.receiveShadow = true
  fineM.frustumCulled = false
  if (Q.detail) scene.add(fineM)

  /* the model only has the larger buildings; ordinary houses are filled in from the map's home cells when close */
  const HCAP = Q.detail ? 16000 : 0,
    houseG = inst(gable, HCAP || 1),
    houseM = new THREE.Mesh(houseG, matP)
  houseM.customDepthMaterial = dP
  houseM.castShadow = houseM.receiveShadow = true
  houseM.frustumCulled = false
  if (HCAP) scene.add(houseM)
  const slabG = inst(fine, HCAP ? 2600 : 1),
    slabM = new THREE.Mesh(slabG, matD)
  slabM.customDepthMaterial = dD
  slabM.castShadow = slabM.receiveShadow = true
  slabM.frustumCulled = false
  if (HCAP) scene.add(slabM) // Shield Rim: 4 to 8 storey concrete terraces
  const topAt = new Float32Array(W * H),
    taken = new Uint8Array(W * H)
  for (let i = 0; i < nb; i++) {
    const x = ((B[i * 9] + 16384) / 16) | 0,
      y = ((B[i * 9 + 1] + 16384) / 16) | 0
    for (let b = -1; b < 2; b++)
      for (let a = -1; a < 2; a++)
        if (Math.hypot(a, b) < 1.3) {
          const q = (y + b) * W + x + a
          taken[q] = 1
          topAt[q] = Math.max(topAt[q], (B[i * 9 + 4] / 1000) * VX)
        }
  }
  const ROOFS = [
      [0.3, 0.13, 0.075],
      [0.24, 0.1, 0.06],
      [0.17, 0.16, 0.155],
      [0.32, 0.29, 0.25],
      [0.12, 0.125, 0.135],
      [0.36, 0.2, 0.12],
    ],
    WALLS = [
      [0.5, 0.43, 0.34],
      [0.42, 0.33, 0.25],
      [0.56, 0.53, 0.48],
      [0.34, 0.22, 0.16],
    ]
  function houses(cx, cy) {
    let k = 0,
      q = 0
    const a = houseG.attributes,
      b = slabG.attributes,
      r = 62,
      eff = city.fuel,
      cand = [],
      put = (g, n, X, Y, w, d, h, wall, roof) => {
        g.iPos.setXY(n, X, Y)
        g.iDim.setXYZ(n, w, d, h)
        g.iRot.setX(n, 0)
        g.iWall.setXYZ(n, ...wall)
        g.iRoof.setXYZ(n, ...roof)
        g.iY.setX(n, heightAt((X - W / 2) / 2, (Y - H / 2) / 2))
      }
    for (let y = Math.max(0, (cy - r) | 0); y < Math.min(H, cy + r); y++)
      for (let x = Math.max(0, (cx - r) | 0); x < Math.min(W, cx + r); x++) {
        const i = y * W + x,
          f = eff[i],
          z = Math.hypot(x - cx, y - cy)
        if (z < r && (f === F.SHIELD || ((f === F.HOMES || f === F.GARDEN) && !taken[i]))) cand.push([z, i])
      }
    cand.sort((p, z) => p[0] - z[0])
    for (const [, i] of cand) {
      const x = i % W,
        y = (i / W) | 0,
        f = eff[i]
      if (f === F.HOMES && city.edge[i] < 9 && (x % 16 === 1 || y % 16 === 1)) continue
      const n = f === F.HOMES ? 3 : f === F.GARDEN ? 2 : 0
      if (f === F.SHIELD) {
        if (q < 2600 && !((x + y) & 1) && x % 16 !== 1 && y % 16 !== 1) {
          const u = rnd(i, 1),
            g = 0.4 + 0.16 * u
          put(
            b,
            q++,
            x + 0.5,
            y + 0.5,
            62,
            54,
            13 + 12 * rnd(i, 2),
            [g, g * 0.95, g * 0.87],
            u > 0.6 ? [0.13, 0.19, 0.07] : [0.4, 0.38, 0.35],
          )
        }
        continue
      }
      for (let j = 0; j < n && k < HCAP; j++) {
        const u = rnd(i, j * 4 + 11),
          v = rnd(i, j * 4 + 12),
          z = rnd(i, j * 4 + 13),
          t = rnd(i, j * 4 + 14),
          dr = rnd((y >> 2) * 7919 + (x >> 2), 5) > 0.5,
          lo = (j + 0.5) / n + (u - 0.5) * 0.06,
          ac = 0.3 + 0.34 * v
        put(
          a,
          k++,
          x + (dr ? ac : lo),
          y + (dr ? lo : ac),
          dr ? 17 + 8 * u : 11 + 4 * v,
          dr ? 11 + 4 * v : 17 + 8 * u,
          6 + 3.5 * z * z,
          WALLS[(z * 4) | 0],
          ROOFS[(t * 6) | 0],
        )
      }
    }
    houseG.instanceCount = k
    slabG.instanceCount = q
    for (const g of [a, b]) Object.values(g).forEach(t => t.isInstancedBufferAttribute && (t.needsUpdate = true))
  }

  /* trees near the camera, placed by the fuel map: a trunk, a few limbs and clumps of leaf cards with gaps between */
  const leafTex = (() => {
    const n = 256,
      c = document.createElement('canvas')
    c.width = c.height = n
    const g = c.getContext('2d')
    let q = 11
    const R = () => ((q = (Math.imul(q, 1664525) + 1013904223) | 0) >>> 0) / 4294967296
    for (let i = 0; i < 520; i++) {
      const a = R() * 6.283,
        d = Math.pow(R(), 0.62) * n * 0.43,
        x = n / 2 + Math.cos(a) * d,
        y = n / 2 + Math.sin(a) * d * 0.82,
        l = 9 + 13 * R(),
        v = (120 + 135 * R()) | 0
      g.save()
      g.translate(x, y)
      g.rotate(1.2 + (R() - 0.5) * 1.7)
      g.fillStyle = `rgb(${v},${v},${v})`
      g.beginPath()
      g.ellipse(0, 0, l, 2.1 + 1.6 * R(), 0, 0, 7)
      g.fill()
      g.restore()
    }
    const t = new THREE.CanvasTexture(c)
    t.generateMipmaps = true
    t.minFilter = THREE.LinearMipmapLinearFilter
    t.anisotropy = 4
    return t
  })()
  const treeGeo = kind => {
    const pos = [],
      nor = [],
      uv = [],
      idx = []
    let q = kind * 77 + 5
    const R = () => ((q = (Math.imul(q, 1664525) + 1013904223) | 0) >>> 0) / 4294967296
    const limb = (a, b, r0, r1) => {
      const k = pos.length / 3,
        d = new THREE.Vector3(...b).sub(new THREE.Vector3(...a)).normalize(),
        u = new THREE.Vector3(d.y, -d.x, 0.3).cross(d).normalize(),
        v = d.clone().cross(u)
      for (const [p, w] of [
        [a, r0],
        [b, r1],
      ])
        for (let i = 0; i < 4; i++) {
          const t = (i / 4) * 6.283,
            n = u.clone().multiplyScalar(Math.cos(t)).addScaledVector(v, Math.sin(t))
          pos.push(p[0] + n.x * w, p[1] + n.y * w, p[2] + n.z * w)
          nor.push(n.x, n.y, n.z)
          uv.push(-1, 0)
        }
      for (let i = 0; i < 4; i++) {
        const m = (i + 1) % 4
        idx.push(k + i, k + m, k + 4 + i, k + m, k + 4 + m, k + 4 + i)
      }
    }
    const card = (c, w, h) => {
      const k = pos.length / 3,
        a = R() * 6.283,
        t = (R() - 0.5) * 1.1,
        x = [Math.cos(a), 0, Math.sin(a)],
        y = [-Math.sin(a) * Math.sin(t), Math.cos(t), Math.cos(a) * Math.sin(t)]
      for (const [i, j] of [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ]) {
        const p = [0, 1, 2].map(e => c[e] + x[e] * i * w + y[e] * j * h)
        pos.push(...p)
        const n = new THREE.Vector3(p[0], (p[1] - 0.55) * 1.1 + 0.15, p[2]).normalize()
        nor.push(n.x, n.y, n.z)
        uv.push(i * 0.5 + 0.5, j * 0.5 + 0.5)
      }
      idx.push(k, k + 1, k + 2, k, k + 2, k + 3)
    }
    if (kind === 0) {
      limb([0, 0, 0], [0.03, 0.5, 0.02], 0.035, 0.022)
      for (let b = 0; b < 5; b++) {
        const a = b * 2.4 + R(),
          r = 0.16 + 0.17 * R(),
          y = 0.6 + 0.34 * (b / 4),
          c = [Math.cos(a) * r, y, Math.sin(a) * r]
        limb([0.03, 0.38 + b * 0.05, 0.02], [c[0] * 0.8, y - 0.06, c[2] * 0.8], 0.016, 0.007)
        for (let i = 0; i < 4; i++)
          card(
            [c[0] + (R() - 0.5) * 0.16, c[1] + (R() - 0.5) * 0.1, c[2] + (R() - 0.5) * 0.16],
            0.17 + 0.06 * R(),
            0.11 + 0.05 * R(),
          )
      }
    } // gum: tall bare trunk, open crown
    else {
      limb([0, 0, 0], [0, 0.34, 0], 0.04, 0.03)
      for (let i = 0; i < 22; i++) {
        const a = i * 2.4,
          y = 0.34 + 0.6 * ((i + 0.5) / 22),
          rr = 0.3 * Math.sqrt(Math.max(0.05, 1 - Math.pow((y - 0.6) / 0.4, 2)))
        card([Math.cos(a) * rr, y, Math.sin(a) * rr], 0.17 + 0.05 * R(), 0.13 + 0.05 * R())
      }
    } // street tree: denser and rounder
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3))
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
    g.setIndex(idx)
    return g
  }
  const treeV = `vec3 o = instanceMatrix[3].xyz; float ta = texelFetch(tArr, ivec2(o.xz * 2. + vec2(1340., 1180.)), 0).r; vAge = ta < 1e8 ? uT - ta : -1e6; vH = position.y; vLf = uv; vec3 transformed = position; if (uv.x >= 0.){ transformed *= mix(1., .82, clamp(vAge / 900., 0., 1.)); transformed.xz += (sin(uClock * 2.3 + o.x * 3. + position.y * 5.) * .010 + .012 * uWind) * position.y; } vWp = (instanceMatrix * vec4(transformed, 1.)).xyz;`
  const treeMat = (() => {
    const m = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide, alphaToCoverage: Q.msaa > 0 })
    m.onBeforeCompile = s => {
      Object.assign(s.uniforms, U, { tLeaf: { value: leafTex } })
      s.vertexShader =
        'uniform highp sampler2D tArr; uniform float uT, uClock; uniform vec2 uWind; varying vec3 vWp; varying vec2 vLf; varying float vAge, vH;\n' +
        s.vertexShader.replace('#include <uv_pars_vertex>', '').replace('#include <begin_vertex>', treeV)
      s.fragmentShader =
        COMMON +
        'uniform sampler2D tLeaf; varying vec3 vWp; varying vec2 vLf; varying float vAge, vH;\n' +
        s.fragmentShader
          .replace(
            '#include <color_fragment>',
            `#include <color_fragment>
      float leaf = 1.; bool isLeaf = vLf.x >= 0.; vec4 tn = ns(vWp.xz * 1.9 + vWp.y); if (isLeaf){ vec4 lf = texture2D(tLeaf, vLf); float aa = fwidth(lf.a) + .001; leaf = clamp((lf.a - (vAge > 240. ? .86 : .42)) / aa + .5, 0., 1.); if (leaf < .05) discard; diffuseColor.rgb *= (.55 + .75 * lf.r) * (.62 + .62 * vH) * (.8 + .4 * tn.x); } else diffuseColor.rgb = mix(vec3(.30, .265, .22), vec3(.17, .13, .10), tn.y) * (.7 + .5 * vH);
      diffuseColor.a = leaf; if (vAge > 0.) diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.014, .012, .011), clamp(vAge / 300., 0., 1.));`,
          )
          .replace(
            '#include <normal_fragment_begin>',
            'vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;',
          )
          .replace(
            '#include <emissivemap_fragment>',
            `float ht = texture2D(tHeat, (vWp.xz * 2. + vec2(1340., 1180.)) / vec2(2680., 2360.)).r; totalEmissiveRadiance += diffuseColor.rgb * vec3(1., .33, .08) * ht * 2.; if (isLeaf) totalEmissiveRadiance += diffuseColor.rgb * uSunCol * .10 * max(0., dot(normalize(vWp - cameraPosition), uSun)); if (vAge > 0. && vAge < 700.) totalEmissiveRadiance += fire((1. - vAge / 700.) * smoothstep(.35, .7, ns(vWp.xz * 3. - vec2(0., uClock * .4)).x) * 2.);`,
          )
          .replace(
            '#include <opaque_fragment>',
            'float thru = sunThrough(vWp); outgoingLight = air(reflectedLight.directDiffuse * thru + reflectedLight.indirectDiffuse * mix(.45, 1., thru) + totalEmissiveRadiance, vWp);\n#include <opaque_fragment>',
          )
          .replace('#include <tonemapping_fragment>', '')
          .replace('#include <colorspace_fragment>', '')
    }
    return m
  })()
  const treeDepth = (() => {
    const m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide })
    m.onBeforeCompile = s => {
      Object.assign(s.uniforms, U, { tLeaf: { value: leafTex } })
      s.vertexShader =
        'uniform highp sampler2D tArr; uniform float uT, uClock; uniform vec2 uWind; varying vec3 vWp; varying vec2 vLf; varying float vAge, vH;\n' +
        s.vertexShader.replace('#include <begin_vertex>', treeV)
      s.fragmentShader =
        'uniform sampler2D tLeaf; varying vec2 vLf;\n' +
        s.fragmentShader.replace('#include <map_fragment>', 'if (vLf.x >= 0. && texture2D(tLeaf, vLf).a < .5) discard;')
    }
    return m
  })()
  const treeMs = [0, 1].map(k => {
    const m = new THREE.InstancedMesh(treeGeo(k), treeMat, Q.trees)
    m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(Q.trees * 3), 3)
    m.count = 0
    m.frustumCulled = false
    m.castShadow = m.receiveShadow = true
    m.customDepthMaterial = treeDepth
    scene.add(m)
    return m
  })

  /* flames: one tongue per burning cell, nearest first; height from McArthur's flame-height equation */
  const flameG = new THREE.InstancedBufferGeometry()
  flameG.setAttribute(
    'position',
    new THREE.BufferAttribute(new Float32Array([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0]), 3),
  )
  flameG.setIndex([0, 1, 2, 0, 2, 3])
  flameG.setAttribute('a', new THREE.InstancedBufferAttribute(new Float32Array(Q.flames * 4), 4))
  flameG.setAttribute('b', new THREE.InstancedBufferAttribute(new Float32Array(Q.flames * 4), 4))
  flameG.instanceCount = 0
  const flameM = new THREE.Mesh(
    flameG,
    new THREE.ShaderMaterial({
      uniforms: U,
      transparent: true,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      side: THREE.DoubleSide,
      vertexShader: `attribute vec4 a, b; uniform vec2 uWind; uniform float uClock; varying vec2 u; varying vec4 k; varying float d; void main(){ u = position.xy; k = b; vec3 c = a.xyz; vec3 v = normalize(vec3(cameraPosition.x - c.x, 0., cameraPosition.z - c.z)); vec3 r = vec3(-v.z, 0., v.x); float h = b.x * (.75 + .35 * sin(uClock * 3.1 + b.z * 40.)); vec3 p = c + r * position.x * b.y + vec3(0., position.y * h, 0.); p.xz += uWind * position.y * position.y * h * .38; d = length(cameraPosition - p); gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.); }`,
      fragmentShader: `uniform sampler2D tNoise; uniform float uClock, uFk; varying vec2 u; varying vec4 k; varying float d; void main(){ vec2 q = vec2(u.x * .16 + k.z * 7., u.y * .28 - uClock * (.34 + .1 * k.z) + k.z * 3.); float n = texture2D(tNoise, q).x, n2 = texture2D(tNoise, q * 2.7 + .3).y; float s = 1. - abs(u.x) * (1. + .5 * u.y), f = smoothstep(.0, .55, s) * (1.18 - u.y) + (n - .5) * 1.15 + (n2 - .5) * .55 - .42 - .25 * u.y; f = smoothstep(.02, .62, f) * smoothstep(0., .08, u.y + .05) * k.w; vec3 c = mix(vec3(.85, .10, .008), vec3(1., .40, .045), f) * f * 1.05 + vec3(1., .66, .20) * f * f * f * .38; float vis = smoothstep(.4, 1.6, d); gl_FragColor = vec4(c * uFk * mix(1.7, 1.25, smoothstep(25., 160., d)) * vis, clamp(f * 1.1, 0., .92) * vis); }`,
    }),
  )
  flameM.frustumCulled = false
  scene.add(flameM)

  /* smoke columns over burning buildings. Where and when they stand is the model's; their size and shape are for the eye, because the model's smoke grid is 1 km coarse */
  const PUFF = Q.detail ? 18 : 9,
    plG = new THREE.InstancedBufferGeometry()
  plG.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3))
  plG.setIndex([0, 1, 2, 0, 2, 3])
  plG.setAttribute('a', new THREE.InstancedBufferAttribute(new Float32Array(Q.plumes * PUFF * 4), 4))
  plG.setAttribute('b', new THREE.InstancedBufferAttribute(new Float32Array(Q.plumes * PUFF), 1))
  plG.instanceCount = 0
  const plM = new THREE.Mesh(
    plG,
    new THREE.ShaderMaterial({
      uniforms: U,
      transparent: true,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      vertexShader: `attribute vec4 a; attribute float b; uniform vec2 uWind; uniform vec3 uSun; uniform float uClock; varying vec2 u; varying vec3 k, vS; void main(){ float t = fract(uClock * .045 + a.w), id = fract(a.w * 7.31), sz = mix(.14, 2.0, pow(t, .8)) * (.75 + .6 * id); vec3 c = a.xyz + vec3(uWind.x, 0., uWind.y) * (pow(t, 1.35) * 10.5) + vec3(0., 6.2 * (1. - exp(-1.9 * t)), 0.); c += vec3(sin(a.w * 60.), .55 * sin(a.w * 83.), cos(a.w * 47.)) * t * 1.15; float r = a.w * 40. + t * (id - .5) * 2.4, co = cos(r), si = sin(r); u = position.xy; float d = length(cameraPosition - c); k = vec3(t, a.w, b * smoothstep(0., .11, t) * pow(1. - t, 1.35) * smoothstep(1., 4., d)); vec4 p = viewMatrix * vec4(c, 1.); p.xy += position.xy * sz; vS = mat3(viewMatrix) * uSun; gl_Position = projectionMatrix * p; }`,
      fragmentShader: `uniform sampler2D tNoise; uniform vec3 uSunCol, uSky; uniform float uClock, uFk; varying vec2 u; varying vec3 k, vS;
float body(vec2 q) { return texture2D(tNoise, q * .17 + k.y * 9. + uClock * .004).x * .62 + texture2D(tNoise, q * .47 + k.y * 5. - uClock * .003).y * .38; }
void main(){
  float r = dot(u, u), n = body(u);
  float a0 = 1. - r + (n - .5) * 2.1;
  if (r > 1. || a0 < 0.) discard;
  /* each puff is shaded as a lumpy ball, so the column reads as billows and not as a stain */
  vec2 g = vec2(body(u + vec2(.16, 0.)) - n, body(u + vec2(0., .16)) - n) / .16;
  vec3 m = normalize(vec3(u * .75 - g * 1.5, sqrt(max(0., 1. - r)) + .22));
  float sun = pow(clamp(.42 + .58 * dot(m, vS), 0., 1.), 1.6), rim = pow(clamp(-vS.z, 0., 1.), 2.) * pow(r, 1.5) * .8;
  float al = k.z * smoothstep(0., .62, a0) * smoothstep(1., .62, r) * .74, age = smoothstep(.0, .55, k.x);
  vec3 soot = mix(vec3(.020, .019, .020), vec3(.112, .110, .112), age * .8 + .2 * n);
  vec3 c = soot * (uSky * (.7 + .5 * m.y) + uSunCol * (sun * .62 + rim * .35)) + vec3(1., .33, .05) * uFk * .20 * pow(max(0., 1. - k.x * 4.5), 2.) * (1. - .6 * max(m.y, 0.));
  gl_FragColor = vec4(c * al, al);
}`,
    }),
  )
  plM.frustumCulled = false
  plM.renderOrder = 2
  scene.add(plM)

  /* embers from the model's own log: launched, carried and landed when and where it says */
  const EMB = 1600,
    emG = new THREE.InstancedBufferGeometry()
  emG.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0]), 3))
  emG.setIndex([0, 1, 2, 0, 2, 3])
  for (const n of ['p', 'q']) emG.setAttribute(n, new THREE.InstancedBufferAttribute(new Float32Array(EMB * 4), 4))
  emG.instanceCount = 0
  const emM = new THREE.Mesh(
    emG,
    new THREE.ShaderMaterial({
      uniforms: { ...U, uPx: { value: 0.001 } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      vertexShader: `attribute vec4 p, q; uniform float uPx; varying float g, u; void main(){ vec3 A = p.xyz, B = q.xyz, d = B - A, c = mix(A, B, position.y); float z = length(cameraPosition - c); vec3 s = normalize(cross(normalize(d + 1e-5), normalize(cameraPosition - c))); c += s * position.x * max(q.w, z * uPx * 1.1); u = position.x; g = p.w * position.y; gl_Position = projectionMatrix * viewMatrix * vec4(c, 1.); }`,
      fragmentShader: `varying float g, u; void main(){ gl_FragColor = vec4(vec3(1., .36, .06) * g * (1. - u * u) * 1.5, 1.); }`,
    }),
  )
  emM.frustumCulled = false
  scene.add(emM)

  /* sky */
  const sky = new THREE.Mesh(
    new THREE.BoxGeometry(2, 2, 2),
    new THREE.ShaderMaterial({
      uniforms: U,
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: false,
      vertexShader:
        'varying vec3 d; void main(){ d = position; vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position * 50., 1.); gl_Position = p.xyww; }',
      fragmentShader:
        COMMON +
        `varying vec3 d; void main(){ vec3 r = normalize(d); float h = clamp(r.y, 0., 1.), mu = max(dot(r, uSun), 0.); vec3 c = mix(hazeAt(r), uSky * .8, 1. - exp(-h * 5.5)); vec2 q = r.xz / (r.y + .12); float ci = ns(q * .055 + uWind * uT * 2e-6).x * .6 + ns(q * vec2(.21, .13) + .4).y * .4; ci = smoothstep(.52, .80, ci) * smoothstep(.03, .22, h); c = mix(c, hazeAt(r) * 1.15 + uSunCol * .06 * (1. + 4. * pow(mu, 8.)), ci * .38); c += uSunCol * (smoothstep(.99990, .99996, mu) * 9. + pow(mu, 700.) * 1.1 + pow(mu, 50.) * .16) * step(0., r.y); gl_FragColor = vec4(c, 1.); }`,
    }),
  )
  sky.frustumCulled = false
  sky.renderOrder = -10
  scene.add(sky)

  /* light */
  const sun = new THREE.DirectionalLight(0xffffff, 1),
    hemi = new THREE.HemisphereLight(0xffffff, 0x776655, 1)
  scene.add(sun, sun.target, hemi)
  if (Q.shadow) {
    sun.castShadow = true
    sun.shadow.mapSize.set(Q.shadow, Q.shadow)
    sun.shadow.bias = -0.0006
    sun.shadow.normalBias = 0.12
  }

  /* frame buffers and passes */
  const fs = new THREE.Mesh(
      new THREE.BufferGeometry().setAttribute(
        'position',
        new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3),
      ),
    ),
    fcam = new THREE.Camera()
  fs.frustumCulled = false
  const pass = (frag, u) =>
    new THREE.ShaderMaterial({
      uniforms: u,
      depthTest: false,
      depthWrite: false,
      vertexShader:
        'varying vec2 v; void main(){ v = position.xy * .5 + .5; gl_Position = vec4(position.xy, 0., 1.); }',
      fragmentShader: 'varying vec2 v;\n' + frag,
    })
  const rt = (w, h, o = {}) =>
    new THREE.WebGLRenderTarget(w, h, {
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
      ...o,
    })
  let main,
    smoke,
    smoke2,
    down = [],
    up = [],
    size = [0, 0],
    scale = 1
  const RAY = /* glsl */ `
uniform mat4 uInv;
uniform vec3 uCam;
uniform float uNear, uFar;
uniform highp sampler2D tDepth;
vec3 rayDir(vec2 v) {
  vec4 a = uInv * vec4(v * 2. - 1., 1., 1.);
  return normalize(a.xyz / a.w - uCam);
}
float sceneDist(vec2 v, vec3 d, vec3 fwd) {
  float z = texture2D(tDepth, v).r;
  if (z >= .999999) return 1e5;
  float n = z * 2. - 1., e = 2. * uNear * uFar / (uFar + uNear - n * (uFar - uNear));
  return e / max(dot(d, fwd), .001);
}
`
  const PU = {
    uInv: { value: new THREE.Matrix4() },
    uCam: { value: new THREE.Vector3() },
    uFwd: { value: new THREE.Vector3() },
    uNear: { value: cam.near },
    uFar: { value: cam.far },
    tDepth: { value: null },
    tVol: { value: tVol },
    uJit: { value: 0 },
  }
  const smokeP = pass(
    COMMON +
      RAY +
      /* glsl */ `
precision highp sampler3D;
uniform sampler3D tVol;
uniform vec3 uFwd;
uniform float uJit;
const float TOP = 95.;
/* smoke thickness from the model's 1 km grid, shaped into billows; it rides the modelled wind and leans with height */
float dens(vec3 p, float lod) {
  float h = p.y / TOP;
  if (h < 0. || h > 1.) return 0.;
  vec2 q = p.xz - uWind * h * 44.;
  float s = smokeAt(q);
  if (s < .012) return 0.;
  float lift = smoothstep(.0, 1.6, s);
  float top = mix(.20, .95, lift) * (.72 + .5 * texture(tVol, vec3(q.x, 7., q.y) / vec3(130., 60., 130.)).r);
  float prof = smoothstep(top + .10, top - .22, h) * mix(.55, 1., smoothstep(0., .12, h));
  vec3 w = vec3(uWind.x, 0., uWind.y) * uT * .0052;
  float hot = texture2D(tHeat, p.xz / vec2(1340., 1180.) + .5).r;
  prof *= mix(mix(.05, 1., smoothstep(.04, .34, h)), 1., clamp(hot * 3., 0., 1.) * (1. - h)) *
          smoothstep(.012, .075, h); /* the model keeps a fifth of the smoke near the ground */
  float n = texture(tVol, (p - w) / vec3(74., 58., 74.)).r;
  n = n * .62 + .38 * texture(tVol, (p - w * 1.25 - vec3(0., uT * .0012, 0.)) / vec3(23., 19., 23.)).r;
  if (lod > .5) n = n * .80 + .20 * texture(tVol, (p - w * 1.5) / 7.1).r;
  float body = 1. - exp(-s * 2.2), cut = mix(.60, .37, body) + .15 * h;
  return body * prof * smoothstep(cut, cut + .20, n) * 3.0;
}
void main() {
  vec3 d = rayDir(v);
  float far = min(sceneDist(v, d, uFwd), 900.), t0 = 0., t1 = far;
  if (uCam.y > TOP) {
    if (d.y >= -.0005) {
      gl_FragColor = vec4(0., 0., 0., 1.);
      return;
    }
    t0 = (TOP - uCam.y) / d.y;
  }
  if (d.y > .0005) t1 = min(t1, (TOP - uCam.y) / d.y);
  if (t1 <= t0) {
    gl_FragColor = vec4(0., 0., 0., 1.);
    return;
  }
  float j = h21(gl_FragCoord.xy + uJit), T = 1.;
  vec3 L = vec3(0.);
  float span = t1 - t0, cosA = dot(d, uSun), phase = .35 + .65 * pow(.5 + .5 * cosA, 3.) + 1.3 * pow(max(cosA, 0.), 18.);
  for (int i = 0; i < STEPS; i++) {
    float u = (float(i) + j) / float(STEPS), u2 = u * mix(1., u, .55), t = t0 + span * u2,
          dt = span / float(STEPS) * (.45 + 1.1 * u);
    vec3 p = uCam + d * t;
    float r = dens(p, step(t, 160.)) * smoothstep(1., 45., t);
    if (r > .001) {
      float shade = dens(p + uSun * 6., 0.) * 6. + dens(p + uSun * 17., 0.) * 13. + dens(p + uSun * 40., 0.) * 20.;
      float lit = exp(-shade * .13) * .88 + exp(-shade * .022) * .12;
      float heat = texture2D(tHeat, p.xz / vec2(1340., 1180.) + .5).r, under = heat * exp(-max(p.y - 1., 0.) / 11.);
      float up = smoothstep(.05, .75, p.y / TOP);
      vec3 c = uSunCol * lit * phase * .33 + (uSky * .34 + uCool * .10) * mix(.16, 1.1, up);
      c *= mix(vec3(.52, .45, .41), vec3(.80, .72, .66), up);
      c += uFk * vec3(1., .30, .055) * under * 2.0;
      float a = 1. - exp(-r * dt * .17);
      L += T * a * c;
      T *= 1. - a;
      if (T < .02) break;
    }
  }
  gl_FragColor = vec4(L, T);
}
`.replace(/STEPS/g, Q.steps),
    { ...U, ...PU },
  )
  const brightP = pass(
    'uniform sampler2D t; uniform vec2 px; void main(){ vec3 c = vec3(0.); for (int i = 0; i < 4; i++){ vec2 o = vec2(float(i & 1), float(i >> 1)) * 2. - 1.; vec3 s = min(texture2D(t, v + o * px).rgb, 5.); c += s / (1. + max(s.r, max(s.g, s.b))); } c *= .25; float l = max(c.r, max(c.g, c.b)); c /= max(1. - l, .06); l = max(c.r, max(c.g, c.b)); gl_FragColor = vec4(c * smoothstep(.75, 2.4, l), 1.); }',
    { t: { value: null }, px: { value: new THREE.Vector2() } },
  )
  const downP = pass(
    'uniform sampler2D t; uniform vec2 px; void main(){ vec3 c = texture2D(t, v).rgb * .25; for (int i = 0; i < 4; i++) c += texture2D(t, v + (vec2(float(i & 1), float(i >> 1)) * 2. - 1.) * px).rgb * .1875; gl_FragColor = vec4(c, 1.); }',
    { t: { value: null }, px: { value: new THREE.Vector2() } },
  )
  const softP = pass(
    RAY +
      `uniform sampler2D t; uniform vec2 px; uniform vec3 uFwd; void main(){ float z = log(sceneDist(v, rayDir(v), uFwd)), n = 0.; vec4 c = vec4(0.); for (int y = -2; y < 3; y++) for (int x = -2; x < 3; x++){ vec2 q = v + vec2(x, y) * px; float w = (3. - abs(float(x))) * (3. - abs(float(y))) * (exp(-abs(log(sceneDist(q, rayDir(q), uFwd)) - z) * 2.5) + 1e-4); c += texture2D(t, q) * w; n += w; } gl_FragColor = c / n; }`,
    { ...PU, t: { value: null }, px: { value: new THREE.Vector2() } },
  )
  const upP = pass(
    'uniform sampler2D t, b; uniform vec2 px; void main(){ vec3 c = vec3(0.); for (int y = -1; y < 2; y++) for (int x = -1; x < 2; x++) c += texture2D(t, v + vec2(x, y) * px).rgb * (x == 0 ? 2. : 1.) * (y == 0 ? 2. : 1.) / 16.; gl_FragColor = vec4(c * .92 + texture2D(b, v).rgb, 1.); }',
    { t: { value: null }, b: { value: null }, px: { value: new THREE.Vector2() } },
  )
  const finalP = pass(
    COMMON +
      RAY +
      /* glsl */ `
uniform sampler2D tMain, tCloud, tBloom;
uniform vec3 uFwd;
uniform vec2 uPix, uCloudPx;
uniform float uExp, uFade;
vec3 aces(vec3 x) {
  const mat3 a = mat3(.59719, .076, .0284, .35458, .90834, .13383, .04823, .01566, .83777),
             b = mat3(1.60475, -.10208, -.00327, -.53108, 1.10813, -.07276, -.07367, -.00605, 1.07602);
  x = a * x;
  x = (x * (x + .0245786) - .000090537) / (x * (.983729 * x + .4329510) + .238081);
  return clamp(b * x, 0., 1.);
}
void main() {
  vec3 c = clamp(texture2D(tMain, v).rgb, 0., 24.);
  float z = sceneDist(v, rayDir(v), uFwd);
  vec4 s = vec4(0.);
  float n = 0., lz = log(z);
  for (int i = 0; i < 9; i++) {
    vec2 q = v + (vec2(float(i % 3), float(i / 3)) - 1.) * uCloudPx * .9;
    float w = exp(-abs(log(sceneDist(q, rayDir(q), uFwd)) - lz) * 3.) + 1e-4;
    s += texture2D(tCloud, q) * w;
    n += w;
  }
  s /= n;
  c = c * s.a + s.rgb;
  /* a smoothed edge pixel mixes building and bright raw sky but carries the building's depth, so it misses the smoke: hold it to
   * its neighbours */
  vec3 cap = vec3(0.);
  float gapz = 0.;
  for (int i = 0; i < 4; i++) {
    vec2 q = v + (i < 2 ? vec2(float(i) * 2. - 1., 0.) : vec2(0., float(i) * 2. - 5.)) * uPix;
    float zq = log(sceneDist(q, rayDir(q), uFwd));
    vec4 sq = texture2D(tCloud, q);
    if (abs(zq - lz) < .15) sq = s;
    gapz = max(gapz, abs(zq - lz));
    cap = max(cap, clamp(texture2D(tMain, q).rgb, 0., 24.) * sq.a + sq.rgb);
  }
  if (gapz > .3) c = min(c, cap);
  c += texture2D(tBloom, v).rgb * .05;
  c *= uExp;
  float vg = length((v - .5) * vec2(1., .8));
  c *= 1. - .42 * vg * vg * 1.6;
  c = aces(c * 1.05);
  c = mix(c, c * c * (3. - 2. * c), .16);
  c = pow(c, vec3(1. / 2.2));
  c += (h21(gl_FragCoord.xy + fract(uClock) * 91.) - .5) * .014;
  gl_FragColor = vec4(c * uFade, 1.);
}
`,
    {
      ...U,
      ...PU,
      tMain: { value: null },
      tCloud: { value: null },
      tBloom: { value: null },
      uPix: { value: new THREE.Vector2() },
      uCloudPx: { value: new THREE.Vector2() },
      uExp: { value: 1 },
      uFade: { value: 1 },
    },
  )
  function resize(w, h, dpr = Math.min(devicePixelRatio || 1, Q.pr)) {
    gl.setPixelRatio(1)
    const x = Math.max(2, Math.round(w * dpr * scale)),
      y = Math.max(2, Math.round(h * dpr * scale))
    size = [x, y]
    gl.setSize(x, y, false)
    cam.aspect = w / h
    cam.updateProjectionMatrix()
    ;[main, smoke, smoke2, ...down, ...up].forEach(r => r?.dispose())
    main = rt(x, y, { depthBuffer: true, samples: Q.msaa })
    main.depthTexture = new THREE.DepthTexture(x, y, THREE.FloatType)
    smoke = rt(Math.ceil(x / Q.smokeDiv), Math.ceil(y / Q.smokeDiv))
    smoke2 = rt(smoke.width, smoke.height)
    down = []
    up = []
    let a = x,
      b = y
    for (let i = 0; i < 6; i++) {
      a = Math.max(2, a >> 1)
      b = Math.max(2, b >> 1)
      down.push(rt(a, b))
      up.push(rt(a, b))
    }
  }
  const blit = (mat, target) => {
    fs.material = mat
    gl.setRenderTarget(target)
    gl.render(fs, fcam)
  }

  /* state of the fire being shown */
  let R = null,
    clockT = 21600,
    detailAt = [1e9, 1e9],
    treeAt = [1e9, 1e9],
    shadowAt = '',
    emb = []
  const smAt = (k, i) => R.smoke[Math.max(0, Math.min(179, k)) * SW * SH + i]
  function setFire(r) {
    R = r
    arrD.set(r.arr)
    tArr.needsUpdate = true
    for (let i = 0; i < W * H; i++) effD[i * 2] = r.eff[i]
    tEff.needsUpdate = true
    const f = new Float32Array(r.embers.buffer),
      n = r.embers.length / 5
    emb = []
    for (let i = 0; i < n; i++) {
      const a = r.embers[i * 5 + 2],
        b = r.embers[i * 5 + 3]
      emb.push({ t0: f[i * 5], t1: f[i * 5 + 1], a, b, lit: r.embers[i * 5 + 4] })
    }
    treeAt = [1e9, 1e9]
  }
  const LIFE = f =>
    f === F.HOMES || f === F.GARDEN || f === F.SHIELD ? 4200 : f === F.FOREST || f === F.THINNED ? 700 : 320
  function setTime(t) {
    clockT = t
    U.uT.value = t
    const hr = 6 + t / 3600,
      s = sunAt(hr)
    U.uSun.value.copy(s.dir)
    const e = s.el,
      up1 = Math.min(1, Math.max(0, (e + 2) / 14)),
      dusk = 1 - Math.min(1, Math.max(0, (e + 3) / 15)),
      hi = Math.min(1, Math.max(0, e / 45))
    U.uDusk.value = dusk
    U.uDay.value = up1
    const mix = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k),
      set = (u, c) => u.value.set(...c),
      low = Math.min(1, Math.max(0, (e - 1) / 26))
    set(
      U.uSunCol,
      mix([1.0, 0.36, 0.1], [1.0, 0.7, 0.4], low).map(
        v => v * (e > -1 ? Math.min(1, (e + 1) / 7) : 0) * (4.4 + hi * 1.4),
      ),
    )
    set(U.uSky, mix([0.075, 0.1, 0.18], mix([0.26, 0.31, 0.42], [0.27, 0.42, 0.66], hi), up1))
    set(U.uHazeCol, mix([0.09, 0.06, 0.062], mix([0.86, 0.4, 0.15], [0.86, 0.62, 0.38], low), up1))
    set(U.uCool, mix([0.055, 0.062, 0.095], mix([0.34, 0.32, 0.36], [0.46, 0.5, 0.55], low), up1))
    sun.color.setRGB(...U.uSunCol.value.toArray().map(v => v / 4))
    sun.intensity = 4 * 1.5
    sun.visible = e > -1
    hemi.color.setRGB(...U.uSky.value.toArray())
    hemi.groundColor.setRGB(...U.uHazeCol.value.toArray().map((v, i) => v * 0.3 + U.uCool.value.toArray()[i] * 0.22))
    hemi.intensity = 2.5
    base.e = 1.12 + dusk * 1.0
    base.k = 1 / (1 + dusk * 0.6)
    if (!R) return
    const k = Math.min(179, t / 600),
      k0 = k | 0,
      kf = k - k0,
      wx = R.wx,
      a0 = ((wx[1][k0] + 180) * Math.PI) / 180,
      prev = Math.max(0, k0 - 1)
    {
      const a1 = ((wx[1][Math.min(179, k0 + 1)] + 180) * Math.PI) / 180,
        sp = wx[0][k0] / 55,
        x = Math.sin(a0) * (1 - kf) + Math.sin(a1) * kf,
        y = -Math.cos(a0) * (1 - kf) - Math.cos(a1) * kf
      U.uWind.value.set(x * sp, y * sp)
    }
    if (R.smoke) {
      for (let i = 0; i < SW * SH; i++) {
        const v = smAt(k0, i) * (1 - kf) + smAt(k0 + 1, i) * kf
        smokeH[i] = THREE.DataUtils.toHalfFloat((smokeS[i] = Math.min(2.2, v * v * 0.0002)))
      }
      /* 0.0002 v^2 is the whole column's optical depth, scaled to the drawn height */ tSmoke.needsUpdate = true
      const pop = city.pop
      for (let m = 0; m < EN * EM; m++) {
        const q = k0 * EN * EM + m,
          o = m * 4
        flowD[o] = R.dir[q] | (city.courtAt.has(m) ? 128 : 0)
        flowD[o + 1] = Math.min(255, Math.sqrt(R.move[q] / 2600) * 200)
        flowD[o + 2] = pop[m] > 1 ? 40 + 215 * Math.min(1, R.left[q] / pop[m]) : 0
        flowD[o + 3] = Math.min(255, (R.safe[q] / (city.courtAt.has(m) ? 50000 : 9000)) * 255)
      }
      tFlow.needsUpdate = true
    }
    /* light given off by everything now burning, on a 500 m grid */
    heatD.fill(0)
    const T = R.touched,
      A = R.arr
    let lo = 0,
      hi2 = T.length
    while (lo < hi2) {
      const m = (lo + hi2) >> 1
      A[T[m]] <= t ? (lo = m + 1) : (hi2 = m)
    }
    R.upto = lo
    for (let i = lo - 1; i >= 0; i--) {
      const c = T[i],
        age = t - A[c]
      if (age > 4200) break
      const f = R.eff[c],
        L = LIFE(f)
      if (age < L)
        heatD[((((c / W) | 0) / 10) | 0) * 268 + (((c % W) / 10) | 0)] +=
          (1 - age / L) * (f === F.FOREST ? 0.16 : f === F.HOMES || f === F.GARDEN ? 0.1 : 0.06)
    }
    for (let n = 0; n < 2; n++) {
      const s = heatD.slice()
      for (let y = 1; y < 235; y++)
        for (let x = 1; x < 267; x++) {
          const i = y * 268 + x
          heatD[i] =
            s[i] * 0.32 +
            (s[i - 1] + s[i + 1] + s[i - 268] + s[i + 268]) * 0.12 +
            (s[i - 269] + s[i - 267] + s[i + 267] + s[i + 269]) * 0.05
        }
    }
    for (let i = 0; i < heatD.length; i++) heatH[i] = THREE.DataUtils.toHalfFloat(Math.min(3, heatD[i]))
    tHeat.needsUpdate = true
  }
  function near(focus) {
    const c = cam.position,
      gy = heightAt(c.x, c.z),
      alt = c.y - gy
    /* finer buildings round the point being looked at, when low enough to see them */
    const L = Math.hypot(focus.x - c.x, focus.z - c.z) + 0.01,
      kf = Math.min(1, (alt * 2.6 + 9) / L),
      fx = c.x + (focus.x - c.x) * kf,
      fz = c.z + (focus.z - c.z) * kf
    if (Q.detail) {
      const on = alt < 120
      fineM.visible = houseM.visible = slabM.visible = on
      if (on && Math.hypot(fx - detailAt[0], fz - detailAt[1]) > 8) {
        detailAt = [fx, fz]
        let k = 0
        const far2 = m => Math.hypot(m.geometry.boundingSphere.center.x - fx, m.geometry.boundingSphere.center.z - fz)
        for (const m of tileMeshes.slice().sort((a, b) => far2(a) - far2(b))) {
          const d = Math.hypot(m.geometry.boundingSphere.center.x - fx, m.geometry.boundingSphere.center.z - fz),
            u = m.userData
          if (d < 95 && k + u.list.length < FCAP) {
            u.list.forEach(i => fill(fineG, k++, i))
            m.userData.fine = true
          } else m.userData.fine = false
        }
        houses(...worldToCell(fx, fz))
        fineG.instanceCount = k
        Object.values(fineG.attributes).forEach(a => a.isInstancedBufferAttribute && (a.needsUpdate = true))
        shadowAt = ''
      }
      tileMeshes.forEach(m => (m.visible = !(on && m.userData.fine)))
    }
    if (alt < 60 && Math.hypot(fx - treeAt[0], fz - treeAt[1]) > 4) {
      treeAt = [fx, fz]
      shadowAt = ''
      let k = 0
      const cnt = [0, 0],
        M = new THREE.Matrix4(),
        RY = new THREE.Matrix4(),
        col = new THREE.Color(),
        rad = tier === 'low' ? 11 : 24,
        [cx, cy] = worldToCell(fx, fz),
        r = rad * 2,
        eff = R ? R.eff : city.fuel
      const cand = []
      for (let y = Math.max(0, (cy - r) | 0); y < Math.min(H, cy + r); y++)
        for (let x = Math.max(0, (cx - r) | 0); x < Math.min(W, cx + r); x++) {
          const q = Math.hypot(x - cx, y - cy)
          if (q < r) cand.push([q, x, y])
        }
      cand.sort((a, b) => a[0] - b[0])
      for (const [q, x, y] of cand) {
        if (k >= Q.trees - 8) break
        const i = y * W + x,
          f = eff[i],
          o = i * 4,
          rv = city.lines[o + 1] * 2.5,
          rg = (city.lines[o] - 128) * 5,
          st = city.lines[o + 2],
          inC = city.city[i]
        let n = 0,
          s = 1,
          tint = [0.12, 0.13, 0.062],
          kind = 0
        if (f === F.FOREST) {
          n = 5
          s = 1.25
          tint = [0.105, 0.108, 0.056]
        } else if (f === F.THINNED) {
          n = 2
          s = 1.1
        } else if (inC && rv > 118 && rv < 205) {
          n = 4
          s = 1
          kind = 1
          tint = [0.095, 0.135, 0.05]
        } else if (inC && rg > 30 && rg < 95) {
          n = 5
          s = 0.45
          kind = 1
          tint = [0.11, 0.14, 0.055]
        } else if (inC && f === F.SHIELD && (x % 16 === 1 || y % 16 === 1)) {
          n = 2
          s = 0.5
          kind = 1
          tint = [0.095, 0.125, 0.05]
        } else if (inC && st < 40 && st > 14) {
          n = 2
          s = 0.62
          kind = 1
          tint = [0.095, 0.125, 0.05]
        } else if (f === F.GARDEN) {
          n = 3
          s = 0.6
          tint = [0.12, 0.14, 0.06]
        } else if (f === F.HOMES && inC) {
          n = 2
          s = 0.46
          kind = rnd(x, y) > 0.4 ? 1 : 0
          tint = [0.12, 0.14, 0.06]
        } else if ((f === F.GRASS || f === F.GRAZED) && rnd(x, y) > 0.93) {
          n = 1
          s = 1
          tint = [0.13, 0.125, 0.062]
        }
        for (let j = 0; j < n; j++) {
          const t = treeMs[kind],
            k2 = cnt[kind]
          if (k2 >= Q.trees) continue
          const a = rnd(i, j * 3 + 1),
            b = rnd(i, j * 3 + 2),
            z = rnd(i, j * 3 + 3),
            gate = f === F.SHIELD && inC,
            gx = gate && x % 16 === 1 ? (j ? 0.27 : 0.73) : a,
            gy = gate && x % 16 !== 1 ? (j ? 0.27 : 0.73) : b,
            X = (x + gx - W / 2) / 2,
            Z = (y + gy - H / 2) / 2,
            h = (0.13 + 0.13 * z) * s * VX * 0.62,
            w = h * (0.62 + 0.3 * a)
          M.makeScale(w, h, w)
          RY.makeRotationY(a * 6.283)
          M.premultiply(RY)
          M.setPosition(X, heightAt(X, Z) - 0.01, Z)
          t.setMatrixAt(k2, M)
          const v = 0.75 + 0.6 * b
          col.setRGB(tint[0] * v * (0.9 + 0.3 * z), tint[1] * v, tint[2] * v * (0.85 + 0.3 * a))
          t.setColorAt(k2, col)
          cnt[kind]++
          k++
        }
      }
      treeMs.forEach((t, q) => {
        t.count = cnt[q]
        t.instanceMatrix.needsUpdate = true
        t.instanceColor.needsUpdate = true
      })
    }
    treeMs.forEach(t => (t.visible = alt < 60))

    if (R) {
      /* flames */ const a = flameG.attributes.a.array,
        b = flameG.attributes.b.array,
        T = R.touched,
        A = R.arr
      let k = 0
      const list = []
      const reach = alt < 90 ? 170 : 420
      for (let i = R.upto - 1; i >= 0; i--) {
        const q = T[i],
          age = clockT - A[q]
        if (age > 4200) break
        const f = R.eff[q]
        if (f === F.ROAD || age > LIFE(f)) continue
        const x = ((q % W) + 0.5 - W / 2) / 2,
          z = (((q / W) | 0) + 0.5 - H / 2) / 2,
          d = Math.hypot(x - c.x, z - c.z)
        if (d < reach) list.push([d, q, x, z, age, f])
      }
      list.sort((p, q) => p[0] - q[0])
      const kk = Math.min(179, (clockT / 600) | 0),
        wind = R.wx[0][kk]
      for (const [d, q, x, z, age, f] of list) {
        const reps = d < 25 && f !== F.HOMES ? 3 : d < 60 ? 2 : 1
        for (let j = 0; j < reps && k < Q.flames; j++) {
          const r1 = rnd(q, j * 2 + 5),
            r2 = rnd(q, j * 2 + 6),
            L = LIFE(f),
            g = age / L,
            build = f === F.HOMES || f === F.GARDEN || f === F.SHIELD
          const m =
              f === F.FOREST ? 24 + wind * 0.55 : f === F.THINNED ? 14 + wind * 0.2 : build ? 24 : 5 + wind * 0.06,
            env = Math.min(1, g * 9 + 0.25) * Math.pow(1 - g, 0.7),
            h = (m / 100) * VX * (0.55 + 0.8 * r1) * (0.45 + 0.55 * env)
          const far = Math.min(build ? 1.7 : 3, 1 + d / (build ? 160 : 30))
          const X = x + (r1 - 0.5) * 0.5,
            Z = z + (r2 - 0.5) * 0.5
          a.set([X, heightAt(X, Z) + (build ? (topAt[q] ? topAt[q] * (0.35 + 0.6 * r2) : 0.1) : -0.02), Z, 0], k * 4)
          b.set([h * far, (build ? 0.22 : 0.3) * (0.8 + 0.5 * r2) * Math.min(2.6, 1 + d / 90), r2, env], k * 4)
          k++
        }
        if (k >= Q.flames) break
      }
      flameG.instanceCount = k
      flameG.attributes.a.needsUpdate = flameG.attributes.b.needsUpdate = true
      {
        const pa = plG.attributes.a.array,
          pb = plG.attributes.b.array,
          built = list.filter(l => l[5] === F.HOMES || l[5] === F.GARDEN || l[5] === F.SHIELD),
          keep = Q.plumes / Math.max(1, built.length)
        let n = 0
        for (const [, q, x, z, age, f] of built) {
          if (n >= Q.plumes) break
          if (rnd(q, 9) > keep) continue
          const g = age / LIFE(f),
            s = Math.min(1, g * 7) * Math.min(1, (1 - g) * 4),
            y = heightAt(x, z) + (topAt[q] || 0.1) * 0.8
          for (let j = 0; j < PUFF; j++) {
            pa.set([x, y, z, rnd(q, 20) + j / PUFF], (n * PUFF + j) * 4)
            pb[n * PUFF + j] = s
          }
          n++
        }
        plG.instanceCount = n * PUFF
        plG.attributes.a.needsUpdate = plG.attributes.b.needsUpdate = true
      }
      /* embers */ const p = emG.attributes.p.array,
        q2 = emG.attributes.q.array
      k = 0
      const at = (e, t) => {
        const u = Math.min(1, Math.max(0, t)),
          x0 = ((e.a % W) + 0.5 - W / 2) / 2,
          z0 = (((e.a / W) | 0) + 0.5 - H / 2) / 2,
          x1 = ((e.b % W) + 0.5 - W / 2) / 2,
          z1 = (((e.b / W) | 0) + 0.5 - H / 2) / 2,
          D = Math.hypot(x1 - x0, z1 - z0),
          x = x0 + (x1 - x0) * u,
          z = z0 + (z1 - z0) * u
        return [x, heightAt(x, z) + 4 * u * (1 - u) * Math.min(38, D * 0.16) + 0.05, z]
      }
      for (const e of emb) {
        if (k >= EMB) break
        const hold = 240
        if (clockT < e.t0 || clockT > e.t1 + hold) continue
        const span = Math.max(60, e.t1 - e.t0),
          u = (clockT - e.t0) / span,
          tail = Math.min(0.35, 40 / Math.hypot((e.a % W) - (e.b % W), ((e.a / W) | 0) - ((e.b / W) | 0)) + 0.06),
          g = u > 1 ? (e.lit ? 2.2 : 0.6) * Math.max(0, 1 - (clockT - e.t1) / hold) : e.lit ? 1.3 : 0.7
        p.set([...at(e, u - tail), g], k * 4)
        q2.set([...at(e, u), 0.008], k * 4)
        k++
      }
      emG.instanceCount = k
      emG.attributes.p.needsUpdate = emG.attributes.q.needsUpdate = true
    }
    if (Q.shadow) {
      const reach = Math.min(170, Math.max(9, alt * 2.2)),
        key = `${((fx / reach) * 6) | 0},${((fz / reach) * 6) | 0},${(Math.log2(reach) * 3) | 0},${(clockT / 240) | 0}`
      if (key !== shadowAt) {
        shadowAt = key
        const s = U.uSun.value
        sun.target.position.set(fx, heightAt(fx, fz), fz)
        sun.position.copy(sun.target.position).addScaledVector(s, 400)
        const o = sun.shadow.camera
        o.left = o.bottom = -reach
        o.right = o.top = reach
        o.near = 50
        o.far = 900
        o.updateProjectionMatrix()
        sun.shadow.normalBias = reach / 500
        gl.shadowMap.needsUpdate = true
      }
    }
  }
  const stats = { calls: 0, tris: 0 }
  let expo = 0
  const base = { e: 1, k: 1 }
  const shade = (x, z) => {
    const i = Math.floor(x / 10 + 67),
      j = Math.floor(z / 10 + 59)
    return i < 0 || j < 0 || i >= SW || j >= SH ? 0 : smokeS[j * SW + i]
  }
  function render(focus, clock, fade = 1) {
    U.uClock.value = clock
    {
      const c = cam.position,
        d = U.uSun.value,
        m = 1 / Math.max(d.y, 0.12),
        low = Math.max(0, 1 - (c.y - heightAt(c.x, c.z)) / 60),
        s =
          shade(c.x + d.x * m * 4, c.z + d.z * m * 4) +
          shade(c.x + d.x * m * 14, c.z + d.z * m * 14) +
          0.7 * shade(c.x + d.x * m * 30, c.z + d.z * m * 30),
        want = 1 + low * 0.75 * (1 - Math.exp(-Math.min(s, 2.4) * 0.95))
      expo = expo ? expo + (want - expo) * 0.06 : want
      finalP.uniforms.uExp.value = base.e * expo
      U.uFk.value = base.k / Math.sqrt(expo)
    }
    {
      const d = Math.max(cam.position.y - heightAt(cam.position.x, cam.position.z), 0.3),
        n = Math.min(20, Math.max(0.1, d * 0.06))
      cam.near = n
      cam.far = 1400 + d * 5
      cam.updateProjectionMatrix()
      PU.uNear.value = n
      PU.uFar.value = cam.far
    }
    cam.updateMatrixWorld()
    near(focus)
    emM.material.uniforms.uPx.value = (2 * Math.tan((cam.fov * Math.PI) / 360)) / size[1]
    gl.info.reset()
    gl.setRenderTarget(main)
    gl.setClearColor(0, 1)
    gl.clear()
    gl.render(scene, cam)
    PU.tDepth.value = main.depthTexture
    PU.uInv.value.copy(cam.projectionMatrixInverse).premultiply(cam.matrixWorld)
    PU.uCam.value.copy(cam.position)
    cam.getWorldDirection(PU.uFwd.value)
    blit(smokeP, smoke)
    softP.uniforms.t.value = smoke.texture
    softP.uniforms.px.value.set(1 / smoke.width, 1 / smoke.height)
    blit(softP, smoke2)
    let src = main.texture,
      w = size[0],
      h = size[1]
    down.forEach((d, i) => {
      const m = i ? downP : brightP
      m.uniforms.t.value = src
      m.uniforms.px.value.set(1 / w, 1 / h)
      blit(m, d)
      src = d.texture
      w = d.width
      h = d.height
    })
    for (let i = down.length - 2; i >= 0; i--) {
      upP.uniforms.t.value = i === down.length - 2 ? down[i + 1].texture : up[i + 1].texture
      upP.uniforms.b.value = down[i].texture
      upP.uniforms.px.value.set(1 / down[i + 1].width, 1 / down[i + 1].height)
      blit(upP, up[i])
    }
    const f = finalP.uniforms
    f.tMain.value = main.texture
    f.tCloud.value = smoke2.texture
    f.tBloom.value = up[0].texture
    f.uPix.value.set(1.5 / size[0], 1.5 / size[1])
    f.uCloudPx.value.set(1.2 / smoke.width, 1.2 / smoke.height)
    f.uFade.value = fade
    blit(finalP, null)
    stats.calls = gl.info.render.calls
    stats.tris = gl.info.render.triangles
  }
  function pick(nx, ny) {
    const r = new THREE.Raycaster()
    r.setFromCamera(new THREE.Vector2(nx, ny), cam)
    const o = r.ray.origin,
      d = r.ray.direction
    let t = 0
    for (let i = 0; i < 700; i++) {
      const p = o.clone().addScaledVector(d, t),
        g = p.y - heightAt(p.x, p.z)
      if (g < 0.02) return worldToCell(p.x, p.z).map(Math.floor)
      t += Math.max(0.02, g * 0.6)
      if (t > 9000) return null
    }
    return null
  }
  return {
    lawn,
    gl,
    cam,
    scene,
    setFire,
    setTime,
    render,
    resize,
    pick,
    heightAt,
    stats,
    setScale: s => {
      scale = s
    },
    project: (x, z, up = 0) => {
      const p = new THREE.Vector3(x, heightAt(x, z) + up, z).project(cam)
      return p.z < 1 ? [p.x, p.y] : null
    },
    effD,
    tEff,
    dispose: () => gl.dispose(),
  }
}

// The findings sheet. Numbers come from data/findings.json, written by tools/figures.py from the result files.
import { dots, lines, table, el, say } from './findings.js'
const p = (...t) => el('p', {}, ...t),
  h3 = t => el('h3', {}, t),
  pct = v => `${Math.round(v * 100)}%`,
  iv = v => `${say(v[0])} (${say(v[1])} to ${say(v[2])})`
const nice = v => {
  const p = 10 ** Math.floor(Math.log10(v / 4))
  return 4 * p * [1, 2, 4, 5, 10].find(k => 4 * k * p >= v)
}
const fig = (title, words, chart, tab) => {
  const f = el('figure', {}, el('div', {}, h3(title), ...words.map(w => p(w)), tab), el('div', { class: 'plot' })),
    box = f.lastChild
  const draw = () => {
    const w = Math.max(320, Math.min(760, box.clientWidth || 700))
    if (box.dataset.w == w) return
    box.dataset.w = w
    box.replaceChildren(chart(w))
  }
  new ResizeObserver(draw).observe(box)
  return f
}
export function report(F, S) {
  const A = F.ablation_outside,
    B = F.ablation_inside,
    E = F.evac,
    X = F.final,
    W = F.walls_inside,
    D = el('div'),
    unit = 'people per fire'
  const r1 = [
    ['As drawn', 'plan', 1],
    ['No farm belt', 'no_farm_belt'],
    ['No rim stack', 'no_rim_stack'],
    ['No 20 m lanes', 'no_lanes'],
    ['No Shield Rim', 'no_shield'],
    ['No rim stack or Shield Rim', 'no_rim_no_shield'],
    ['No defences at all', 'nothing'],
  ].map(([name, k, hot]) => ({ name, v: A[k].people, n: A[k].n, hot }))
  const r2 = [
    ['Fire-rated', 'rated_homes'],
    ["Like Canberra's in 2003", 'plan', 1],
    ['Timber', 'timber_homes'],
    ['Timber, and no 20 m lanes', 'timber_no_lanes'],
  ].map(([name, k, hot]) => ({ name, v: B[k].people, n: B[k].n, hot }))
  const ds = [0, 10, 20, 30, 45, 60, 90, 120]
  D.append(
    el('h2', {}, 'The walls stop a bushfire. A fire that starts in the suburbs is the harder problem.'),
    p(
      `On a random bad day with a tenth of the green walls gone dry, a bushfire outside Lattice City burns the blocks of ${say(A.plan.people[0])} people on average, out of 14 million. With no defences it burns the blocks of ${say(A.nothing.people[0])}. The worst fires the search could find all start inside, on an ordinary block, and how bad they get depends on what the homes are built from. The plan does not say.`,
    ),
    fig(
      'Which defence earns its place',
      [
        `Each dot is the average over ${A.plan.n} random bushfires, the same fires for every layout. The Shield Rim matters most: take it out and losses go up ${Math.round(A.no_shield.ratio)} times. The 400 m rim stack in front of it looks idle until then. Take both out and losses go up ${say(A.no_rim_no_shield.ratio)} times.`,
        `The farm belt cuts losses to about ${pct(1 / A.no_farm_belt.ratio)} of what they would be. Taking out the Fire Rivers or the bulkheads made no difference this could measure.`,
      ],
      w => dots(r1, { unit, lo: 1, hi: 100000, w }),
      table(
        ['Layout', unit, '95% interval'],
        r1.map(r => [r.name, say(r.v[0]), `${say(r.v[1])} to ${say(r.v[2])}`]),
      ),
    ),
    fig(
      'What the homes are built from',
      [
        `Fires started on ${say(B.plan.n)} random home blocks. With homes that burn the way Canberra's did in 2003, a fire takes the blocks of ${say(B.plan.people[0])} people. With timber homes it takes ${say(B.timber_homes.people[0])}. The 20 m lane is the narrowest wall in the plan and does the most in here: without it the timber figure is ${say(B.timber_no_lanes.people[0])}.`,
        `Letting 30% of the green walls dry out moved the Canberra figure from ${say(W.w0.people[0])} to ${say(W.w30.people[0])}.`,
      ],
      w => dots(r2, { unit, lo: 10, hi: 100000, w }),
      table(
        ['Homes', unit, '95% interval'],
        r2.map(r => [r.name, say(r.v[0]), `${say(r.v[1])} to ${say(r.v[2])}`]),
      ),
    ),
    fig(
      'How long the warning can wait',
      [
        `People caught at home or in traffic when their block burns, over the six worst places the searches found, timber homes. Even with no delay the fire catches ${say(E.delay0.caught[0])} on average, because the first block goes before anyone has left. Waiting an hour raises that to ${say(E.delay60.caught[0])}.`,
        `If everyone walks to the park in their own block, ${say(E.drive0.caught[0])} are caught. If everyone drives, ${say(E.drive1.caught[0])}, and about ${Math.round(E.drive1.courts)} Refuge Courts fill up.`,
      ],
      w =>
        lines([{ name: 'caught', hot: 1, pts: ds.map(d => [d, E['delay' + d].caught]) }], {
          w,
          xt: 'minutes from fire to warning',
          yt: 'people',
          top: nice(Math.max(...ds.map(d => E['delay' + d].caught[2]))),
        }),
      table(
        ['Delay, minutes', 'Caught', '95% interval'],
        ds.map(d => [
          d,
          say(E['delay' + d].caught[0]),
          `${say(E['delay' + d].caught[1])} to ${say(E['delay' + d].caught[2])}`,
        ]),
      ),
    ),
  )
  const c = el('div', { class: 'cols' }),
    box = (t, ...k) => c.append(el('div', {}, h3(t), ...k)),
    M = F.melton.as_drawn,
    G = F.embers_all
  box(
    "Against the plan's own claims",
    p(
      `"Do embers get over the wall? Not tested." They do. On ${pct(G.any[0])} of ${G.days} bad days an ember that could start a fire crossed the ring road, and on ${pct(G.started[0])} one did start a fire inside. The rim is 700 m deep and ${pct(G.beyond_700)} of them flew right over it; half came down more than ${(G.median_m / 1000).toFixed(1)} km in.`,
    ),
    p(
      `"63% never leave the first room" with a tenth of the walls failing. In this model ${pct(W.w10.one_room[0])} stay in one room with Canberra-type homes and ${pct(W.t10.one_room[0])} with timber. Theirs burned the whole room every time; here a fire usually stops at a lane.`,
    ),
    p(
      `"One house lost" in the Melton story. Over 300 runs of that day, ${pct(1 - M.any_home)} lost no home at all. The average was the blocks of ${say(M.people)} people and the worst was ${say(M.max)}.`,
    ),
    p(
      `The wind change is not the danger here that it was in 2009. Without it, losses from outside fires go from ${say(F.change.plan_change.people[0])} people to ${say(F.change.plan_none.people[0])}. The change turns the fire, but it also brings cool, damp air.`,
    ),
    p(
      `"Can everyone leave? A rule." Clearing everyone within 5 km of one suburban fire means moving about ${say(E.delay10.warned[0])} people. With half of them walking, the exits cope and the Refuge Courts, 50,000 places each, almost never fill.`,
    ),
  )
  box(
    'Does it match anything real?',
    p(
      'Kilmore East, 7 February 2009. Flame spread alone reaches Strathewen at 16:34; it was reported there at 16:20. With embers switched on the model gets there at 15:26, about an hour early. Burnt area by midnight is about 115,000 ha, against more than 100,000 reported. Its farthest ember is typically 19 km; the real one was 35.',
    ),
    p(
      'House losses near a forest edge fall away about as they did in Duffy, Canberra, in 2003: half within 150 m against 145, and 95% within 400 m against 340. The ember numbers were tuned to these cases, so this is a fit and not an independent test. The flame-spread equations were not tuned.',
    ),
  )
  box(
    'Where it is weakest',
    p(
      `How fire passes from house to house, and across a 20 m lane, is a guess fitted to one suburb. Moving the uncertain numbers two to three times either way never changed the order of the results. It does change the sizes: if fire could never cross a lane, timber homes would lose ${say(F.sensitivity_inside['jump_none-timber'].people[0])} people's blocks per fire, and if it crossed four times as often, ${say(F.sensitivity_inside['jump_quad-timber'].people[0])}. Fire-rated homes barely move.`,
    ),
    p(
      'The wind is the same everywhere. There are no fire crews. Terrain is 400 m coarse. Homes are not told apart. Streets, traffic and people are averages on an 800 m grid.',
    ),
  )
  box(
    'How to read the picture',
    p(
      'Fire, smoke, embers, traffic and people are all drawn from the simulation. Heights are drawn 2.5 times real, and flames are drawn bigger the further away you are. The dark smoke columns over burning buildings stand where the model has fire, but their size is for the eye. Small houses, trees and street details are filled in, and paddock fences are straightened. Land past the edge of the map is a mirror image and nothing there is simulated.',
    ),
    p(
      'City plan by the Future City team. This is a student model. Do not use it for real fire or evacuation decisions.',
    ),
  )
  D.append(c)
  return D
}

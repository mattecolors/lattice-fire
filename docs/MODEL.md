# The model

One C core (`core/fire.c`, `core/evac.c`) does everything. The browser runs it as WebAssembly and the experiments run it natively. `tests/same.mjs` checks that both give identical numbers.

## Ground

The city model is sampled to 50 m cells, 2,680 by 2,360 of them, covering 134 by 118 km. `tools/make_city.py` reads the land-cover picture and rebuilds the rim, the Shield Rim and the Fire Rivers at the widths written in the plan, because the drawing makes them about twice as wide. Format: [FORMAT.md](FORMAT.md).

## Fire spread

Each cell stores the time fire reaches it. A queue holds the active edge, so quiet ground costs nothing. Fire travels along straight rays of up to 40 cells, because stepping only to the eight neighbours makes a narrow head fire run at a third of its true speed when the wind is off the grid axes.

| What | Source |
|---|---|
| Grass rate of spread, natural, grazed and eaten-out | Cheney, Gould and Catchpole 1998, coefficients from [CSIRO Spark's library](https://research.csiro.au/spark/resources/model-library/csiro-grassland-models) |
| Curing | Cruz et al. 2015, same page |
| Grass moisture from temperature and humidity | McArthur 1966, same page |
| Dry eucalypt forest rate of spread | Vesta Mk 2, Cruz et al. 2022, from the [users guide](https://research.csiro.au/vestamk2/wp-content/uploads/sites/443/2021/12/Vesta-Mk-2-users-guide-2021_a.pdf). 20 t/ha of fuel, 1 m understorey |
| Forest litter moisture | Linear fits used with Project Vesta. They reproduce the guide's table M1: 2.6% at 40°C and 5% humidity, 3.3% at 10% |
| Slope | Doubles every 10 degrees uphill (Vesta Mk 2); downhill from Sullivan et al. 2014, never below half |
| Ellipse shape | Length to breadth 1.1 U^0.464 in grass (Spark), 1 + 8.729(1 - e^(-0.030U))^2.155 in forest (Canadian FBP System) |
| Fire crossing a road | Wilson 1988, 1/(1 + e^-(1.36 + 0.00036 I - 0.38 w)). The coefficients were checked against worked values in [Swedosh and Hilton 2021](https://mssanz.org.au/modsim2021/papers/G3/swedosh.pdf) |
| Spread from house to house | Hamada 1951 as used in HAZUS |
| Tree belts in the farm belt | The plan's own figure: wind held at 60%. That gives about 0.62 of the rate of spread |

Homes burn within a 200 m block. Flame does not cross a 40 m Green Street. It crosses a 20 m lane with a 5% chance per 50 m of frontage, multiplied by the share of homes that are not fire-resistant.

## Embers

Distance is a Weibull distribution with shape 1/1.95 and scale 204 m. That one curve gives a median of 0.10 km, a mean of 0.39 km, 10% past 1 km and 2% past 3 km. [Storey et al. 2020](https://mdpi.com/2571-6255/3/2/10/htm) measured 0.1, 0.4, 10% and 2% over 4,219 spot fires. The scale grows with rate of spread to the power 0.55, and a burning forest cell throws 0.0035 embers able to start a fire. Those two numbers are a compromise between Storey's ordinary fires and Kilmore East.

An ember that lands starts a fire with a chance set by what it lands on and by Schroeder's 1969 ignition formula. Wet lawn is 1% of dry litter. A new fire loses about nine minutes getting up to speed (FBP acceleration, 0.115 per minute).

Close to a forest edge there is also a dense short shower, mean 60 m. Homes that burn throw their own embers, median 45 m at 50 km/h. The chance that an ember starts a house fire (0.10), the number a 50 m cell of burning homes throws (0.5) and the lane-crossing chance were set so that losses fall away from a forest edge about as they did in Duffy in 2003.

## Homes

The plan says the Shield Rim, the river frontages and the outermost row are concrete or BAL-40. It does not say what ordinary homes are built from. So every result is given for a stated kind:

* **Like Canberra's in 2003**: the setting that matches Duffy. Hamada's fire-resistant share is 0.5, and 45% of 50 m cells resist flame from next door.
* **Timber, close together**: share 0.
* **Fire-rated**: share 0.9.

## Weather

A day shaped like 7 February 2009 and scaled to the chosen peaks: temperature peaks at 15:00, wind builds to noon, and at the change the direction swings, temperature falls 15 degrees in 15 minutes and humidity rises. Random days draw mean wind 40 to 65 km/h, 38 to 46.4°C, humidity 5 to 15%, north-west to north wind, and a change between 15:00 and 19:00. [BoM](https://media.bom.gov.au/social/blog/2025/remembering-black-saturday-the-extraordinary-weather-behind-victorias-2009-bushfires/) reports 40 to 60 km/h averages on the day and 46.4°C in Melbourne. The wind is the same everywhere on the map.

## Defences

A wall is dry and unmown with the stated probability, in pieces about 800 m long. A dry piece burns like uncut grass. Water in a Fire River stays water. Drenchers on the Shield Rim are in its low chance of catching (0.001 per ember).

## Smoke and people

Smoke is carried by the wind on a 1 km grid. Two per cent of burnt fuel becomes fine particles and a fifth of that stays in the lowest kilometre. Traffic drives only as fast as it can stop within what it can see.

People live where the model's building volume is, scaled to 14 million. When fire comes within 5 km they are told ten minutes later, and leave home after a random delay averaging 40 minutes (Rayleigh). Half walk to the park in their own block, which the plan puts within 400 m. Half drive over the 800 m Green Street grid to the cheapest Refuge Court (50,000 places) or bay shore that has room and no fire within 2.5 km. A street carries 7,000 people an hour outbound: four lanes, half the 1,462 vehicles per lane per hour [measured during the Silverado evacuation](https://link.springer.com/article/10.1007/s10694-025-01813-y) to allow for junctions, 2.4 people per car. Radials every 4 km carry double. Queues hold at most 8,000 people per 800 m square and spill back.

"Caught" means still at home, or in a queue in the same square, when their block starts to burn.

## Validation

* `tests/analytic.c`: distance, area and width against exact answers in uniform fuel, no wind and seven wind angles, at 25, 50 and 100 m cells.
* `tests/kilmore.c`: Kilmore East on 7 February 2009, over a simplified strip of country.
* `tests/duffy.c`: how far into suburbs homes burn.

Numbers are in the [README](../README.md#does-it-match-anything-real).

Kilmore East targets: front at Strathewen 16:20 after an 11:47 start (39.5 km); a 55 km flank when the change came about 18:30; more than 100,000 ha by midnight; embers to 35 km, 10 to 15 km typical. From [CSIRO](https://blog.csiro.au/?p=8731), [Tolhurst's report to the Royal Commission](http://royalcommission.vic.gov.au/getdoc/5905c7bb-48f1-4d1d-a819-bb2477c084c1/EXP.003.001.0017.pdf) and the [timeline collected on Wikipedia](https://en.wikipedia.org/wiki/Black_Saturday_bushfires). Duffy distances: [Chen and McAneney](https://www.naturalhazards.com.au/crc-collection/downloads/bushfire-penetration-urban-areas.pdf).

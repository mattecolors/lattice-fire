# Loading another city

The core reads flat little-endian files from one folder. Rows run north to south, columns west to east. Only `core/batch.c`, `core/wasm.c` and `page/city.js` know the grid size (2680 by 2360 cells of 50 m); change it there for another map. The population and street grid is 800 m, 16 cells.

| File | Type | Meaning |
|---|---|---|
| `fuel.u8` | byte per cell | 0 water, 1 bare, 2 forest, 3 uncut grass, 4 grazed or mown grass, 5 wet lawn or grove, 6 saltbush or solar, 7 crops, 8 homes, 9 Shield (non-combustible) homes, 10 thinned forest, 11 heath, 12 garden-cluster homes, 13 road |
| `alt.u8` | byte per cell | what the cell would be without its part of the plan |
| `part.u8` | byte per cell | 0 none, 1 rim stack, 2 Shield Rim, 3 Fire River, 4 bulkhead, 5 ring round a reserve, 6 farm belt, 7 managed band under the ranges |
| `wall.u16` | 2 bytes per cell | wall piece number; cells with the same number fail together, 0 never fails |
| `city.u8` | byte per cell | 1 inside the ring road |
| `edge.u8` | byte per cell | distance to the ring road: 0 to 99 inside in 100 m steps, 100 to 200 outside in 50 m steps |
| `rimkind.u8` | byte per cell | nearest rim: 1 grass, 2 forest, 3 ranges, 4 south-east farms, 5 coast (only used by `batch embers`) |
| `room.u16` | 2 bytes per cell | room number, 0 none (only used for counting) |
| `elev.i16` | 336 by 296 | ground height in metres |
| `pop.f32` | 168 by 148 | people per 800 m square |
| `courts.i32` | list | index of each Refuge Court's 800 m square |

With no plan to test, set `alt` equal to `fuel` and `part` to zero. The smallest useful city is `fuel`, `city`, `edge`, `elev` and `pop`, with the rest zero.

`tools/make_city.py` is the converter for this city. `tools/make_page_data.py` packs the same files for the page, plus buildings: nine int16 each (x and y in sixteenths of a cell less 16384, width and depth in metres, height in decimetres, turn in milliradians, wall and roof colour).

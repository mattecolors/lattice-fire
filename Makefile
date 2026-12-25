CC ?= gcc
# contraction off keeps results identical to the WebAssembly build
CFLAGS = -O3 -march=native -ffp-contract=off -Wall -Wno-misleading-indentation
CORE = core/fire.c core/evac.c
HDR = core/fire.h core/mathx.h

all: build/batch page/core.js

build/batch: core/batch.c $(CORE) $(HDR)
	@mkdir -p build
	$(CC) $(CFLAGS) -o $@ core/batch.c $(CORE) -lm

# the page loads the core from a script, because some hosts will not serve .wasm
page/core.js: page/core.wasm
	printf 'export default "%s"\n' "$$(base64 -w0 $<)" > $@

page/core.wasm: core/wasm.c $(CORE) $(HDR)
	clang --target=wasm32 -O3 -ffp-contract=off -nostdlib -fno-builtin-memset -fno-builtin-memcpy -Wl,--no-entry -Wl,--strip-all -Wl,-z,stack-size=262144 -o $@ core/wasm.c $(CORE)

build/%: tests/%.c $(CORE) $(HDR)
	@mkdir -p build
	$(CC) $(CFLAGS) -o $@ $< $(CORE) -lm

test: build/analytic build/weather build/batch page/core.js
	build/weather
	build/analytic > results/analytic.csv
	node tests/same.mjs
	python3 tests/figures_match.py

.PHONY: all test

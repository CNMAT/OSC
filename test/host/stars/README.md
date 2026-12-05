# Star patterns: timing and mutation grading

Tools for `OSCMatch.c`'s handling of `*`, run by hand like `../alloc/`: the
timing bench with `table.py` and `count.py` beside it, and the mutation
grading. None is part of `make` or `make asan`. The tests they back are in
`../patterns.cpp`, `../regressions.cpp` and `../starswitches.py`, which are.

## `bench.cpp`: one match, as the stars grow

Times one `osc_match()` with no star, where only `osc_match()`'s own loop runs;
then one star with a long run after it, which the old code walked to the end
of each part and refused at the first comparison, and the new rescans once per
character of the address part; then `"/"` + k `'*'` + `"z"` against
`"/display"`, for k from 1 to 4000; then `"*a"` a hundred times and `"*b"`
against `"/"` and 32 `'a'`, which the old search took every way of; then the
same long run after three stars. Build it against the `OSCMatch.c` to be
measured, compiled as C, the way a board compiles it:

```sh
cd test/host/stars
cc  -std=c99   -O1 -I ../../.. -c ../../../OSCMatch.c -o OSCMatch.o
c++ -std=c++11 -O1 -I ../../.. bench.cpp OSCMatch.o -o bench && ./bench
# the matcher before, for comparison
git show b4150b6:OSCMatch.c > OSCMatch.before.c
cc  -std=c99   -O1 -I ../../.. -c OSCMatch.before.c -o OSCMatch.o
c++ -std=c++11 -O1 -I ../../.. bench.cpp OSCMatch.o -o bench && ./bench 30
```

The argument is the budget in seconds for one call (default 30), and the first
line of the output repeats it. A call that runs past it ends the run, with its
row marked.

Measured on 2026-12-03 on an Apple M5 (macOS 26.2) with Apple clang 21.0.0 at
`-O1`: four runs of each, alternating, all in `bench-2026-12-03-m5.txt` with the
load at the time. `python3 table.py bench-2026-12-03-m5.txt` prints this table;
each cell is the range over the runs. No board was measured.

| one match | before (4 runs) | after (4 runs) |
|---|---|---|
| `"/display/x" vs "/display/y", no star` | 19.8 ns – 23.7 ns | 21.9 ns – 22.4 ns |
| `"/*" + 1000 'a' + "b" vs "/" + 1000 'a'` | 506 ns – 631 ns | 1.07 ms – 1.33 ms |
| `"/" + 1 '*' + "z" vs /display` | 8.14 ns – 8.33 ns | 23.6 ns – 24.6 ns |
| `"/" + 2 '*' + "z" vs /display` | 7.93 ns – 8.97 ns | 24.8 ns – 25.8 ns |
| `"/" + 3 '*' + "z" vs /display` | 271 ns – 291 ns | 25.0 ns – 25.7 ns |
| `"/" + 5 '*' + "z" vs /display` | 1.79 µs – 1.90 µs | 25.5 ns – 27.3 ns |
| `"/" + 10 '*' + "z" vs /display` | 38.9 µs – 43.6 µs | 27.4 ns – 29.6 ns |
| `"/" + 15 '*' + "z" vs /display` | 312 µs – 337 µs | 28.9 ns – 31.9 ns |
| `"/" + 20 '*' + "z" vs /display` | 1.49 ms – 1.60 ms | 31.4 ns – 35.2 ns |
| `"/" + 25 '*' + "z" vs /display` | 5.24 ms – 5.99 ms | 32.7 ns – 37.1 ns |
| `"/" + 30 '*' + "z" vs /display` | 15.5 ms – 15.8 ms | 34.9 ns – 40.3 ns |
| `"/" + 35 '*' + "z" vs /display` | 39.5 ms – 43.9 ms | 36.0 ns – 42.6 ns |
| `"/" + 40 '*' + "z" vs /display` | 88.6 ms – 93.5 ms | 37.9 ns – 43.3 ns |
| `"/" + 50 '*' + "z" vs /display` | 362 ms – 379 ms | 41.7 ns – 48.5 ns |
| `"/" + 60 '*' + "z" vs /display` | 1.17 s – 1.22 s | 49.1 ns – 56.8 ns |
| `"/" + 70 '*' + "z" vs /display` | 3.27 s – 3.44 s | 52.5 ns – 62.1 ns |
| `"/" + 80 '*' + "z" vs /display` | 8.46 s – 8.52 s | 56.5 ns – 69.4 ns |
| `"/" + 100 '*' + "z" vs /display` | past the budget in 4 of 4 | 70.5 ns – 79.4 ns |
| `"/" + 400 '*' + "z" vs /display` | not reached | 197 ns – 234 ns |
| `"/" + 4000 '*' + "z" vs /display` | not reached | 1.60 µs – 1.93 µs |
| `"/" + "*a" x 100 + "*b" vs "/" + 32 'a'` | not reached | 90.4 ns – 100 ns |
| `"/***" + 1000 'a' + "b" vs "/" + 1000 'a'` | not reached | 1.07 ms – 1.09 ms |

With no star the two ranges overlap. One or two stars, which had code of their
own, now take about three times as long against `/display`, and the long run
after one star, which the old code refused after a walk to the end of each
part, now costs a rescan per character. The last row is 1001·1002/2 + 3 =
501504 steps: quadratic in the address part, which a board's own handler
strings set, and linear in the pattern, which the client sends.

The old search made 2·C(n+k, k) − 1 calls of itself for n = 7 and k = 3 to
30, and recursed k + 7 deep, 4007 levels for 4000 stars. `count.py` counts
them in a copy of the old `OSCMatch.c` taken from git
(`python3 count.py [revision]`).

Flash: `examples/PatternMatching` for `arduino:avr:uno` (avr-gcc 7.3.0) went
from 5062 to 4666 bytes, and its 400 bytes of globals did not change.

## `mutants.py`: do the tests catch a broken matcher?

```sh
python3 test/host/stars/mutants.py          # plain build
python3 test/host/stars/mutants.py --asan   # under ASan and UBSan
```

Each mutant is one deliberate break of the star or part handling: trailing
stars not stepped over, stepped over with more after them, or stepped over
round the two switches; a switch that turns off a count of stars not its own;
a `?` or a `[...]` that takes a `/` of the address; a `[...]` or `{...}` in
`osc_match()`'s own loop that reaches past the part's `/`; no backing up,
backing up that does not move on, or backing up to the first star instead of
the most recent; a `{...}` that takes one character; giving up when the address
part runs out; a star or a `[...]` that reaches past the part's `/`; a part's
end not checked. One more breaks the test, not the matcher: random patterns
that can match nothing, which only the check against vacuity in `patterns.cpp`
notices. `patterns` and `regressions` are built with the mutant in place and
`../starswitches.py` runs on the broken `OSCMatch.c`; a mutant is caught when
any of them exits non-zero or runs out of time. A mutant whose text is not
found exactly once counts as not applied, never as caught, and the unbroken
files must pass all three first.

On 2026-12-03 all 17 were applied and caught, in a plain build and under ASan
and UBSan.

# Fast makefun-diff

A faster drop-in for makefun-diff 1.0.0, written for the make.fun competition
**"Diff two texts faster, 27 November 2026"** (diff-speed-01-run-20261126,
$100 over 10 places of $10 each).

`run(input)` returns exactly the answer makefun-diff 1.0.0's `diffPatch`
returns for `{ old, new }`: make.fun's own patch of the two texts, as one
string — same lines, same Myers greedy edit script with make.fun's
deletion-wins tie-break, same hunks, same `%` line for a final line with no
newline.

## How it is faster

The search is the same greedy Myers search, but:

- lines are keyed once by a cheap 32-bit mix of their length and sampled
  characters (the mix is only a fast filter; every comparison it passes is
  confirmed against the line itself), so the snake compares integers;
- the furthest-reaching point per diagonal lives in flat `Int32Array` V rows,
  one row per edit depth, instead of one linked-list path object per
  diagonal per depth;
- the rows are the trace the backtrack needs, so the script it rebuilds is
  the greedy search's own script, tie-break for tie-break.

Locally it runs the kit's 4-case practice set in about 0.5 s of CPU, against
about 1.35 s for the house baseline's own driver — roughly 2.7x faster —
and matches the reference byte for byte on the whole practice set and on
thousands of randomized differential cases.

## Run it

Node 22 (the harness runs `node /bot/main.ts`):

```sh
MAKEFUN_INPUT_DIR=<dir with cases.json> MAKEFUN_OUTPUT_DIR=<dir> node main.ts
```

`main.ts` reads every case from `<input>/cases.json`, answers each one alone
with `run()` from `solve.js`, and writes `<output>/answers.json`. No
dependencies, no network, stdlib only.

## License

MIT. See `LICENSE`.

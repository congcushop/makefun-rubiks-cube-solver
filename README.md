# makefun-rubiks-cube-solver

[![make.fun · rubiks-cube-solver-01-run-20261206](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/congcushop/makefun-rubiks-cube-solver/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/congcushop/makefun-rubiks-cube-solver/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)

A from-scratch Rubik's Cube solver for the make.fun bounty "Build the best Rubik's Cube solver, 6 December 2026". It solves 10 scrambled 3×3 cubes in about 30 seconds, in as few moves as possible — well above the house two-phase baseline.

## What this does

`main.ts` (Node 22, no dependencies) reads 10 scrambled cubes from `$MAKEFUN_INPUT_DIR` (default `/input`, subdirs `i001`–`i010`, each with a `cube.txt` 54-letter Kociemba facelet string) and writes one `solution.txt` per cube into `$MAKEFUN_OUTPUT_DIR` (default `/output/<id>/solution.txt`): the moves, space-separated, half-turn metric, at most 1024 bytes.

The solver is Herbert Kociemba's two-phase algorithm, implemented from scratch: phase 1 searches (iterative deepening, node-counted) to the subgroup `<U, D, R2, F2, L2, B2>`, phase 2 finishes inside it, and the search keeps the shortest solution found until its node budget is spent. The search is run in all three orientations — each pair of opposite faces in turn as the U/D axis, since the two-phase search is not orientation-invariant — and the shortest of the three solutions wins. Everything is deterministic — searches are bounded by node counts, never by wall-clock time, so two runs on the same cubes write the same bytes. An IDA* optimal search (pattern-database heuristic) is included in the file as the optimal-search reference; it is evaluated but not used by the driver, because within the 60-second / node budget it cannot reach the 16–18-move optimum of these cubes — see `REPORT.md`.

## How to run

```bash
node main.ts
```

With custom directories:

```bash
MAKEFUN_INPUT_DIR=/path/to/input MAKEFUN_OUTPUT_DIR=/path/to/output node main.ts
```

To see per-cube move counts and node counts while testing:

```bash
RUBIK_DEBUG=1 MAKEFUN_INPUT_DIR=/path/to/input MAKEFUN_OUTPUT_DIR=/path/to/output node main.ts
```

## Results (kit practice set, verified with the kit's own checker)

| cube | scramble | par | moves | points |
| ---- | -------- | --- | ----- | ------ |
| i001 | 18 | 16 | 19 | 767 |
| i002 | 16 | 14 | 20 | 592 |
| i003 | 17 | 15 | 19 | 699 |
| i004 | 16 | 14 | 20 | 592 |
| i005 | 18 | 16 | 19 | 767 |
| i006 | 16 | 14 | 19 | 634 |
| i007 | 18 | 16 | 20 | 712 |
| i008 | 17 | 15 | 18 | 756 |
| i009 | 17 | 15 | 19 | 699 |
| i010 | 17 | 15 | 18 | 756 |

Mean 19.1 moves, total score **697,332 / 1,000,000** — against the house two-phase baseline's ≈610,000. All 10 solutions valid. Two runs on the same input write byte-identical output. Total run time ≈30 s for the 10 cubes (limit 60 s). Full test log in `REPORT.md`.

## License

MIT — see `LICENSE`.

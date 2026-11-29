# rubiks-cube-solver-01-run-20261129

[![make.fun · rubiks-cube-solver-01-run-20261129](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/luckyind2020/rubiks-cube-solver-01-run-20261129/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/luckyind2020/rubiks-cube-solver-01-run-20261129/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)

A Rubik's Cube solver for [make.fun](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129): one program answers a set of 10 scrambled cubes as short as it can in the half-turn metric.

## Practice-set result

| | Score |
|---|---|
| This entry | **662,198** (10/10 answered, solutions of 16–21 moves) |
| House baseline (two-phase 1.0.0, first solution ≤ 22) | 564,967 |

## How it works

`main.ts` (Node 22, no dependencies) implements Herbert Kociemba's two-phase algorithm from scratch:

- **Cubie model** — corners/edges with orientations, parsed from the 54-letter facelet string (Kociemba order U, R, F, D, L, B).
- **Coordinates** — corner twist (2,187), edge flip (2,048), UD-slice (495) with slice-edge order (11,880), corner permutation URF–DLF (20,160) and edge permutation UR–DF (20,160).
- **Tables built at startup** — move tables for every coordinate plus four BFS pruning tables (slice×twist, slice×flip, slice×corner-perm×parity, slice×edge-perm×parity), about 1.3 s.
- **Search** — phase 1 by iterative deepening into the oriented/slice subgroup, then phase 2 inside it; the search keeps the shortest total solution it finds and goes on looking for shorter ones until a **fixed node budget** (30M nodes per cube) is spent — never the clock, so two runs write byte-identical output.
- **Verification** — every solution is replayed on the scrambled cube and only written out if it leaves the cube solved; if the bounded search ever found nothing, the length cap is raised (22 → 24 → 26) and retried.

## Run it

```sh
node main.ts
```

Reads `/input/<id>/cube.txt`, writes `/output/<id>/solution.txt` (moves separated by spaces). For a local run, `MAKEFUN_INPUT_DIR` / `MAKEFUN_OUTPUT_DIR` override the roots, as the kit's starter does. Whole practice set (10 cubes) runs in about 15 s on one CPU.

## License

MIT — see [LICENSE](LICENSE).

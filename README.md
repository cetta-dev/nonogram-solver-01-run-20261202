[![make.fun](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/cetta-dev/nonogram-solver-01-run-20261202/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/cetta-dev/nonogram-solver-01-run-20261202/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)

# Nonogram solver — make.fun `nonogram-solver-01-run-20261202`

Single-file entry (`main.ts`, Node 22, erasable TypeScript, no dependencies).

## Algorithm

- **Line solver (exact):** for each row/column, a forward/backward DP over
  block placements consistent with the known cells (`A`/`B` feasibility
  tables). A cell is forced filled when it is filled in every consistent
  placement and forced empty when it is empty in every consistent
  placement. Lines are propagated through a dirty queue to a fixpoint.
  The solver was verified against brute-force enumeration on 3,000 random
  small lines (forced cells, satisfiability, placement counts and
  enumeration all exact).
- **Search:** when propagation stalls, branch on the most constrained
  unsolved line (fewest consistent placements, counted by a capped DP,
  among the lines with the fewest unknown cells) and try its placements in
  fixed lexicographic order, recursing with propagation. After a branch
  only the crossing lines are re-queued, so a search node re-solves only
  what changed.
- **Budgets by work, never the clock:** a fixed node budget per instance
  sized by grid size (30,000 / 4,000 / 1,200 nodes for small / medium /
  large). No `Date.now()`, no `Math.random()`, no environment dependence —
  two runs are byte-identical. If a budget is exhausted, the instance is
  still answered with a best-effort grid in the correct format.

## Results (practice set, grade-local, `--driver process`)

- Score **500,000** (5/10: i001–i004, i006), all 10 answered in format,
  deterministic (L1 regrade reproduced byte for byte), 13.0/12.7 s of the
  60 s wall budget (slowest 22%, inside a third).
- House baseline (line-guess) on the same practice set: 200,000.
- Extra sets drawn from the published generator (drand rounds 34470416
  and 34460000): 400,000 each (4/10), ~15.5 s.

## Run

```sh
node main.ts   # reads /input/<id>/puzzle.txt, writes /output/<id>/solution.txt
```

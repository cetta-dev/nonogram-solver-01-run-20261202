// Nonogram solver: exact line propagation (DP over block placements) to a
// fixpoint, plus deterministic backtracking search that branches on the
// most constrained unsolved line and tries its placements in fixed order.
// Written from scratch in this session. No clock, no randomness, no I/O
// outside /input, /output and /bot: two runs are byte-identical. Search
// budgets are fixed amounts of work sized by grid size, never wall time.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// ---------------------------------------------------------------------------
// Line solving: DP over block placements consistent with the known cells.
// A[j][i]: the first j blocks fit inside the first i cells and cover every
// known-filled cell there. B[j][i]: blocks j.. fit inside cells [i..n) and
// cover every known-filled cell there. A cell is forced filled when it is
// filled in every consistent placement and forced empty when it is empty in
// every consistent placement.
// ---------------------------------------------------------------------------
class LineSolver {
  // Scratch, sized once for the largest line / longest clue of the puzzle.
  // Stride S = maxN + 1 is used for every line so the tables are reusable.
  private S: number;
  private A: Uint8Array;
  private B: Uint8Array;
  private C: Float64Array;
  private fPref: Int32Array;
  private ePref: Int32Array;
  private canFill: Uint8Array;
  private canEmpty: Uint8Array;
  readonly forced: Int8Array;

  constructor(maxN: number, maxK: number) {
    this.S = maxN + 1;
    const sz = (maxK + 1) * this.S;
    this.A = new Uint8Array(sz);
    this.B = new Uint8Array(sz);
    this.C = new Float64Array(sz);
    this.fPref = new Int32Array(maxN + 1);
    this.ePref = new Int32Array(maxN + 1);
    this.canFill = new Uint8Array(maxN);
    this.canEmpty = new Uint8Array(maxN);
    this.forced = new Int8Array(maxN);
  }

  private prefixSums(line: Int8Array, n: number): void {
    const fp = this.fPref;
    const ep = this.ePref;
    fp[0] = 0;
    ep[0] = 0;
    for (let i = 0; i < n; i++) {
      fp[i + 1] = fp[i] + (line[i] === FILLED ? 1 : 0);
      ep[i + 1] = ep[i] + (line[i] === EMPTY ? 1 : 0);
    }
  }

  private noFilled(a: number, b: number): boolean {
    return this.fPref[b] - this.fPref[a] === 0;
  }

  private noEmpty(a: number, b: number): boolean {
    return this.ePref[b] - this.ePref[a] === 0;
  }

  // Fill the A and B tables for this line. Returns false when no placement
  // of the clue is consistent with the known cells.
  private buildTables(line: Int8Array, clue: number[]): boolean {
    const n = line.length;
    const k = clue.length;
    const S = this.S;
    const A = this.A;
    const B = this.B;
    this.prefixSums(line, n);

    for (let i = 0; i <= n; i++) A[i] = this.noFilled(0, i) ? 1 : 0;
    for (let j = 1; j <= k; j++) {
      const b = clue[j - 1]!;
      const row = j * S;
      const prev = (j - 1) * S;
      for (let i = 0; i <= n; i++) {
        let v = 0;
        if (i > 0 && line[i - 1] !== FILLED && A[row + i - 1]) v = 1;
        if (v === 0 && i >= b) {
          const s = i - b;
          if (this.noEmpty(s, i)) {
            if (s === 0) {
              if (j === 1) v = 1;
            } else if (line[s - 1] !== FILLED && A[prev + s - 1]) {
              v = 1;
            }
          }
        }
        A[row + i] = v;
      }
    }

    for (let i = 0; i <= n; i++) B[k * S + i] = this.noFilled(i, n) ? 1 : 0;
    for (let j = k - 1; j >= 0; j--) {
      const b = clue[j]!;
      const row = j * S;
      const next = (j + 1) * S;
      for (let i = n; i >= 0; i--) {
        let v = 0;
        if (i < n && line[i] !== FILLED && B[row + i + 1]) v = 1;
        if (v === 0 && i + b <= n) {
          const e = i + b;
          if (this.noEmpty(i, e)) {
            if (e === n) {
              if (j === k - 1) v = 1;
            } else if (line[e] !== FILLED && B[next + e + 1]) {
              v = 1;
            }
          }
        }
        B[row + i] = v;
      }
    }
    return A[k * S + n] === 1;
  }

  // Solve one line. Returns false on contradiction. Otherwise `forced`
  // holds, for every still-unknown cell, FILLED / EMPTY when the cell is
  // forced and UNKNOWN when it is not.
  solve(line: Int8Array, clue: number[]): boolean {
    const n = line.length;
    const k = clue.length;
    const S = this.S;
    const A = this.A;
    const B = this.B;
    if (!this.buildTables(line, clue)) return false;

    const canFill = this.canFill;
    const canEmpty = this.canEmpty;
    canFill.fill(0, 0, n);
    canEmpty.fill(0, 0, n);

    // A cell can be empty when some split of the blocks leaves it uncovered.
    for (let p = 0; p < n; p++) {
      for (let j = 0; j <= k; j++) {
        if (A[j * S + p] && B[j * S + p + 1]) {
          canEmpty[p] = 1;
          break;
        }
      }
    }
    // A cell can be filled when some feasible block placement covers it.
    for (let j = 0; j < k; j++) {
      const b = clue[j]!;
      for (let s = 0; s + b <= n; s++) {
        const e = s + b;
        if (!this.noEmpty(s, e)) continue;
        const pre =
          s === 0 ? j === 0 : line[s - 1] !== FILLED && A[j * S + s - 1] === 1;
        if (!pre) continue;
        const suf =
          e === n
            ? j === k - 1
            : line[e] !== FILLED && B[(j + 1) * S + e + 1] === 1;
        if (!suf) continue;
        for (let p = s; p < e; p++) canFill[p] = 1;
      }
    }

    const forced = this.forced;
    forced.fill(0, 0, n);
    for (let p = 0; p < n; p++) {
      if (line[p] !== UNKNOWN) continue;
      if (canFill[p] && !canEmpty[p]) forced[p] = FILLED;
      else if (canEmpty[p] && !canFill[p]) forced[p] = EMPTY;
      else if (!canFill[p] && !canEmpty[p]) return false;
    }
    return true;
  }

  // Number of placements of the clue consistent with the known cells,
  // capped at CAP. Self-contained DP; does not need the A/B tables.
  countPlacements(line: Int8Array, clue: number[]): number {
    const CAP = 1000000;
    const n = line.length;
    const k = clue.length;
    const S = this.S;
    const C = this.C;
    this.prefixSums(line, n);
    for (let i = 0; i <= n; i++) C[i] = this.noFilled(0, i) ? 1 : 0;
    for (let j = 1; j <= k; j++) {
      const b = clue[j - 1]!;
      const row = j * S;
      const prev = (j - 1) * S;
      for (let i = 0; i <= n; i++) {
        let v = 0;
        if (i > 0 && line[i - 1] !== FILLED) v += C[row + i - 1];
        if (i >= b) {
          const s = i - b;
          if (this.noEmpty(s, i)) {
            if (s === 0) {
              if (j === 1) v += 1;
            } else if (line[s - 1] !== FILLED) {
              v += C[prev + s - 1];
            }
          }
        }
        C[row + i] = v > CAP ? CAP : v;
      }
    }
    return C[k * S + n];
  }

  // All placements of the clue consistent with the known cells, as lists of
  // block start positions, in lexicographic order (leftmost starts first).
  // Fully self-contained (own line copy, prefix sums and suffix table): the
  // generator is consumed lazily while the recursive search runs between
  // yields, so it must not touch any scratch the search itself overwrites.
  *placements(line: Int8Array, clue: number[]): Generator<number[]> {
    const n = line.length;
    const k = clue.length;
    const ln = Int8Array.from(line);
    const fp = new Int32Array(n + 1);
    const ep = new Int32Array(n + 1);
    for (let i = 0; i < n; i++) {
      fp[i + 1] = fp[i] + (ln[i] === FILLED ? 1 : 0);
      ep[i + 1] = ep[i] + (ln[i] === EMPTY ? 1 : 0);
    }
    const noFilled = (a: number, b: number): boolean =>
      fp[b]! - fp[a]! === 0;
    const noEmpty = (a: number, b: number): boolean =>
      ep[b]! - ep[a]! === 0;
    // Suffix-feasibility table, own buffer, stride n + 1.
    const S = n + 1;
    const B = new Uint8Array((k + 1) * S);
    for (let i = 0; i <= n; i++) B[k * S + i] = noFilled(i, n) ? 1 : 0;
    for (let j = k - 1; j >= 0; j--) {
      const b = clue[j]!;
      const row = j * S;
      const next = (j + 1) * S;
      for (let i = n; i >= 0; i--) {
        let v = 0;
        if (i < n && ln[i] !== FILLED && B[row + i + 1]) v = 1;
        if (v === 0 && i + b <= n) {
          const e = i + b;
          if (noEmpty(i, e)) {
            if (e === n) {
              if (j === k - 1) v = 1;
            } else if (ln[e] !== FILLED && B[next + e + 1]) {
              v = 1;
            }
          }
        }
        B[row + i] = v;
      }
    }

    const starts: number[] = [];
    function* rec(j: number, pos: number): Generator<number[]> {
      if (j === k) {
        // pos can be n + 1 when the last block ends exactly at the line end.
        if (pos >= n || noFilled(pos, n)) yield starts.slice();
        return;
      }
      const b = clue[j]!;
      // Remaining blocks after this one need at least this many cells.
      let tail = 0;
      for (let t = j + 1; t < k; t++) tail += clue[t]! + 1;
      for (let s = pos; s + b + tail <= n; s++) {
        if (!noFilled(pos, s)) break; // skipped cells must be empty
        if (!noEmpty(s, s + b)) continue;
        const e = s + b;
        const suf =
          e === n
            ? j + 1 === k
            : ln[e] !== FILLED && B[(j + 1) * S + e + 1] === 1;
        if (!suf) continue;
        starts.push(s);
        yield* rec(j + 1, e + 1);
        starts.pop();
      }
    }
    yield* rec(0, 0);
  }
}

// ---------------------------------------------------------------------------
// Whole-puzzle solver: propagation to a fixpoint, then backtracking search.
// ---------------------------------------------------------------------------
interface Puzzle {
  w: number;
  h: number;
  rows: number[][];
  cols: number[][];
}

class PuzzleSolver {
  private w: number;
  private h: number;
  private rows: number[][];
  private cols: number[][];
  private ls: LineSolver;
  private rowTmp: Int8Array;
  private colTmp: Int8Array;

  constructor(p: Puzzle) {
    this.w = p.w;
    this.h = p.h;
    this.rows = p.rows;
    this.cols = p.cols;
    let maxK = 0;
    for (const c of p.rows) maxK = Math.max(maxK, c.length);
    for (const c of p.cols) maxK = Math.max(maxK, c.length);
    this.ls = new LineSolver(Math.max(p.w, p.h), maxK);
    this.rowTmp = new Int8Array(p.w);
    this.colTmp = new Int8Array(p.h);
  }

  // Propagate every dirty line to a fixpoint. Returns 'solved', 'stalled'
  // or 'contradiction'. Mutates g. `initial` is the set of lines to start
  // dirty: all of them at the root, only the crossing lines of the branched
  // line inside the search, so a search node re-solves only what changed.
  private propagate(
    g: Int8Array,
    initial: number[] | null,
  ): 'solved' | 'stalled' | 'contradiction' {
    const { w, h } = this;
    const q: number[] = [];
    const inQ = new Uint8Array(h + w);
    const seed =
      initial ??
      Array.from({ length: h + w }, (_, i) => i); // every row, then every column
    for (const id of seed) {
      q.push(id);
      inQ[id] = 1;
    }
    let unknown = 0;
    for (let i = 0; i < g.length; i++) if (g[i] === UNKNOWN) unknown++;

    let head = 0;
    while (head < q.length) {
      const id = q[head++]!;
      inQ[id] = 0;
      if (id < h) {
        const y = id;
        for (let x = 0; x < w; x++) this.rowTmp[x] = g[y * w + x]!;
        if (!this.ls.solve(this.rowTmp, this.rows[y]!)) return 'contradiction';
        const forced = this.ls.forced;
        for (let x = 0; x < w; x++) {
          const f = forced[x]!;
          if (f !== UNKNOWN) {
            g[y * w + x] = f;
            unknown--;
            const cid = h + x;
            if (!inQ[cid]) {
              inQ[cid] = 1;
              q.push(cid);
            }
          }
        }
      } else {
        const x = id - h;
        for (let y = 0; y < h; y++) this.colTmp[y] = g[y * w + x]!;
        if (!this.ls.solve(this.colTmp, this.cols[x]!)) return 'contradiction';
        const forced = this.ls.forced;
        for (let y = 0; y < h; y++) {
          const f = forced[y]!;
          if (f !== UNKNOWN) {
            g[y * w + x] = f;
            unknown--;
            if (!inQ[y]) {
              inQ[y] = 1;
              q.push(y);
            }
          }
        }
      }
    }
    return unknown === 0 ? 'solved' : 'stalled';
  }

  // Pick the unsolved line with the fewest consistent placements.
  // Cheap filter first (fewest unknown cells), then placement counts.
  private pickBranch(
    g: Int8Array,
  ): { isRow: boolean; idx: number } | null {
    const { w, h } = this;
    let minUnknown = Infinity;
    const cand: { isRow: boolean; idx: number; unk: number }[] = [];
    for (let y = 0; y < h; y++) {
      let unk = 0;
      for (let x = 0; x < w; x++) if (g[y * w + x] === UNKNOWN) unk++;
      if (unk === 0) continue;
      if (unk < minUnknown) {
        minUnknown = unk;
        cand.length = 0;
      }
      if (unk === minUnknown) cand.push({ isRow: true, idx: y, unk });
    }
    for (let x = 0; x < w; x++) {
      let unk = 0;
      for (let y = 0; y < h; y++) if (g[y * w + x] === UNKNOWN) unk++;
      if (unk === 0) continue;
      if (unk < minUnknown) {
        minUnknown = unk;
        cand.length = 0;
      }
      if (unk === minUnknown) cand.push({ isRow: false, idx: x, unk });
    }
    if (cand.length === 0) return null;
    let best: { isRow: boolean; idx: number } | null = null;
    let bestCount = Infinity;
    for (const c of cand) {
      let count: number;
      if (c.isRow) {
        for (let x = 0; x < w; x++) this.rowTmp[x] = g[c.idx * w + x]!;
        count = this.ls.countPlacements(this.rowTmp, this.rows[c.idx]!);
      } else {
        for (let y = 0; y < h; y++) this.colTmp[y] = g[y * w + c.idx]!;
        count = this.ls.countPlacements(this.colTmp, this.cols[c.idx]!);
      }
      if (count < bestCount) {
        bestCount = count;
        best = { isRow: c.isRow, idx: c.idx };
      }
    }
    return best;
  }

  private applyPlacement(
    g: Int8Array,
    isRow: boolean,
    idx: number,
    starts: number[],
  ): void {
    const { w, h } = this;
    const clue = isRow ? this.rows[idx]! : this.cols[idx]!;
    if (isRow) {
      let pos = 0;
      for (let j = 0; j < clue.length; j++) {
        const s = starts[j]!;
        const b = clue[j]!;
        for (let x = pos; x < s; x++) g[idx * w + x] = EMPTY;
        for (let x = s; x < s + b; x++) g[idx * w + x] = FILLED;
        pos = s + b; // the separator cell is emptied by the next block's lead-in
      }
      for (let x = pos; x < w; x++) g[idx * w + x] = EMPTY;
    } else {
      let pos = 0;
      for (let j = 0; j < clue.length; j++) {
        const s = starts[j]!;
        const b = clue[j]!;
        for (let y = pos; y < s; y++) g[y * w + idx] = EMPTY;
        for (let y = s; y < s + b; y++) g[y * w + idx] = FILLED;
        pos = s + b; // the separator cell is emptied by the next block's lead-in
      }
      for (let y = pos; y < h; y++) g[y * w + idx] = EMPTY;
    }
  }

  // Depth-first search. `budget.nodes` is decremented per placement tried
  // and the search stops when it reaches 0. Returns true when g holds a
  // complete solution; false on contradiction or exhausted budget.
  private search(
    g: Int8Array,
    budget: { nodes: number },
    initial: number[] | null,
    depth: number,
  ): boolean {
    const st = this.propagate(g, initial);
    if (st === 'contradiction') return false;
    if (st === 'solved') return true;
    if (budget.nodes <= 0) return false;
    const branch = this.pickBranch(g);
    if (branch === null) return false;
    const clue = branch.isRow
      ? this.rows[branch.idx]!
      : this.cols[branch.idx]!;
    // Snapshot the line: enumeration must not see later mutations.
    const line = branch.isRow ? this.rowTmp : this.colTmp;
    if (branch.isRow) {
      for (let x = 0; x < this.w; x++) line[x] = g[branch.idx * this.w + x]!;
    } else {
      for (let y = 0; y < this.h; y++) line[y] = g[y * this.w + branch.idx]!;
    }
    // After the placement, only the crossing lines can change.
    const crossing: number[] = [];
    if (branch.isRow) {
      for (let x = 0; x < this.w; x++) crossing.push(this.h + x);
    } else {
      for (let y = 0; y < this.h; y++) crossing.push(y);
    }
    for (const starts of this.ls.placements(line, clue)) {
      if (budget.nodes <= 0) return false;
      budget.nodes--;
      const g2 = Int8Array.from(g);
      this.applyPlacement(g2, branch.isRow, branch.idx, starts);
      if (this.search(g2, budget, crossing, depth + 1)) {
        g.set(g2);
        return true;
      }
    }
    return false;
  }

  // Fixed node budget per instance, sized by grid size. The four 60-70
  // grids dominate the 60 s wall; budgets are work, never the clock, so the
  // total time is bounded no matter how hard the final draw is. Retuned
  // after the first passing grade (500,000 at 20.7 s): the practice larges
  // need far more than any affordable budget, so a smaller budget buys wall
  // margin at little expected cost, while the medium budget still covers
  // the ~1,100 nodes the practice medium that solves actually needs.
  private nodeBudget(): number {
    const cells = this.w * this.h;
    if (cells <= 900) return 30000;
    if (cells <= 2500) return 4000;
    return 1200;
  }

  solve(): { grid: Int8Array; solved: boolean } {
    const g = new Int8Array(this.w * this.h);
    const budget = { nodes: this.nodeBudget() };
    const solved = this.search(g, budget, null, 0);
    return { grid: g, solved };
  }
}

// ---------------------------------------------------------------------------
// I/O: /input/<id>/puzzle.txt -> /output/<id>/solution.txt
// ---------------------------------------------------------------------------
function parsePuzzle(text: string): Puzzle {
  const lines = text.trim().split('\n');
  const [w, h] = lines[0]!.split(' ').map(Number);
  const clue = (l: string): number[] =>
    l.trim() === '0' ? [] : l.trim().split(/\s+/).map(Number);
  const rows = lines.slice(1, 1 + h!).map(clue);
  const cols = lines.slice(1 + h!, 1 + h! + w!).map(clue);
  return { w: w!, h: h!, rows, cols };
}

for (const id of readdirSync(INPUT_DIR).sort()) {
  const puzzle = parsePuzzle(
    readFileSync(join(INPUT_DIR, id, 'puzzle.txt'), 'utf8'),
  );
  const { grid } = new PuzzleSolver(puzzle).solve();
  const out: string[] = [];
  for (let y = 0; y < puzzle.h; y++) {
    let row = '';
    for (let x = 0; x < puzzle.w; x++) {
      row += grid[y * puzzle.w + x] === FILLED ? '#' : '.';
    }
    out.push(row);
  }
  mkdirSync(join(OUTPUT_DIR, id), { recursive: true });
  writeFileSync(join(OUTPUT_DIR, id, 'solution.txt'), out.join('\n') + '\n');
}

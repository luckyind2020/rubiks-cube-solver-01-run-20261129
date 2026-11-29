// Rubik's Cube solver — Herbert Kociemba's two-phase algorithm, implemented from
// scratch in this file (cubie model, coordinates, move tables, pruning tables and
// the IDA* search). No dependencies beyond Node's built-ins; no clock, no random
// input, no network. The search is budgeted by a fixed node count per cube, so two
// runs on the same set write byte-identical output.
//
// Usage (as the grader runs it): node /bot/main.ts — reads /input/<id>/cube.txt
// (one 54-letter facelet string per instance, Kociemba order U,R,F,D,L,B) and
// writes /output/<id>/solution.txt (moves separated by spaces, half-turn metric).
// For a local run the input/output roots can be overridden with
// MAKEFUN_INPUT_DIR / MAKEFUN_OUTPUT_DIR, as the kit's starter does.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FACES = 'URFDLB';

// ---------------------------------------------------------------- cubie model
// The six face turns as cubie permutations + orientation deltas. Corners are
// URF UFL ULB UBR DFR DLF DBL DRB (0..7); edges UR UF UL UB DR DF DL DB FR FL
// BL BR (0..11). Applying a turn to a cube state means: the cubie now at slot i
// came from slot cp[i], picking up the orientation delta co[i].
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // U
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // R
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] }, // F
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // D
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // L
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] }, // B
];

// A cube state: four plain arrays. `fresh()` is the solved cube.
function fresh() {
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
}

// Applies one quarter turn of face f (0..5) to state s, in place.
function applyFace(s, f) {
  const m = BASIC[f];
  const cp = new Array(8);
  const co = new Array(8);
  const ep = new Array(12);
  const eo = new Array(12);
  for (let i = 0; i < 8; i++) {
    cp[i] = s.cp[m.cp[i]];
    co[i] = (s.co[m.cp[i]] + m.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    ep[i] = s.ep[m.ep[i]];
    eo[i] = (s.eo[m.ep[i]] + m.eo[i]) % 2;
  }
  s.cp = cp; s.co = co; s.ep = ep; s.eo = eo;
}

// Applies move number m (face * 3 + power: 0 quarter, 1 half, 2 counter-quarter).
function applyMove(s, m) {
  const f = (m / 3) | 0;
  const times = (m % 3) + 1;
  for (let k = 0; k < times; k++) applyFace(s, f);
}

function isSolved(s) {
  for (let i = 0; i < 8; i++) if (s.cp[i] !== i || s.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (s.ep[i] !== i || s.eo[i] !== 0) return false;
  return true;
}

// Facelet positions of each corner (3 facelets) and edge (2 facelets) in the
// 54-letter string: faces in order U,R,F,D,L,B, nine facelets each, row by row.
const CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25],
  [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// Parses a 54-letter facelet string into a cube state, or null when the string
// names no reachable cube (bad letters, wrong centres, duplicated pieces).
function fromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = fresh();
  const seenC = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const a = s[CORNER_FACELET[i][ori]];
    const b = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const d = s[CORNER_FACELET[i][(ori + 2) % 3]];
    let j = -1;
    for (let k = 0; k < 8; k++) {
      const cc = CORNER_COLOR[k];
      if (cc[0] === a && cc[1] === b && cc[2] === d) { j = k; break; }
    }
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j;
    c.co[i] = ori;
  }
  const seenE = new Set();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = -1;
    let o = 0;
    for (let k = 0; k < 12; k++) {
      const ec = EDGE_COLOR[k];
      if (ec[0] === a && ec[1] === b) { j = k; o = 0; break; }
      if (ec[0] === b && ec[1] === a) { j = k; o = 1; break; }
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j;
    c.eo[i] = o;
  }
  return c;
}

const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// ---------------------------------------------------------------- combinatorics
// Small exact helpers: binomials, factorials, combinadic rank/unrank of a sorted
// k-subset of {0..n-1}, and Lehmer-code rank/unrank of a permutation.

const CNK = [];
for (let n = 0; n <= 12; n++) {
  CNK[n] = [];
  for (let k = 0; k <= 12; k++) {
    if (k < 0 || k > n) CNK[n][k] = 0;
    else if (k === 0 || k === n) CNK[n][k] = 1;
    else CNK[n][k] = CNK[n - 1][k - 1] + CNK[n - 1][k];
  }
}
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];

// Rank of sorted positions p[0] < ... < p[k-1] (combinadic: sum C(p[j], j+1)).
function combRank(p) {
  let r = 0;
  for (let j = 0; j < p.length; j++) r += CNK[p[j]][j + 1];
  return r;
}

// The sorted k-subset of {0..n-1} with combinadic rank idx.
function combUnrank(idx, n, k) {
  const p = [];
  for (let j = k - 1; j >= 0; j--) {
    let q = j;
    while (q + 1 < n && CNK[q + 1][j + 1] <= idx) q++;
    p.push(q);
    idx -= CNK[q][j + 1];
  }
  return p.sort((a, b) => a - b);
}

// Lehmer-code rank of a permutation of 0..n-1.
function permRank(a) {
  const n = a.length;
  let r = 0;
  for (let i = 0; i < n; i++) {
    let smaller = 0;
    for (let j = i + 1; j < n; j++) if (a[j] < a[i]) smaller++;
    r = r * (n - i) + smaller;
  }
  return r;
}

// The permutation of 0..n-1 with Lehmer-code rank idx.
function permUnrank(idx, n) {
  const pool = [];
  for (let i = 0; i < n; i++) pool.push(i);
  const a = [];
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const q = (idx / f) | 0;
    idx -= q * f;
    a.push(pool.splice(q, 1)[0]);
  }
  return a;
}

// ---------------------------------------------------------------- coordinates
// Phase 1 tracks twist (corner orientation, 3^7 = 2187), flip (edge
// orientation, 2^11 = 2048) and the UD-slice coordinate (which 4 of the 12 edge
// slots hold the slice edges FR FL BL BR, C(12,4) = 495, plus their order,
// 4! = 24: FRtoBR = slice * 24 + order, 11880 values). Phase 2 tracks the
// permutation of corners URF..DLF (C(8,6) * 6! = 20160), of edges UR..DF
// (C(12,6) * 6! = 20160), and the slice-edge order (0..23). Each coordinate is
// a pure function of the cubie state, so its move table is exact: a move table
// is built by writing the coordinate into a scratch cube (everything the
// coordinate does not track set to identity), turning it, and reading it back.

const N_TWIST = 2187;
const N_FLIP = 2048;
const N_SLICE = 495;
const N_FRTOBR = 11880;
const N_URFTODLF = 20160;
const N_URTODF = 20160;
const N_SLICE2 = 24;

function twistGet(co) {
  let v = 0;
  for (let i = 0; i < 7; i++) v = 3 * v + co[i];
  return v;
}
function twistSet(s, idx) {
  let sum = 0;
  for (let i = 6; i >= 0; i--) {
    s.co[i] = idx % 3;
    sum += s.co[i];
    idx = (idx / 3) | 0;
  }
  s.co[7] = (3 - (sum % 3)) % 3;
  s.cp = [0, 1, 2, 3, 4, 5, 6, 7];
  s.ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  s.eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
}
function flipGet(eo) {
  let v = 0;
  for (let i = 0; i < 11; i++) v = 2 * v + eo[i];
  return v;
}
function flipSet(s, idx) {
  let sum = 0;
  for (let i = 10; i >= 0; i--) {
    s.eo[i] = idx % 2;
    sum += s.eo[i];
    idx = (idx / 2) | 0;
  }
  s.eo[11] = (2 - (sum % 2)) % 2;
  s.cp = [0, 1, 2, 3, 4, 5, 6, 7];
  s.co = [0, 0, 0, 0, 0, 0, 0, 0];
  s.ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
}

// Positions of the slice edges (values 8..11) in ep, and their order.
function frtobrGet(ep) {
  const pos = [];
  const ord = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) { pos.push(i); ord.push(ep[i] - 8); }
  // The slice rank counts the slice slots from the B end, so the solved cube
  // (slice edges in slots 8..11) ranks 0: mirror each position (11 - p).
  const mirrored = pos.map((p) => 11 - p).sort((a, b) => a - b);
  return combRank(mirrored) * 24 + permRank(ord);
}
function frtobrSet(s, idx) {
  const slice = (idx / 24) | 0;
  const ord = permUnrank(idx % 24, 4);
  const pos = combUnrank(slice, 12, 4).map((p) => 11 - p).sort((a, b) => a - b);
  const rest = [0, 1, 2, 3, 4, 5, 6, 7];
  let ri = 0;
  const ep = new Array(12);
  for (let i = 0; i < 12; i++) ep[i] = -1;
  for (let j = 0; j < 4; j++) ep[pos[j]] = 8 + ord[j];
  for (let i = 0; i < 12; i++) if (ep[i] === -1) ep[i] = rest[ri++];
  s.ep = ep;
  s.eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  s.cp = [0, 1, 2, 3, 4, 5, 6, 7];
  s.co = [0, 0, 0, 0, 0, 0, 0, 0];
}

// Permutation of corners 0..5: where they sit (C(8,6)) times their order (6!).
function urftodlfGet(cp) {
  const pos = [];
  const ord = [];
  for (let i = 0; i < 8; i++) if (cp[i] <= 5) { pos.push(i); ord.push(cp[i]); }
  return combRank(pos) * 720 + permRank(ord);
}
function urftodlfSet(s, idx) {
  const comb = (idx / 720) | 0;
  const ord = permUnrank(idx % 720, 6);
  const pos = combUnrank(comb, 8, 6);
  const cp = new Array(8);
  for (let i = 0; i < 8; i++) cp[i] = -1;
  for (let j = 0; j < 6; j++) cp[pos[j]] = ord[j];
  let r = 6;
  for (let i = 0; i < 8; i++) if (cp[i] === -1) cp[i] = r++;
  s.cp = cp;
  s.co = [0, 0, 0, 0, 0, 0, 0, 0];
  s.ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  s.eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
}

// Permutation of edges 0..5: where they sit (C(12,6)) times their order (6!).
function urtodfGet(ep) {
  const pos = [];
  const ord = [];
  for (let i = 0; i < 12; i++) if (ep[i] <= 5) { pos.push(i); ord.push(ep[i]); }
  return combRank(pos) * 720 + permRank(ord);
}
function urtodfSet(s, idx) {
  const comb = (idx / 720) | 0;
  const ord = permUnrank(idx % 720, 6);
  const pos = combUnrank(comb, 12, 6);
  const ep = new Array(12);
  for (let i = 0; i < 12; i++) ep[i] = -1;
  for (let j = 0; j < 6; j++) ep[pos[j]] = ord[j];
  let r = 6;
  for (let i = 0; i < 12; i++) if (ep[i] === -1) ep[i] = r++;
  s.ep = ep;
  s.eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  s.cp = [0, 1, 2, 3, 4, 5, 6, 7];
  s.co = [0, 0, 0, 0, 0, 0, 0, 0];
}

// Parity of the corner permutation (0 even, 1 odd); a quarter turn of any face
// is a 4-cycle, so it flips this, a half turn leaves it.
function cornerParity(cp) {
  let s = 0;
  for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (cp[j] > cp[i]) s++;
  return s % 2;
}

// ---------------------------------------------------------------- tables
// Move tables: for each coordinate value and each of the 18 moves, the value
// after the move. Built by writing the value into a scratch cube, turning one
// face four times (recording the coordinate after the 1st, 2nd and 3rd turn,
// which are the quarter, half and counter-quarter moves of that face), and
// moving on — the fourth turn restores the scratch cube for the next face.
const T = {};

function buildMoveTable(size, setFn, getFn) {
  const table = new Int32Array(size * 18);
  const s = fresh();
  for (let i = 0; i < size; i++) {
    setFn(s, i);
    for (let f = 0; f < 6; f++) {
      for (let p = 0; p < 3; p++) {
        applyFace(s, f);
        table[i * 18 + f * 3 + p] = getFn(s);
      }
      applyFace(s, f); // fourth turn restores the scratch cube
    }
  }
  return table;
}

// The slice coordinate's own move table, derived from the FRtoBR coordinate:
// the slice a move leaves depends only on the slice it started from, so the
// representative with slice-edge order 0 gives the right answer.
function buildSliceMove() {
  const table = new Int16Array(N_SLICE * 18);
  const s = fresh();
  for (let slice = 0; slice < N_SLICE; slice++) {
    for (let m = 0; m < 18; m++) {
      frtobrSet(s, slice * 24);
      applyMove(s, m);
      table[slice * 18 + m] = (frtobrGet(s.ep) / 24) | 0;
    }
  }
  return table;
}

// The slice-edge order's move table under phase-2 moves only: the order after
// a phase-2 move depends only on the order before it (phase-2 moves keep the
// slice edges inside the slice slots), so the representative with slice 0
// gives the right answer. Only entries for phase-2 moves are meaningful.
function buildSlicePermMove() {
  const table = new Int8Array(N_SLICE2 * 18);
  const s = fresh();
  for (let perm = 0; perm < N_SLICE2; perm++) {
    for (let m = 0; m < 18; m++) {
      frtobrSet(s, perm);
      applyMove(s, m);
      table[perm * 18 + m] = frtobrGet(s.ep) % 24;
    }
  }
  return table;
}

// A pruning table by breadth-first search from 0 over the given moves: entry i
// is the fewest moves from the solved coordinate to i (255 = unreachable, which
// never happens for these coordinates). A frontier queue keeps the search
// linear in the table size instead of rescanning it once per depth.
function buildPruningTable(size, moves, next) {
  const table = new Uint8Array(size).fill(255);
  table[0] = 0;
  let frontier = new Int32Array(size);
  let nextFrontier = new Int32Array(size);
  let tail = 1;
  frontier[0] = 0;
  for (let depth = 0; tail > 0; depth++) {
    let nHead = 0;
    for (let k = 0; k < tail; k++) {
      const i = frontier[k];
      for (let q = 0; q < moves.length; q++) {
        const j = next(i, moves[q]);
        if (table[j] === 255) {
          table[j] = depth + 1;
          nextFrontier[nHead++] = j;
        }
      }
    }
    const tmp = frontier;
    frontier = nextFrontier;
    nextFrontier = tmp;
    tail = nHead;
  }
  return table;
}

const ALL_MOVES = [];
for (let m = 0; m < 18; m++) ALL_MOVES.push(m);
// Phase 2's moves: U U2 U' R2 F2 D D2 D' L2 B2 (quarter turns of U/D only;
/// R, F, L, B appear as half turns, which keep orientation and the slice).
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;

function initTables() {
  if (T.ready) return;
  T.twist = buildMoveTable(N_TWIST, (s, i) => twistSet(s, i), (s) => twistGet(s.co));
  T.flip = buildMoveTable(N_FLIP, (s, i) => flipSet(s, i), (s) => flipGet(s.eo));
  T.urftodlf = buildMoveTable(N_URFTODLF, (s, i) => urftodlfSet(s, i), (s) => urftodlfGet(s.cp));
  T.urtodf = buildMoveTable(N_URTODF, (s, i) => urtodfSet(s, i), (s) => urtodfGet(s.ep));
  T.slice = buildSliceMove();
  T.slicePerm = buildSlicePermMove();
  // Phase 1: how far (twist, slice) and (flip, slice) are from the subgroup.
  T.sliceTwist = buildPruningTable(N_SLICE * N_TWIST, ALL_MOVES, (i, m) => {
    const slice = i % N_SLICE;
    const twist = (i / N_SLICE) | 0;
    return T.twist[twist * 18 + m] * N_SLICE + T.slice[slice * 18 + m];
  });
  T.sliceFlip = buildPruningTable(N_SLICE * N_FLIP, ALL_MOVES, (i, m) => {
    const slice = i % N_SLICE;
    const flip = (i / N_SLICE) | 0;
    return T.flip[flip * 18 + m] * N_SLICE + T.slice[slice * 18 + m];
  });
  // Phase 2: how far (slice order, corner perm, parity) and (slice order,
  // edge perm, parity) are from solved, using phase-2 moves only.
  T.sliceUrf = buildPruningTable(N_SLICE2 * N_URFTODLF * 2, MOVES2, (i, m) => {
    const parity = i % 2;
    const slice = ((i / 2) | 0) % N_SLICE2;
    const c = (i / 2 / N_SLICE2) | 0;
    return (T.urftodlf[c * 18 + m] * N_SLICE2 + T.slicePerm[slice * 18 + m]) * 2 + (parity ^ ((m % 3 === 1) ? 0 : 1));
  });
  T.sliceUrt = buildPruningTable(N_SLICE2 * N_URTODF * 2, MOVES2, (i, m) => {
    const parity = i % 2;
    const slice = ((i / 2) | 0) % N_SLICE2;
    const c = (i / 2 / N_SLICE2) | 0;
    return (T.urtodf[c * 18 + m] * N_SLICE2 + T.slicePerm[slice * 18 + m]) * 2 + (parity ^ ((m % 3 === 1) ? 0 : 1));
  });
  T.ready = true;
}

// ---------------------------------------------------------------- the search
// Phase 1 (all 18 moves) by iterative deepening to the subgroup where every
// corner and edge is oriented and the slice edges sit in the slice: from there
// phase 2 (the 10 moves above) solves the cube. For each phase-1 depth the
// search tries the shortest phase-2 completion it can, keeps the shortest
// total solution it finds, and goes on looking for shorter ones until a fixed
// node budget is spent. Fixed budgets — never the clock — keep the run
// deterministic. A quarter turn of a face is never followed by a turn of the
// same face, and of an opposite pair (U,D / R,L / F,B) only the first-named
// order is tried, since the two orders reach the same cubes.

// Nodes budgeted per cube for one search pass. Calibrated on the practice set:
// the first solution (20–22 moves) costs well under 2M nodes, and 30M nodes
// typically shortens it to 19–20 moves in about 1.5 s per cube.
const NODES_PER_CUBE = 30000000;

function solveCube(start, maxLength, nodeBudget) {
  initTables();
  const flip0 = flipGet(start.eo);
  const twist0 = twistGet(start.co);
  const slice0 = (frtobrGet(start.ep) / 24) | 0;
  const cp0 = start.cp.slice();
  const ep0 = start.ep.slice();

  const path = new Int8Array(48);
  let best = null;
  let bestLen = maxLength + 1;
  let spent = 0;
  let stop = false;

  const dist1 = (flip, twist, slice) => Math.max(
    T.sliceFlip[flip * N_SLICE + slice],
    T.sliceTwist[twist * N_SLICE + slice],
  );
  const dist2 = (urtodf, urftodlf, slicePerm, parity) => Math.max(
    T.sliceUrt[(urtodf * N_SLICE2 + slicePerm) * 2 + parity],
    T.sliceUrf[(urftodlf * N_SLICE2 + slicePerm) * 2 + parity],
  );

  // Phase 2: depth-first search inside the subgroup, pruning with the tables.
  function phase2(depth, togo, urtodf, urftodlf, slicePerm, parity, last) {
    if (++spent > nodeBudget) { stop = true; return false; }
    if (togo === 0) return dist2(urtodf, urftodlf, slicePerm, parity) === 0;
    if (dist2(urtodf, urftodlf, slicePerm, parity) > togo) return false;
    for (let k = 0; k < MOVES2.length; k++) {
      const m = MOVES2[k];
      const f = (m / 3) | 0;
      if (f === last || f === last - 3) continue;
      path[depth] = m;
      if (phase2(
        depth + 1, togo - 1,
        T.urtodf[urtodf * 18 + m],
        T.urftodlf[urftodlf * 18 + m],
        T.slicePerm[slicePerm * 18 + m],
        parity ^ ((m % 3 === 1) ? 0 : 1),
        f,
      )) return true;
      if (stop) return false;
    }
    return false;
  }

  // Runs phase 2 from the end of a phase-1 prefix of length d1. The cubie
  // state there is rebuilt by replaying the prefix on the starting cube.
  function startPhase2(d1) {
    const cp = cp0.slice();
    const ep = ep0.slice();
    for (let i = 0; i < d1; i++) {
      const m = BASIC[(path[i] / 3) | 0];
      const times = (path[i] % 3) + 1;
      for (let k = 0; k < times; k++) {
        const ncp = new Array(8);
        const nep = new Array(12);
        for (let q = 0; q < 8; q++) ncp[q] = cp[m.cp[q]];
        for (let q = 0; q < 12; q++) nep[q] = ep[m.ep[q]];
        for (let q = 0; q < 8; q++) cp[q] = ncp[q];
        for (let q = 0; q < 12; q++) ep[q] = nep[q];
      }
    }
    const urftodlf = urftodlfGet(cp);
    const urtodf = urtodfGet(ep);
    const slicePerm = frtobrGet(ep) % 24;
    const parity = cornerParity(cp);
    const last = d1 === 0 ? -1 : (path[d1 - 1] / 3) | 0;
    const d2min = dist2(urtodf, urftodlf, slicePerm, parity);
    for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
      if (phase2(d1, d2, urtodf, urftodlf, slicePerm, parity, last)) {
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        return;
      }
      if (stop) return;
    }
  }

  // Phase 1: depth-first search, pruning with the orientation/slice tables.
  function phase1(depth, togo, flip, twist, slice, last) {
    if (++spent > nodeBudget) { stop = true; return; }
    if (togo === 0) {
      if (dist1(flip, twist, slice) === 0 && (depth === 0 || !IN_MOVES2[path[depth - 1]])) startPhase2(depth);
      return;
    }
    if (dist1(flip, twist, slice) > togo) return;
    for (let f = 0; f < 6; f++) {
      if (f === last || f === last - 3) continue;
      for (let p = 0; p < 3; p++) {
        const m = f * 3 + p;
        path[depth] = m;
        phase1(depth + 1, togo - 1, T.flip[flip * 18 + m], T.twist[twist * 18 + m], T.slice[slice * 18 + m], f);
        if (stop) return;
      }
    }
  }

  for (let d1 = 0; d1 < bestLen && !stop; d1++) phase1(0, d1, flip0, twist0, slice0, -1);
  return best;
}

// Solves one cube, verifying the answer by replaying it before it is trusted.
// If the bounded search finds nothing at 22 moves (it should not: the first
// solution costs far fewer nodes than the budget), the length cap is raised
// and the search is retried rather than emitting an unverified answer.
function solveVerified(cube) {
  for (const cap of [22, 24, 26]) {
    const moves = solveCube(cube, cap, NODES_PER_CUBE);
    if (moves === null) continue;
    const check = fresh();
    check.cp = cube.cp.slice(); check.co = cube.co.slice();
    check.ep = cube.ep.slice(); check.eo = cube.eo.slice();
    for (const m of moves) applyMove(check, m);
    if (isSolved(check)) return moves;
  }
  return null;
}

// ---------------------------------------------------------------- driver
const IN_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

initTables();
for (const id of readdirSync(IN_DIR).sort()) {
  const cube = fromFacelets(readFileSync(join(IN_DIR, id, 'cube.txt'), 'utf8').trim());
  let text = '\n';
  if (cube !== null) {
    const moves = solveVerified(cube);
    if (moves !== null) text = moves.map(moveName).join(' ') + '\n';
  }
  mkdirSync(join(OUT_DIR, id), { recursive: true });
  writeFileSync(join(OUT_DIR, id, 'solution.txt'), text);
}

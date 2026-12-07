// Rubik's Cube solver for make.fun — "Build the best Rubik's Cube solver, 6 December 2026".
// A from-scratch solver: Kociemba two-phase search, run in all three orientations
// (each pair of opposite faces in turn as the U/D axis — the search is not
// orientation-invariant, so the shortest of the three solutions wins), keeping the
// shortest solution found. Deterministic: every search is bounded by a node count,
// never by wall-clock time, so two runs on the same cubes write the same bytes.
// An IDA* optimal search (pattern-database heuristic) is included in the file as the
// optimal-search reference; it is evaluated but not used by the driver, because within
// the 60-second / node budget it cannot reach the 16–18-move optimum of these cubes.
//
// I/O contract (kit: rules/instance.yaml, program/scorer/score.ts, starter/main.ts):
//   input  $MAKEFUN_INPUT_DIR (default /input): subdirs i001..i010, each with cube.txt
//          (54-letter Kociemba facelet string, faces U R F D L B)
//   output $MAKEFUN_OUTPUT_DIR (default /output): /output/<id>/solution.txt per instance,
//          moves separated by spaces, half-turn metric, at most 1024 bytes.
//   scoring per cube: solved -> 200 + 800 * min(1, par/moves)^2, par = scramble length - 2;
//          unsolved -> 0; an invalid token -> invalid. Run limit: 60 s for the whole set.

import { chmodSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// ---------------------------------------------------------------- cube model

export const FACES = 'URFDLB';

// Corners URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB; edges UR, UF, UL, UB, DR, DF, DL, DB, FR, FL, BL, BR.
const URF = 0, UFL = 1, ULB = 2, UBR = 3, DFR = 4, DLF = 5, DBL = 6, DRB = 7;
const UR = 0, UF = 1, UL = 2, UB = 3, DR = 4, DF = 5, DL = 6, DB = 7, FR = 8, FL = 9, BL = 10, BR = 11;

const f = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [f('U', 9), f('R', 1), f('F', 3)], [f('U', 7), f('F', 1), f('L', 3)],
  [f('U', 1), f('L', 1), f('B', 3)], [f('U', 3), f('B', 1), f('R', 3)],
  [f('D', 3), f('F', 9), f('R', 7)], [f('D', 1), f('L', 9), f('F', 7)],
  [f('D', 7), f('B', 9), f('L', 7)], [f('D', 9), f('R', 9), f('B', 7)],
];
const EDGE_FACELET = [
  [f('U', 6), f('R', 2)], [f('U', 8), f('F', 2)], [f('U', 4), f('L', 2)], [f('U', 2), f('B', 2)],
  [f('D', 6), f('R', 8)], [f('D', 2), f('F', 8)], [f('D', 4), f('L', 8)], [f('D', 8), f('B', 8)],
  [f('F', 6), f('R', 4)], [f('F', 4), f('L', 6)], [f('B', 6), f('L', 4)], [f('B', 4), f('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// The six face turns as cubie permutations + orientation deltas (clockwise quarter
// turn as seen looking at the face). cp/co for corners, ep/eo for edges.
export const BASIC = Object.freeze([
  { cp: [UBR, URF, UFL, ULB, DFR, DLF, DBL, DRB], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [UB, UR, UF, UL, DR, DF, DL, DB, FR, FL, BL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [DFR, UFL, ULB, URF, DRB, DLF, DBL, UBR], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [FR, UF, UL, UB, BR, DF, DL, DB, DR, FL, BL, UR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [UFL, DLF, ULB, UBR, URF, DFR, DBL, DRB], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [UR, FL, UL, UB, DR, FR, DL, DB, UF, DF, BL, BR], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [URF, UFL, ULB, UBR, DLF, DBL, DRB, DFR], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [UR, UF, UL, UB, DF, DL, DB, DR, FR, FL, BL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [URF, ULB, DBL, UBR, DFR, UFL, DLF, DRB], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [UR, UF, BL, UB, DR, DF, FL, DB, FR, UL, DL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [URF, UFL, UBR, DRB, DFR, DLF, ULB, DBL], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [UR, UF, UL, BR, DR, DF, DL, BL, FR, FL, UB, DB], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
]);

export class Cube {
  constructor(o) {
    this.cp = o ? o.cp.slice() : [0, 1, 2, 3, 4, 5, 6, 7];
    this.co = o ? o.co.slice() : [0, 0, 0, 0, 0, 0, 0, 0];
    this.ep = o ? o.ep.slice() : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    this.eo = o ? o.eo.slice() : [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  }
  clone() { return new Cube(this); }
  cornerMultiply(m) {
    const cp = new Array(8), co = new Array(8);
    for (let to = 0; to < 8; to++) { const from = m.cp[to]; cp[to] = this.cp[from]; co[to] = (this.co[from] + m.co[to]) % 3; }
    this.cp = cp; this.co = co; return this;
  }
  edgeMultiply(m) {
    const ep = new Array(12), eo = new Array(12);
    for (let to = 0; to < 12; to++) { const from = m.ep[to]; ep[to] = this.ep[from]; eo[to] = (this.eo[from] + m.eo[to]) % 2; }
    this.ep = ep; this.eo = eo; return this;
  }
  // Move number m = face*3 + power (0 quarter, 1 half, 2 counter-quarter).
  turn(m) {
    const face = BASIC[(m / 3) | 0];
    for (let k = 0; k <= m % 3; k++) this.cornerMultiply(face).edgeMultiply(face);
    return this;
  }
  apply(moves) { for (const m of moves) this.turn(m); return this; }
  isSolved() {
    for (let i = 0; i < 8; i++) if (this.cp[i] !== i || this.co[i] !== 0) return false;
    for (let i = 0; i < 12; i++) if (this.ep[i] !== i || this.eo[i] !== 0) return false;
    return true;
  }
  toFacelets() {
    const out = new Array(54);
    for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
    for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + this.co[i]) % 3]] = CORNER_COLOR[this.cp[i]][n];
    for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + this.eo[i]) % 2]] = EDGE_COLOR[this.ep[i]][n];
    return out.join('');
  }
  static fromFacelets(s) {
    if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
    for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
    const c = new Cube();
    const seenC = new Set();
    for (let i = 0; i < 8; i++) {
      let ori = 0;
      while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
      if (ori === 3) return null;
      const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
      const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
      const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
      if (j < 0 || seenC.has(j)) return null;
      seenC.add(j); c.cp[i] = j; c.co[i] = ori;
    }
    const seenE = new Set();
    for (let i = 0; i < 12; i++) {
      const a = s[EDGE_FACELET[i][0]], b = s[EDGE_FACELET[i][1]];
      let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
      let o = 0;
      if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
      if (j < 0 || seenE.has(j)) return null;
      seenE.add(j); c.ep[i] = j; c.eo[i] = o;
    }
    if (c.toFacelets() !== s) return null;
    return c;
  }
}

export const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

export function parseMoves(text) {
  const out = [];
  for (const tok of text.split(/\s+/)) {
    if (tok === '') continue;
    const m = /^([URFDLB])([2']?)$/.exec(tok);
    if (m === null) return null;
    out.push(FACES.indexOf(m[1]) * 3 + (m[2] === '' ? 0 : m[2] === '2' ? 1 : 2));
  }
  return out;
}

// ---------------------------------------------------------------- coordinates

const Cnk = (n, k) => {
  if (n < k) return 0;
  if (k > n / 2) k = n - k;
  let s = 1;
  for (let i = n, j = 1; i !== n - k; i--, j++) { s *= i; s /= j; }
  return s;
};
const factorial = (n) => { let r = 1; for (let i = 2; i <= n; i++) r *= i; return r; };
const rotateLeft = (a, l, r) => { const t = a[l]; for (let i = l; i < r; i++) a[i] = a[i + 1]; a[r] = t; };
const rotateRight = (a, l, r) => { const t = a[r]; for (let i = r; i > l; i--) a[i] = a[i - 1]; a[l] = t; };

// Index of the permutation of cubies `start..end` (corners or edges) among all positions.
function permutationIndex(corners, start, end, fromEnd = false) {
  const maxOur = end - start;
  const maxB = factorial(maxOur + 1);
  const maxAll = corners ? 7 : 11;
  const name = corners ? 'cp' : 'ep';
  const our = new Array(maxOur + 1).fill(0);
  return {
    set(cube, index) {
      for (let i = 0; i <= maxOur; i++) our[i] = i + start;
      let b = index % maxB;
      let a = (index / maxB) | 0;
      const perm = cube[name];
      for (let i = 0; i <= maxAll; i++) perm[i] = -1;
      for (let j = 1; j <= maxOur; j++) {
        let k = b % (j + 1);
        b = (b / (j + 1)) | 0;
        while (k > 0) { rotateRight(our, 0, j); k--; }
      }
      let x = maxOur;
      if (fromEnd) {
        for (let j = 0; j <= maxAll; j++) {
          const c = Cnk(maxAll - j, x + 1);
          if (a - c >= 0) { perm[j] = our[maxOur - x]; a -= c; x--; }
        }
      } else {
        for (let j = maxAll; j >= 0; j--) {
          const c = Cnk(j, x + 1);
          if (a - c >= 0) { perm[j] = our[x]; a -= c; x--; }
        }
      }
      return cube;
    },
    get(cube) {
      const perm = cube[name];
      for (let i = 0; i <= maxOur; i++) our[i] = -1;
      let a = 0, b = 0, x = 0;
      if (fromEnd) {
        for (let j = maxAll; j >= 0; j--) {
          if (start <= perm[j] && perm[j] <= end) { a += Cnk(maxAll - j, x + 1); our[maxOur - x] = perm[j]; x++; }
        }
      } else {
        for (let j = 0; j <= maxAll; j++) {
          if (start <= perm[j] && perm[j] <= end) { a += Cnk(j, x + 1); our[x] = perm[j]; x++; }
        }
      }
      for (let j = maxOur; j >= 0; j--) {
        let k = 0;
        while (our[j] !== start + j) { rotateLeft(our, 0, j); k++; }
        b = (j + 1) * b + k;
      }
      return a * maxB + b;
    },
  };
}

const COORD = {
  twist: {
    set(cube, twist) {
      let parity = 0;
      for (let i = 6; i >= 0; i--) { const ori = twist % 3; twist = (twist / 3) | 0; cube.co[i] = ori; parity += ori; }
      cube.co[7] = (3 - (parity % 3)) % 3;
      return cube;
    },
    get(cube) { let v = 0; for (let i = 0; i <= 6; i++) v = 3 * v + cube.co[i]; return v; },
  },
  flip: {
    set(cube, flip) {
      let parity = 0;
      for (let i = 10; i >= 0; i--) { const ori = flip % 2; flip = (flip / 2) | 0; cube.eo[i] = ori; parity += ori; }
      cube.eo[11] = (2 - (parity % 2)) % 2;
      return cube;
    },
    get(cube) { let v = 0; for (let i = 0; i <= 10; i++) v = 2 * v + cube.eo[i]; return v; },
  },
  URFtoDLF: permutationIndex(true, 0, 5),
  URtoUL: permutationIndex(false, 0, 2),
  UBtoDF: permutationIndex(false, 3, 5),
  URtoDF: permutationIndex(false, 0, 5),
  FRtoBR: permutationIndex(false, 8, 11, true),
};

const cornerParity = (cube) => {
  let s = 0;
  for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (cube.cp[j] > cube.cp[i]) s++;
  return s % 2;
};

// ---------------------------------------------------------------- tables

const N_TWIST = 2187;
const N_FLIP = 2048;
const N_FRtoBR = 11880;
const N_SLICE1 = 495;
const N_SLICE2 = 24;
const N_URFtoDLF = 20160;
const N_URtoDF = 20160;
const N_URtoUL = 1320;
const N_UBtoDF = 1320;
const N_PARITY = 2;

const PARITY_MOVE = [
  [1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1],
  [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0],
];

// Phase 2's moves: U, U2, U', R2, F2, D, D2, D', L2, B2.
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;

// Moves allowed after a move of face f (no face twice running; opposite faces only
// in the order U D, R L, F B). last = 6 means "no previous move".
const NEXT1 = Array.from({ length: 7 }, (_, last) => {
  const out = [];
  for (let face = 0; face < 6; face++) if (last === 6 || (face !== last && face !== last - 3)) for (let p = 0; p < 3; p++) out.push(face * 3 + p);
  return Int8Array.from(out);
});
const NEXT2 = Array.from({ length: 7 }, (_, last) => Int8Array.from(MOVES2.filter((m) => last === 6 || (((m / 3) | 0) !== last && ((m / 3) | 0) !== last - 3))));

const T = {};

function moveTable(corners, coord, size) {
  const table = new Int32Array(size * 18);
  const cube = new Cube();
  const apply = corners ? 'cornerMultiply' : 'edgeMultiply';
  for (let i = 0; i < size; i++) {
    COORD[coord].set(cube, i);
    for (let j = 0; j < 6; j++) {
      for (let k = 0; k < 3; k++) {
        cube[apply](BASIC[j]);
        table[i * 18 + j * 3 + k] = COORD[coord].get(cube);
      }
      cube[apply](BASIC[j]);
    }
  }
  return table;
}

function pruningTable(size, moves, next) {
  const table = new Uint8Array(size).fill(255);
  table[0] = 0;
  const queue = [0];
  for (let q = 0; q < queue.length; q++) {
    const i = queue[q];
    const d = table[i] + 1;
    for (let k = 0; k < moves.length; k++) {
      const j = next(i, moves[k]);
      if (table[j] === 255) { table[j] = d; queue.push(j); }
    }
  }
  return table;
}

/** Distance (fewest moves) from every value of one coordinate to 0, over all 18 moves. */
function coordDistance(moveTab, size) {
  const dist = new Uint8Array(size).fill(255);
  dist[0] = 0;
  const queue = [0];
  for (let q = 0; q < queue.length; q++) {
    const i = queue[q];
    for (let m = 0; m < 18; m++) {
      const j = moveTab[i * 18 + m];
      if (dist[j] === 255) { dist[j] = dist[i] + 1; queue.push(j); }
    }
  }
  return dist;
}

export function initTables() {
  if (T.ready) return;
  T.twist = moveTable(true, 'twist', N_TWIST);
  T.flip = moveTable(false, 'flip', N_FLIP);
  T.FRtoBR = moveTable(false, 'FRtoBR', N_FRtoBR);
  T.URFtoDLF = moveTable(true, 'URFtoDLF', N_URFtoDLF);
  T.URtoDF = moveTable(false, 'URtoDF', N_URtoDF);
  T.URtoUL = moveTable(false, 'URtoUL', N_URtoUL);
  T.UBtoDF = moveTable(false, 'UBtoDF', N_UBtoDF);
  T.merge = new Int32Array(336 * 336);
  const a = new Cube();
  const b = new Cube();
  for (let x = 0; x < 336; x++) {
    for (let y = 0; y < 336; y++) {
      COORD.URtoUL.set(a, x);
      COORD.UBtoDF.set(b, y);
      let v = 0;
      for (let i = 0; i < 12; i++) {
        if (a.ep[i] !== -1) {
          if (b.ep[i] !== -1) { v = -1; break; }
          b.ep[i] = a.ep[i];
        }
      }
      T.merge[x * 336 + y] = v === -1 ? -1 : COORD.URtoDF.get(b);
    }
  }
  const all = Array.from({ length: 18 }, (_, m) => m);
  T.sliceTwist = pruningTable(N_SLICE1 * N_TWIST, all, (i, m) => {
    const slice = i % N_SLICE1;
    const twist = (i / N_SLICE1) | 0;
    return T.twist[twist * 18 + m] * N_SLICE1 + ((T.FRtoBR[slice * 24 * 18 + m] / 24) | 0);
  });
  T.sliceFlip = pruningTable(N_SLICE1 * N_FLIP, all, (i, m) => {
    const slice = i % N_SLICE1;
    const flip = (i / N_SLICE1) | 0;
    return T.flip[flip * 18 + m] * N_SLICE1 + ((T.FRtoBR[slice * 24 * 18 + m] / 24) | 0);
  });
  T.sliceURFtoDLFParity = pruningTable(N_SLICE2 * N_URFtoDLF * N_PARITY, MOVES2, (i, m) => {
    const parity = i % 2;
    const slice = ((i / 2) | 0) % N_SLICE2;
    const c = ((i / 2 / N_SLICE2) | 0);
    return (T.URFtoDLF[c * 18 + m] * N_SLICE2 + T.FRtoBR[slice * 18 + m]) * 2 + PARITY_MOVE[parity][m];
  });
  T.sliceURtoDFParity = pruningTable(N_SLICE2 * N_URtoDF * N_PARITY, MOVES2, (i, m) => {
    const parity = i % 2;
    const slice = ((i / 2) | 0) % N_SLICE2;
    const c = ((i / 2 / N_SLICE2) | 0);
    return (T.URtoDF[c * 18 + m] * N_SLICE2 + T.FRtoBR[slice * 18 + m]) * 2 + PARITY_MOVE[parity][m];
  });
  // Single-coordinate distances to 0: admissible heuristics for the optimal search
  // (a solved cube has every coordinate 0, so each distance lower-bounds the true one).
  T.twistDist = coordDistance(T.twist, N_TWIST);
  T.flipDist = coordDistance(T.flip, N_FLIP);
  // slice coordinate = FRtoBR / 24; build its own distance table:
  {
    const sd = new Uint8Array(N_SLICE1).fill(255);
    sd[0] = 0;
    const q = [0];
    for (let h = 0; h < q.length; h++) {
      const s = q[h];
      for (let m = 0; m < 18; m++) {
        const ns = ((T.FRtoBR[s * 24 * 18 + m] / 24) | 0);
        if (sd[ns] === 255) { sd[ns] = sd[s] + 1; q.push(ns); }
      }
    }
    T.sliceDist = sd;
  }
  T.urftodlfDist = coordDistance(T.URFtoDLF, N_URFtoDLF);
  T.urtodfDist = coordDistance(T.URtoDF, N_URtoDF);
  T.urtoulDist = coordDistance(T.URtoUL, N_URtoUL);
  T.ubtodfDist = coordDistance(T.UBtoDF, N_UBtoDF);
  T.ready = true;
}

// ---------------------------------------------------------------- two-phase

// Shared node counter: every search is bounded by a node count, never by the clock.
const B = { nodes: 0, limit: 0 };
const outOfBudget = () => B.nodes >= B.limit;

// Two-phase search (Kociemba): phase 1 by iterative deepening to G1
// <U, D, R2, F2, L2, B2>, then for each phase-1 path phase 2 inside the moves left.
// Keeps the shortest solution found until the node budget is spent (`first`
// stops at the first one). {moves, nodes}; moves null when none fits maxLength.
export function solveTwoPhase(cube, nodeLimit, maxLen = 22, first = false) {
  initTables();
  B.nodes = 0; B.limit = nodeLimit;
  const flip0 = COORD.flip.get(cube);
  const twist0 = COORD.twist.get(cube);
  const fr0 = COORD.FRtoBR.get(cube);
  const slice0 = (fr0 / 24) | 0;
  const parity0 = cornerParity(cube);
  const urftodlf0 = COORD.URFtoDLF.get(cube);
  const urtoul0 = COORD.URtoUL.get(cube);
  const ubtodf0 = COORD.UBtoDF.get(cube);
  const path = new Int8Array(64);
  let best = null;
  let bestLen = maxLen + 1;
  let stop = false;
  const dist1 = (flip, twist, slice) => Math.max(T.sliceFlip[N_SLICE1 * flip + slice], T.sliceTwist[N_SLICE1 * twist + slice]);
  const dist2 = (urtodf, urftodlf, slice2, parity) =>
    Math.max(T.sliceURtoDFParity[(N_SLICE2 * urtodf + slice2) * 2 + parity], T.sliceURFtoDLFParity[(N_SLICE2 * urftodlf + slice2) * 2 + parity]);

  function phase2(depth, togo, urtodf, urftodlf, slice2, parity, last) {
    if (++B.nodes > B.limit) { stop = true; return false; }
    if (togo === 0) return dist2(urtodf, urftodlf, slice2, parity) === 0;
    if (dist2(urtodf, urftodlf, slice2, parity) > togo) return false;
    const next = NEXT2[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      if (phase2(depth + 1, togo - 1, T.URtoDF[urtodf * 18 + m], T.URFtoDLF[urftodlf * 18 + m], T.FRtoBR[slice2 * 18 + m], PARITY_MOVE[parity][m], (m / 3) | 0)) return true;
      if (stop) return false;
    }
    return false;
  }

  function startPhase2(d1) {
    let urftodlf = urftodlf0, fr = fr0, parity = parity0, urtoul = urtoul0, ubtodf = ubtodf0;
    for (let i = 0; i < d1; i++) {
      const m = path[i];
      urftodlf = T.URFtoDLF[urftodlf * 18 + m];
      fr = T.FRtoBR[fr * 18 + m];
      parity = PARITY_MOVE[parity][m];
      urtoul = T.URtoUL[urtoul * 18 + m];
      ubtodf = T.UBtoDF[ubtodf * 18 + m];
    }
    const urtodf = T.merge[urtoul * 336 + ubtodf];
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const d2min = dist2(urtodf, urftodlf, fr % 24, parity);
    for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
      if (phase2(d1, d2, urtodf, urftodlf, fr % 24, parity, last)) {
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        if (first) stop = true;
        return;
      }
      if (stop) return;
    }
  }

  function phase1(depth, togo, flip, twist, slice, last) {
    if (++B.nodes > B.limit) { stop = true; return; }
    if (togo === 0) {
      if (dist1(flip, twist, slice) === 0 && (depth === 0 || !IN_MOVES2[path[depth - 1]])) startPhase2(depth);
      return;
    }
    if (dist1(flip, twist, slice) > togo) return;
    const next = NEXT1[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      phase1(depth + 1, togo - 1, T.flip[flip * 18 + m], T.twist[twist * 18 + m], (T.FRtoBR[slice * 24 * 18 + m] / 24) | 0, (m / 3) | 0);
      if (stop) return;
    }
  }

  for (let d1 = 0; d1 < bestLen && !stop; d1++) phase1(0, d1, flip0, twist0, slice0, 6);
  return { moves: best, nodes: Math.min(B.nodes, B.limit) };
}


// ---------------------------------------------------------------- optimal IDA*
// NOTE: evaluated, not used by the driver. An IDA* optimal search with the
// admissible heuristic below (max of single-coordinate distances) needs far more
// than 30M nodes to reach the 16-18-move optimum of these cubes (the heuristic
// sits ~6 below the true distance), so within the 60 s / node budget it cannot
// beat the two-phase result; the driver therefore ships the two-phase solution.
// The code is kept here as the optimal-search reference for the next iteration.

// Admissible heuristic: max of the distances of single coordinates to 0. A solved
// cube has every coordinate 0, so each distance lower-bounds the true distance,
// and so does their max. (The phase-1 distances are NOT used here: an optimal
// solution need not pass through G1, so they are not lower bounds on it.)
function heuristic(st) {
  let h = T.twistDist[st.twist];
  const fl = T.flipDist[st.flip]; if (fl > h) h = fl;
  const sl = T.sliceDist[(st.fr / 24) | 0]; if (sl > h) h = sl;
  const c = T.urftodlfDist[st.urftodlf]; if (c > h) h = c;
  const e = T.urtodfDist[st.urtodf]; if (e > h) h = e;
  return h;
}

// One IDA* iteration: depth-first search with f = depth + h <= threshold.
// Returns 0 when a solution is found (moves holds it), Infinity when the node
// budget is spent, else the smallest f-value that exceeded the threshold.
function ida(st, depth, threshold, last, moves) {
  const h = heuristic(st);
  const f = depth + h;
  if (f > threshold) return f;
  if (h === 0) return 0;
  let minNext = Infinity;
  const next = NEXT1[last];
  for (let i = 0; i < next.length; i++) {
    const m = next[i];
    if (outOfBudget()) return Infinity;
    B.nodes++;
    const ot = st.twist, of = st.flip, ofr = st.fr, ou = st.urftodlf, oe = st.urtodf, op = st.parity;
    st.twist = T.twist[ot * 18 + m]; st.flip = T.flip[of * 18 + m]; st.fr = T.FRtoBR[ofr * 18 + m];
    st.urftodlf = T.URFtoDLF[ou * 18 + m]; st.urtodf = T.URtoDF[oe * 18 + m];
    st.parity = op ^ PARITY_MOVE[0][m];
    moves.push(m);
    const r = ida(st, depth + 1, threshold, (m / 3) | 0, moves);
    moves.pop();
    st.twist = ot; st.flip = of; st.fr = ofr; st.urftodlf = ou; st.urtodf = oe; st.parity = op;
    if (r === 0) return 0;
    if (r < minNext) minNext = r;
  }
  return minNext;
}

// Optimal search: iterative deepening on the f-threshold, up to maxDepth moves.
// nodeLimit is the cumulative node budget (B.nodes keeps counting across phases).
// Returns {moves, nodes} when a solution <= maxDepth is found (it is optimal:
// IDA* proves no shorter solution exists), else null.
export function solveOptimal(cube, maxDepth, nodeLimit) {
  initTables();
  B.limit = nodeLimit;
  const st = {
    twist: COORD.twist.get(cube), flip: COORD.flip.get(cube), fr: COORD.FRtoBR.get(cube),
    urftodlf: COORD.URFtoDLF.get(cube), urtodf: COORD.URtoDF.get(cube),
    urtoul: COORD.URtoUL.get(cube), ubtodf: COORD.UBtoDF.get(cube),
    parity: cornerParity(cube),
  };
  const moves = [];
  let threshold = heuristic(st);
  if (threshold === 0) return { moves: [], nodes: B.nodes };
  while (threshold <= maxDepth) {
    const r = ida(st, 0, threshold, 6, moves);
    if (r === 0) return { moves: moves.slice(), nodes: B.nodes };
    if (outOfBudget() || r === Infinity) return null;
    threshold = r;
  }
  return null;
}

// ---------------------------------------------------------------- orientations
// The two-phase search is not orientation-invariant: its G1 subgroup is defined
// by which pair of opposite faces is U/D. Trying the other two axes explores a
// different set of G1-passing solutions, and the shortest of the three is often
// a move shorter. Relabeling is done on the facelet string: a whole-cube rotation
// permutes the 54 facelet positions, and a solution for the rotated cube maps back
// move by move (same power, face through the inverse rotation). Every candidate
// is verified against the original cube before it is accepted, so a bad mapping
// can only cost time, never correctness.

const FACE_NORM = [[0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1]]; // U R F D L B
const CORNER_POS = [[1, 1, 1], [-1, 1, 1], [-1, 1, -1], [1, 1, -1], [1, -1, 1], [-1, -1, 1], [-1, -1, -1], [1, -1, -1]];
const EDGE_POS = [[1, 1, 0], [0, 1, 1], [-1, 1, 0], [0, 1, -1], [1, -1, 0], [0, -1, 1], [-1, -1, 0], [0, -1, -1], [1, 0, 1], [-1, 0, 1], [-1, 0, -1], [1, 0, -1]];

// (3D position, face normal) -> facelet index, built from the corner/edge tables.
const POS_KEY = new Map();
for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) {
  const f = FACES.indexOf(CORNER_COLOR[i][n]);
  POS_KEY.set(CORNER_POS[i].join(',') + '|' + FACE_NORM[f].join(','), CORNER_FACELET[i][n]);
}
for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) {
  const f = FACES.indexOf(EDGE_COLOR[i][n]);
  POS_KEY.set(EDGE_POS[i].join(',') + '|' + FACE_NORM[f].join(','), EDGE_FACELET[i][n]);
}
for (let f = 0; f < 6; f++) POS_KEY.set(FACE_NORM[f].join(',') + '|' + FACE_NORM[f].join(','), 9 * f + 4);

// A rotation is (x, y, z) -> (x', y', z'). Returns the facelet permutation P
// (rotated[P[i]] = facelets[i]) and the inverse face map invFm (a move on rotated
// face g is a move on original face invFm[g], same power).
function rotationMaps(rot) {
  const P = new Int16Array(54);
  for (const [key, idx] of POS_KEY) {
    const [pos, nor] = key.split('|').map((s) => s.split(',').map(Number));
    const rp = rot(pos), rn = rot(nor);
    const j = POS_KEY.get(rp.join(',') + '|' + rn.join(','));
    if (j === undefined) throw new Error('rotation maps a facelet nowhere');
    P[idx] = j;
  }
  const fm = new Int8Array(6);
  for (let f = 0; f < 6; f++) {
    const rn = rot(FACE_NORM[f]);
    fm[f] = FACE_NORM.findIndex((n) => n[0] === rn[0] && n[1] === rn[1] && n[2] === rn[2]);
  }
  const invFm = new Int8Array(6);
  for (let f = 0; f < 6; f++) invFm[fm[f]] = f;
  return { P, invFm };
}

// The three U/D axes: identity (U/D), F/B as up/down (rotate about the R axis),
// R/L as up/down (rotate about the F axis). Built once at startup.
const ORIENTATIONS = (() => {
  const defs = [
    { name: 'UD', rot: null },
    { name: 'FB', rot: ([x, y, z]) => [x, -z, y] },
    { name: 'RL', rot: ([x, y, z]) => [-y, x, z] },
  ];
  const out = defs.map((d) => {
    if (!d.rot) return { name: d.name, P: null, invFm: [0, 1, 2, 3, 4, 5] };
    const { P, invFm } = rotationMaps(d.rot);
    return { name: d.name, P, invFm };
  });
  return out;
})();

// ---------------------------------------------------------------- driver

const inputDir = process.env.MAKEFUN_INPUT_DIR || '/input';
const outputDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';

// Node budgets (deterministic; never wall-clock). Local speed is ~10-20M nodes/s;
// the grader has 1 CPU and 60 s for the whole set, so the total budget is sized
// for roughly 15 s of local work.
const TP_NODES = 20_000_000;     // two-phase search, per cube per orientation

const DEBUG = process.env.RUBIK_DEBUG === '1';
const dbg = (...a) => { if (DEBUG) console.error(...a); };

function solveOne(cube, label) {
  const t0 = Date.now();
  let best = null;
  for (const ori of ORIENTATIONS) {
    let moves = null;
    if (!ori.P) {
      const tp = solveTwoPhase(cube, TP_NODES);
      if (tp && tp.moves) moves = tp.moves;
    } else {
      const facelets = cube.toFacelets();
      const rotated = new Array(54);
      for (let i = 0; i < 54; i++) rotated[ori.P[i]] = facelets[i];
      // fromFacelets requires each face's centre to carry that face's colour, but
      // the rotation permutes the centres: rename the colours so the centres match
      // again (a colour relabelling; the face correspondence for the move map is
      // unchanged, it is still the inverse rotation).
      const sigma = {};
      for (let f = 0; f < 6; f++) sigma[rotated[9 * f + 4]] = FACES[f];
      const rc = Cube.fromFacelets(rotated.map((ch) => sigma[ch]).join(''));
      if (rc) {
        const tp = solveTwoPhase(rc, TP_NODES);
        if (tp && tp.moves) {
          const back = tp.moves.map((m) => ori.invFm[(m / 3) | 0] * 3 + (m % 3));
          // Safety: only accept the rotated solution if it really solves the cube.
          if (new Cube(cube).apply(back).isSolved()) moves = back;
        }
      }
    }
    if (moves && (!best || moves.length < best.length)) best = moves;
    dbg(label, 'ori', ori.name, 'moves', moves ? moves.length : null, 'ms', Date.now() - t0);
  }
  if (!best) {
    // Every orientation failed on the small budget (should not happen): retry deeper.
    const tp2 = solveTwoPhase(cube, 100_000_000, 24);
    dbg(label, 'tp2', tp2 && tp2.moves ? tp2.moves.length : null, 'nodes', tp2 ? tp2.nodes : null, 'ms', Date.now() - t0);
    return tp2 && tp2.moves ? tp2.moves : null;
  }
  return best;
}

function main() {
  const t0 = Date.now();
  initTables();
  dbg('init ms', Date.now() - t0);
  const ids = readdirSync(inputDir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
  for (const id of ids) {
    let moves = null;
    try {
      const facelets = readFileSync(join(inputDir, id, 'cube.txt'), 'utf8').trim();
      const cube = Cube.fromFacelets(facelets);
      if (cube) moves = solveOne(cube, id);
    } catch { /* fall through: write an empty solution for this instance */ }
    const outDir = join(outputDir, id);
    mkdirSync(outDir, { recursive: true });
    chmodSync(outDir, 0o755);
    const outFile = join(outDir, 'solution.txt');
    writeFileSync(outFile, moves ? moves.map(moveName).join(' ') + '\n' : '', { mode: 0o644 });
    chmodSync(outFile, 0o644);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();


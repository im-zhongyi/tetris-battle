import type { PieceType } from './constants.ts';

export type Pt = [number, number];

interface Base {
  size: number;
  cells: Pt[];
}

/** Spawn-orientation cells inside each piece's bounding box (x right, y down). */
const BASE: Record<PieceType, Base> = {
  I: { size: 4, cells: [[0, 1], [1, 1], [2, 1], [3, 1]] },
  O: { size: 2, cells: [[0, 0], [1, 0], [0, 1], [1, 1]] },
  T: { size: 3, cells: [[1, 0], [0, 1], [1, 1], [2, 1]] },
  S: { size: 3, cells: [[1, 0], [2, 0], [0, 1], [1, 1]] },
  Z: { size: 3, cells: [[0, 0], [1, 0], [1, 1], [2, 1]] },
  J: { size: 3, cells: [[0, 0], [0, 1], [1, 1], [2, 1]] },
  L: { size: 3, cells: [[2, 0], [0, 1], [1, 1], [2, 1]] },
};

function rotateCW(cells: Pt[], size: number): Pt[] {
  return cells.map(([x, y]) => [size - 1 - y, x] as Pt);
}

function buildShapes(): Record<PieceType, Pt[][]> {
  const out = {} as Record<PieceType, Pt[][]>;
  for (const t of Object.keys(BASE) as PieceType[]) {
    const { size, cells } = BASE[t];
    const states: Pt[][] = [cells];
    for (let i = 1; i < 4; i++) states.push(rotateCW(states[i - 1], size));
    out[t] = states;
  }
  return out;
}

/** SHAPES[type][rotation] -> 4 cells relative to the piece's box origin. */
export const SHAPES = buildShapes();

export const BOX_SIZE: Record<PieceType, number> = {
  I: 4, O: 2, T: 3, S: 3, Z: 3, J: 3, L: 3,
};

// SRS offset tables (guideline, y-up). Kick translation = offset[from] - offset[to].
const JLSTZ: Pt[][] = [
  [[0, 0], [0, 0], [0, 0], [0, 0], [0, 0]],
  [[0, 0], [1, 0], [1, -1], [0, 2], [1, 2]],
  [[0, 0], [0, 0], [0, 0], [0, 0], [0, 0]],
  [[0, 0], [-1, 0], [-1, -1], [0, 2], [-1, 2]],
];
const I_OFFSETS: Pt[][] = [
  [[0, 0], [-1, 0], [2, 0], [-1, 0], [2, 0]],
  [[-1, 0], [0, 0], [0, 0], [0, 1], [0, -2]],
  [[-1, 1], [1, 1], [-2, 1], [1, 0], [-2, 0]],
  [[0, 1], [0, 1], [0, 1], [0, -1], [0, 2]],
];

/** Ordered kick translations (dx, dy) in board space (y down) for a rotation. */
export function kicks(type: PieceType, from: number, to: number): Pt[] {
  if (type === 'O') return [[0, 0]];
  const table = type === 'I' ? I_OFFSETS : JLSTZ;
  return table[from].map(([fx, fy], i) => {
    const [tx, ty] = table[to][i];
    return [fx - tx, -(fy - ty)] as Pt;
  });
}

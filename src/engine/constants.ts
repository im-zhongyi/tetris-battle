export const COLS = 10;
export const VISIBLE = 20;
/** Hidden rows above the visible playfield. Row 0 is the very top of the buffer. */
export const BUFFER = 20;
export const ROWS = BUFFER + VISIBLE;

export type PieceType = 'I' | 'O' | 'T' | 'S' | 'Z' | 'J' | 'L';
export const PIECE_TYPES: readonly PieceType[] = ['I', 'O', 'T', 'S', 'Z', 'J', 'L'];

/** Board cell values: 0 = empty, 1..7 = PIECE_TYPES index + 1, 8 = garbage. */
export const CELL_GARBAGE = 8;

/** Range of the soft-drop speed setting, in rows per second. */
export const SOFT_DROP_MIN = 2;
export const SOFT_DROP_MAX = 40;
export const LOCK_DELAY_MS = 500;
export const MAX_LOCK_RESETS = 15;
/** Max garbage rows that rise after a single lock (Tetris Battle style). */
export const GARBAGE_CAP = 8;

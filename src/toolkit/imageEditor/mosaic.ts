import { rotatedFrameSize } from "./geometry";
import type { EditSpec, MosaicSpec, MosaicStroke } from "./types";

/**
 * 马赛克画笔的几何。
 *
 * 笔画存的是**原图座标**（还没旋转、翻转、裁切），马赛克也是在管线最前面就盖上去。
 * 这样之后怎么转、怎么裁，遮住的都是同一块内容 —— 存在画面座标的话，转一下图，
 * 马赛克就会跑到别的地方，原本要遮的东西反而露出来。
 */

/** 格子边长占原图最长边的百分比。 */
export const MOSAIC_BLOCK_MIN = 1;
export const MOSAIC_BLOCK_MAX = 8;

/** 笔刷直径占原图最长边的百分比。 */
export const BRUSH_MIN = 1;
export const BRUSH_MAX = 25;
export const DEFAULT_BRUSH = 6;

/** 小图的格子再小也不低于这个像素数，不然等于没遮。 */
const MIN_BLOCK_PX = 8;

interface Size {
  width: number;
  height: number;
}

interface Point {
  x: number;
  y: number;
}

export interface MosaicGrid {
  columns: number;
  rows: number;
}

/** 同一列里连续几格，画的时候一次画完。`end` 不含。 */
export interface MosaicRun {
  row: number;
  start: number;
  end: number;
}

export function brushRadius(natural: Size, percent: number): number {
  return (Math.max(natural.width, natural.height) * percent) / 200;
}

/**
 * 把原图切成整数格。格子因此不一定是完美的正方形，但不会在右边与下边留下半格 ——
 * 半格在缩小取平均时会混进透明，盖上去就遮不实。
 */
export function mosaicGrid(natural: Size, blockPercent: number): MosaicGrid {
  const longest = Math.max(natural.width, natural.height);
  const size = Math.max(MIN_BLOCK_PX, (longest * blockPercent) / 100);
  return {
    columns: Math.max(1, Math.round(natural.width / size)),
    rows: Math.max(1, Math.round(natural.height / size)),
  };
}

/** 画面座标（旋转/翻转之后）换回原图座标，是 render.ts 里 drawRotated 的反运算。 */
export function frameToNatural(
  point: Point,
  natural: Size,
  edit: Pick<EditSpec, "rotate" | "flipH" | "flipV">,
): Point {
  const frame = rotatedFrameSize(natural, edit);
  const dx = point.x - frame.width / 2;
  const dy = point.y - frame.height / 2;
  let x = dx;
  let y = dy;
  if (edit.rotate === 90) [x, y] = [dy, -dx];
  else if (edit.rotate === 180) [x, y] = [-dx, -dy];
  else if (edit.rotate === 270) [x, y] = [-dy, dx];
  return {
    x: natural.width / 2 + (edit.flipH ? -x : x),
    y: natural.height / 2 + (edit.flipV ? -y : y),
  };
}

interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

function pointToRect(x: number, y: number, rect: Rect): number {
  const dx = Math.max(rect.left - x, 0, x - rect.right);
  const dy = Math.max(rect.top - y, 0, y - rect.bottom);
  return Math.hypot(dx, dy);
}

function pointToSegment(x: number, y: number, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSquared = dx * dx + dy * dy;
  const t =
    lengthSquared === 0
      ? 0
      : Math.min(1, Math.max(0, ((x - a.x) * dx + (y - a.y) * dy) / lengthSquared));
  return Math.hypot(x - (a.x + t * dx), y - (a.y + t * dy));
}

/** 线段有没有穿过矩形（slab 法）。 */
function segmentHitsRect(a: Point, b: Point, rect: Rect): boolean {
  let enter = 0;
  let leave = 1;
  const axes = [
    [a.x, b.x - a.x, rect.left, rect.right],
    [a.y, b.y - a.y, rect.top, rect.bottom],
  ] as const;
  for (const [origin, delta, min, max] of axes) {
    if (delta === 0) {
      if (origin < min || origin > max) return false;
      continue;
    }
    const t1 = (min - origin) / delta;
    const t2 = (max - origin) / delta;
    enter = Math.max(enter, Math.min(t1, t2));
    leave = Math.min(leave, Math.max(t1, t2));
  }
  return enter <= leave;
}

function segmentTouchesRect(a: Point, b: Point, radius: number, rect: Rect): boolean {
  return (
    pointToRect(a.x, a.y, rect) <= radius ||
    pointToRect(b.x, b.y, rect) <= radius ||
    pointToSegment(rect.left, rect.top, a, b) <= radius ||
    pointToSegment(rect.right, rect.top, a, b) <= radius ||
    pointToSegment(rect.left, rect.bottom, a, b) <= radius ||
    pointToSegment(rect.right, rect.bottom, a, b) <= radius ||
    segmentHitsRect(a, b, rect)
  );
}

function markStroke(
  covered: Uint8Array,
  grid: MosaicGrid,
  cellWidth: number,
  cellHeight: number,
  stroke: MosaicStroke,
): void {
  const { points, radius } = stroke;
  const last = points.length / 2 - 1;
  const at = (index: number): Point => ({
    x: points[index * 2] ?? 0,
    y: points[index * 2 + 1] ?? 0,
  });
  // 只有一个点（点一下没有拖）时线段的两端相同，等于一个圆
  for (let index = 0; index < Math.max(1, last); index += 1) {
    if (last < 0) return;
    const a = at(index);
    const b = at(Math.min(index + 1, last));
    const firstColumn = Math.max(0, Math.floor((Math.min(a.x, b.x) - radius) / cellWidth));
    const lastColumn = Math.min(
      grid.columns - 1,
      Math.floor((Math.max(a.x, b.x) + radius) / cellWidth),
    );
    const firstRow = Math.max(0, Math.floor((Math.min(a.y, b.y) - radius) / cellHeight));
    const lastRow = Math.min(grid.rows - 1, Math.floor((Math.max(a.y, b.y) + radius) / cellHeight));
    for (let row = firstRow; row <= lastRow; row += 1) {
      for (let column = firstColumn; column <= lastColumn; column += 1) {
        const cell = row * grid.columns + column;
        if (covered[cell]) continue;
        const rect = {
          left: column * cellWidth,
          top: row * cellHeight,
          right: (column + 1) * cellWidth,
          bottom: (row + 1) * cellHeight,
        };
        if (segmentTouchesRect(a, b, radius, rect)) covered[cell] = 1;
      }
    }
  }
}

/**
 * 笔画盖到哪些格子。只要碰到一点点就整格遮住：宁可多遮半格，也不要让笔刷边缘下面
 * 露出原本的内容。
 */
export function mosaicRuns(natural: Size, mosaic: MosaicSpec): MosaicRun[] {
  const grid = mosaicGrid(natural, mosaic.block);
  const covered = new Uint8Array(grid.columns * grid.rows);
  const cellWidth = natural.width / grid.columns;
  const cellHeight = natural.height / grid.rows;
  for (const stroke of mosaic.strokes) markStroke(covered, grid, cellWidth, cellHeight, stroke);

  const runs: MosaicRun[] = [];
  for (let row = 0; row < grid.rows; row += 1) {
    let start = -1;
    for (let column = 0; column <= grid.columns; column += 1) {
      const on = column < grid.columns && covered[row * grid.columns + column] === 1;
      if (on && start < 0) start = column;
      if (!on && start >= 0) {
        runs.push({ row, start, end: column });
        start = -1;
      }
    }
  }
  return runs;
}

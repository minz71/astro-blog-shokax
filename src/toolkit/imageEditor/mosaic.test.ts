import { describe, expect, it } from "vitest";

import { brushRadius, frameToNatural, mosaicGrid, mosaicRuns } from "./mosaic";
import type { MosaicStroke, RotateAngle } from "./types";

const natural = { width: 1000, height: 500 };
const stroke = (points: number[], radius = 10): MosaicStroke => ({ id: 1, radius, points });

describe("mosaicGrid", () => {
  it("格子边长照最长边的百分比，而且一定切成整数格", () => {
    expect(mosaicGrid(natural, 2)).toEqual({ columns: 50, rows: 25 });
    expect(mosaicGrid({ width: 1000, height: 333 }, 3)).toEqual({ columns: 33, rows: 11 });
  });

  it("小图的格子不会小到遮不住", () => {
    expect(mosaicGrid({ width: 100, height: 100 }, 1)).toEqual({ columns: 13, rows: 13 });
  });

  it("比一格还小的图至少有一格", () => {
    expect(mosaicGrid({ width: 3, height: 2 }, 1)).toEqual({ columns: 1, rows: 1 });
  });
});

describe("mosaicRuns", () => {
  // 每格 20x20
  const runs = (...strokes: MosaicStroke[]) => mosaicRuns(natural, { block: 2, strokes });

  it("没有笔画就没有格子", () => {
    expect(runs()).toEqual([]);
  });

  it("点一下只盖住笔刷碰到的格子", () => {
    expect(runs(stroke([110, 110], 5))).toEqual([{ row: 5, start: 5, end: 6 }]);
  });

  it("笔刷边缘只碰到一点点的格子也整格遮住", () => {
    expect(runs(stroke([110, 110], 11))).toEqual([
      { row: 4, start: 5, end: 6 },
      { row: 5, start: 4, end: 7 },
      { row: 6, start: 5, end: 6 },
    ]);
  });

  it("快速拖曳时两个取样点之间不会断开", () => {
    expect(runs(stroke([110, 110, 910, 110], 5))).toEqual([{ row: 5, start: 5, end: 46 }]);
  });

  it("细笔斜线经过的每一列都有盖到", () => {
    const rows = new Set(runs(stroke([10, 10, 490, 490], 1)).map((run) => run.row));
    expect(rows.size).toBe(25);
  });

  it("画到图外不会出错，只留图内的部分", () => {
    expect(runs(stroke([-500, 250, -300, 250], 10))).toEqual([]);
    expect(runs(stroke([1010, 510], 15))).toEqual([{ row: 24, start: 49, end: 50 }]);
  });
});

describe("frameToNatural", () => {
  /** drawRotated 的正向变换：先翻转、再旋转，都绕着中心。 */
  function forward(
    point: { x: number; y: number },
    rotate: RotateAngle,
    flipH: boolean,
    flipV: boolean,
  ) {
    const x = (point.x - natural.width / 2) * (flipH ? -1 : 1);
    const y = (point.y - natural.height / 2) * (flipV ? -1 : 1);
    const angle = (rotate * Math.PI) / 180;
    const quarter = rotate === 90 || rotate === 270;
    return {
      x: x * Math.cos(angle) - y * Math.sin(angle) + (quarter ? 250 : 500),
      y: x * Math.sin(angle) + y * Math.cos(angle) + (quarter ? 500 : 250),
    };
  }

  const angles: RotateAngle[] = [0, 90, 180, 270];
  for (const rotate of angles) {
    for (const [flipH, flipV] of [
      [false, false],
      [true, false],
      [false, true],
      [true, true],
    ] as const) {
      it(`旋转 ${rotate}、翻转 ${flipH}/${flipV} 时换算得回原图位置`, () => {
        const original = { x: 120, y: 430 };
        const back = frameToNatural(forward(original, rotate, flipH, flipV), natural, {
          rotate,
          flipH,
          flipV,
        });
        expect(back.x).toBeCloseTo(original.x);
        expect(back.y).toBeCloseTo(original.y);
      });
    }
  }
});

describe("brushRadius", () => {
  it("直径是最长边的百分比", () => {
    expect(brushRadius(natural, 10)).toBe(50);
  });
});

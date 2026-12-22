import { describe, expect, it } from "vitest";

import { clampCenter, compareScale, imageOrigin } from "./compareView";

const photo = { width: 4000, height: 3000 };
const viewport = { width: 800, height: 600 };

describe("compareScale", () => {
  it("「适合」会缩到整张放得下", () => {
    expect(compareScale("fit", photo, viewport)).toBe(0.2);
    expect(compareScale("fit", { width: 1000, height: 6000 }, viewport)).toBeCloseTo(0.1);
  });

  it("小图不会被放大超过一个 CSS 像素", () => {
    expect(compareScale("fit", { width: 100, height: 50 }, viewport)).toBe(1);
    expect(compareScale("fit", { width: 100, height: 50 }, viewport, 2)).toBe(2);
  });

  it("固定倍率不受尺寸影响", () => {
    expect(compareScale(1, photo, viewport, 2)).toBe(1);
    expect(compareScale(2, photo, viewport)).toBe(2);
  });

  it("尺寸还没量到时不会除以零", () => {
    expect(compareScale("fit", { width: 0, height: 0 }, viewport)).toBe(1);
  });
});

describe("clampCenter", () => {
  it("拖过头会停在图片边缘", () => {
    expect(clampCenter({ x: -50, y: 9999 }, photo, viewport, 1)).toEqual({ x: 400, y: 2700 });
  });

  it("放得下的方向固定置中", () => {
    expect(clampCenter({ x: 0, y: 0 }, { width: 4000, height: 300 }, viewport, 1)).toEqual({
      x: 400,
      y: 150,
    });
  });
});

describe("imageOrigin", () => {
  it("回传整数座标", () => {
    expect(imageOrigin({ x: 410.3, y: 300.7 }, viewport, 1)).toEqual({ x: -10, y: -1 });
  });
});

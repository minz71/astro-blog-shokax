import { describe, expect, it } from "vitest";

import {
  PROBABILITY_DIGITS,
  exceedsHundredPercent,
  percentTotals,
  sumExact,
} from "./probabilitySum";

describe("sumExact", () => {
  it("adds decimal percents to exactly 100 where floats drift", () => {
    // 对照组：浮点直接相加会漂掉，这正是要修的现象。
    const naive = [94.3, 5.1, 0.6].reduce((sum, value) => sum + value, 0);
    expect(naive).toBe(99.999_999_999_999_99);
    expect(sumExact([94.3, 5.1, 0.6])).toBe(100);
    expect(sumExact([0.1, 0.2])).toBe(0.3);
  });

  it("handles many small rows the way an import produces them", () => {
    // 300 列 × 1/3%：toPrecision(12) 过的值，加起来要回到 100。
    const row = Number((100 / 300).toPrecision(12));
    const rows = Array.from({ length: 300 }, () => row);
    expect(sumExact(rows)).toBeCloseTo(100, 6);
    expect(exceedsHundredPercent(sumExact(rows))).toBe(false);
  });

  it("keeps tiny values that stringify in exponent notation", () => {
    expect(sumExact([1e-7, 2e-7])).toBe(3e-7);
  });

  it("works for 0–1 probabilities with the wider digit count", () => {
    // 元件先把百分比除以 100 再加：33.3/33.3/33.4 用浮点会停在 0.9999999999999999
    const probabilities = [33.3, 33.3, 33.4].map((percent) => percent / 100);
    expect(probabilities.reduce((sum, value) => sum + value, 0)).toBeLessThan(1);
    expect(sumExact(probabilities, PROBABILITY_DIGITS)).toBe(1);
  });

  it("skips NaN and Infinity instead of poisoning the total", () => {
    expect(sumExact([50, Number.NaN, Number.POSITIVE_INFINITY, 25])).toBe(75);
  });

  it("subtracts exactly as well", () => {
    expect(sumExact([100, -99.4])).toBe(0.6);
  });
});

describe("percentTotals", () => {
  it("reports exactly 100% and a zero residual for a full table", () => {
    expect(percentTotals([0.6, 5.1, 94.3])).toEqual({
      totalPercent: 100,
      residualPercent: 0,
      overflow: false,
    });
  });

  it("reports the residual as a clean decimal", () => {
    expect(percentTotals([0.6, 5.1])).toEqual({
      totalPercent: 5.7,
      residualPercent: 94.3,
      overflow: false,
    });
  });

  it("flags a real overflow and floors the residual at zero", () => {
    expect(percentTotals([80, 50])).toEqual({
      totalPercent: 130,
      residualPercent: 0,
      overflow: true,
    });
  });
});

describe("exceedsHundredPercent", () => {
  it("ignores float noise but catches real excess", () => {
    expect(exceedsHundredPercent(100)).toBe(false);
    expect(exceedsHundredPercent(100.000_000_000_000_01)).toBe(false);
    expect(exceedsHundredPercent(100.001)).toBe(true);
  });
});

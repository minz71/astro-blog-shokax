import { describe, expect, it } from "vitest";

import { distributionAroundMode } from "./binomial";
import { TAIL_THRESHOLD, splitDistributionTail } from "./distributionTail";

const successesOf = (rows: readonly { successes: number }[]) => rows.map((row) => row.successes);

describe("splitDistributionTail", () => {
  it("hides the long right tail of a rare prize", () => {
    // 抽 20 次、0.6%：从 3 次起单点机率就掉到 0.01% 以下
    const rows = distributionAroundMode(20, 0.006, 13);
    const { visible, hidden } = splitDistributionTail(rows);
    expect(visible.every((row) => row.probability >= TAIL_THRESHOLD)).toBe(true);
    expect(visible[0].successes).toBe(0);
    expect(hidden).toBe(rows.length - visible.length);
    expect(hidden).toBeGreaterThan(5);
  });

  it("hides the left tail when the prize is almost certain", () => {
    const rows = distributionAroundMode(10, 0.99, 13);
    const { visible } = splitDistributionTail(rows);
    expect(visible.at(-1)?.successes).toBe(10);
    expect(visible[0].successes).toBeGreaterThan(0);
  });

  it("keeps the row the user asked about, extending the range to it", () => {
    const rows = distributionAroundMode(20, 0.006, 13);
    const { visible, hidden } = splitDistributionTail(rows, TAIL_THRESHOLD, 8);
    expect(visible.at(-1)?.successes).toBe(8);
    // 区段维持连续，不会跳号
    expect(successesOf(visible)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    expect(hidden).toBe(rows.length - 9);
  });

  it("hides nothing when every row is above the threshold", () => {
    const rows = distributionAroundMode(1000, 0.5, 13);
    expect(splitDistributionTail(rows)).toEqual({ visible: rows, hidden: 0 });
  });

  it("keeps the highest row when everything is below the threshold", () => {
    const rows = [
      { successes: 0, probability: 1e-6 },
      { successes: 1, probability: 3e-6 },
      { successes: 2, probability: 2e-6 },
    ];
    expect(successesOf(splitDistributionTail(rows).visible)).toEqual([1]);
  });

  it("handles an empty table", () => {
    expect(splitDistributionTail([])).toEqual({ visible: [], hidden: 0 });
  });
});

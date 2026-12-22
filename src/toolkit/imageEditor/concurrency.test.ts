import { describe, expect, it } from "vitest";

import { MAX_CONCURRENCY, recommendedConcurrency } from "./concurrency";
import type { ConcurrencyInput } from "./concurrency";

const desktop: ConcurrencyInput = {
  format: "webp",
  maxPixels: 4000 * 3000,
  cores: 16,
  memoryGb: 8,
  touch: false,
};

describe("recommendedConcurrency", () => {
  it("一般桌机处理 12MP 照片时开到上限", () => {
    expect(recommendedConcurrency(desktop)).toBe(MAX_CONCURRENCY);
  });

  it("不超过核心数的一半", () => {
    expect(recommendedConcurrency({ ...desktop, cores: 4 })).toBe(2);
  });

  it("图越大开得越少", () => {
    expect(recommendedConcurrency({ ...desktop, maxPixels: 100_000_000 })).toBe(1);
  });

  it("手机处理照片时一次只编一张，小图才平行", () => {
    expect(recommendedConcurrency({ ...desktop, touch: true })).toBe(1);
    expect(recommendedConcurrency({ ...desktop, touch: true, maxPixels: 1_000_000 })).toBe(
      MAX_CONCURRENCY,
    );
  });

  it("浏览器没有回报硬体资讯时仍给出至少 1", () => {
    const value = recommendedConcurrency({ ...desktop, cores: undefined, memoryGb: undefined });
    expect(value).toBe(1);
    expect(recommendedConcurrency({ ...desktop, maxPixels: 0, cores: 1 })).toBe(1);
  });
});

/**
 * 机率加总：先放大成整数再加，避开二进位浮点的累积误差。
 *
 * 奖品表的机率是使用者照公告抄的十进位小数（0.6、5.1、94.3），直接用浮点相加会得到
 * 99.99999999999999 这种数字，格式化之后就成了「> 99.9999%」，或在比较 `> 100` 时
 * 误判成超标——明明使用者填的加起来就是 100%。
 *
 * 这里用固定倍率放大：`Math.round(x × 10^digits)` 把每一项钉回最近的整数，整数相加
 * 在安全整数范围内是精确的，最后再缩回来。不从字串数小数位：合并列的机率经过
 * `toPrecision(12)`，极小值会被 String() 写成 `1e-7`，从字串推位数反而容易出错。
 */

/** 百分比用的放大位数：0.000000001% 以下的差异对抽卡没有意义。 */
export const PERCENT_DIGITS = 9;

/** 0–1 的机率比百分比多两位，精度才对得上 {@link PERCENT_DIGITS}。 */
export const PROBABILITY_DIGITS = PERCENT_DIGITS + 2;

/** 百分比比较用的容差：小于这个差距就当作相等。 */
export const PERCENT_EPSILON = 1e-9;

/**
 * 以整数化的方式加总。
 *
 * NaN 与 Infinity 当 0 处理：一列坏掉的资料不该把整张表的总和变成 NaN。放大后超出
 * 安全整数范围时（理论上只有极端输入会发生）退回一般的浮点加总，至少不会算错数量级。
 */
export function sumExact(values: readonly number[], digits = PERCENT_DIGITS): number {
  const scale = 10 ** digits;
  let scaled = 0;
  let fallback = 0;
  for (const value of values) {
    if (!Number.isFinite(value)) continue;
    fallback += value;
    scaled += Math.round(value * scale);
  }
  if (!Number.isSafeInteger(scaled)) return fallback;
  return scaled / scale;
}

/** 百分比总和与「什么都没中」的剩余百分比。 */
export interface PercentTotals {
  /** 各列百分比的精确总和。 */
  totalPercent: number;
  /** 100 减总和，最低为 0。 */
  residualPercent: number;
  /** 总和是否超过 100%（已扣掉容差）。 */
  overflow: boolean;
}

/** 由奖品的百分比算出总和、剩余与是否超标；剩余也走同一套整数化减法。 */
export function percentTotals(percents: readonly number[]): PercentTotals {
  const totalPercent = sumExact(percents);
  const overflow = exceedsHundredPercent(totalPercent);
  return {
    totalPercent,
    residualPercent: overflow ? 0 : Math.max(0, sumExact([100, -totalPercent])),
    overflow,
  };
}

/** 总和是否「真的」超过 100%：容差内的误差不算。 */
export function exceedsHundredPercent(totalPercent: number): boolean {
  return totalPercent - 100 > PERCENT_EPSILON;
}

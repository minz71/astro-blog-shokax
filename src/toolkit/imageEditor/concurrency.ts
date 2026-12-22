import type { OutputFormat } from "./types";

/** 平行编码的上限。再多开，记忆体成长得比速度快，散热差的笔电也会开始降频。 */
export const MAX_CONCURRENCY = 4;

/**
 * 每个像素在处理期间大约占多少 bytes：解码后的点阵图、中间的 canvas、RGBA 像素，再加上
 * 编码器自己的工作区。这是保守的估计值，不是精确量测。
 */
const BYTES_PER_PIXEL: Record<OutputFormat, number> = {
  jpeg: 24,
  webp: 24,
  png: 40,
  avif: 48,
};

const MB = 1024 * 1024;

/** 触控装置（多半是手机）的分页记忆体上限很低，超过会直接被系统杀掉重新载入。 */
const TOUCH_BUDGET_MB = 512;

/** 浏览器没有回报记忆体大小时（Firefox、Safari）的假设值。 */
const FALLBACK_MEMORY_GB = 4;

export interface ConcurrencyInput {
  format: OutputFormat;
  /** 这一批里最大那张的像素数。用最大的算，最坏情况才不会爆。 */
  maxPixels: number;
  /** navigator.hardwareConcurrency。 */
  cores: number | undefined;
  /** navigator.deviceMemory，只有 Chromium 有，且最多回报 8。 */
  memoryGb: number | undefined;
  /** 主要指标是不是手指。 */
  touch: boolean;
}

/** 决定同时开几个编码 Worker：核心数的一半，再用记忆体预算往下压，至少 1 个。 */
export function recommendedConcurrency(input: ConcurrencyInput): number {
  const cores = input.cores && input.cores > 0 ? input.cores : 2;
  const byCores = Math.floor(cores / 2);

  const memoryGb = input.memoryGb && input.memoryGb > 0 ? input.memoryGb : FALLBACK_MEMORY_GB;
  const budgetMb = input.touch ? TOUCH_BUDGET_MB : Math.min(memoryGb, 8) * 256;
  const perJob = Math.max(1, input.maxPixels) * BYTES_PER_PIXEL[input.format];
  const byMemory = Math.floor((budgetMb * MB) / perJob);

  return Math.max(1, Math.min(MAX_CONCURRENCY, byCores, byMemory));
}

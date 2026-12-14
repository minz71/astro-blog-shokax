/**
 * 分布表的尾端截断。
 *
 * distributionAroundMode 固定给一段以众数为中心的列，n 小、p 极端时两端会拖着一串
 * 1.35×10⁻¹¹% 的列：长条几乎是空的，却把下面的区块推得很远。这里决定预设要显示
 * 哪一段、藏掉几列，由元件提供「展开」按钮。
 */

/** 低于这个单点机率（0–1）的尾端列预设收起来，也就是 0.01%。 */
export const TAIL_THRESHOLD = 1e-4;

export interface TailRow {
  successes: number;
  probability: number;
}

export interface TailSplit<Row> {
  /** 预设要显示的列，连续的一段。 */
  visible: Row[];
  /** 藏起来的列数（两端合计）。 */
  hidden: number;
}

/**
 * 算出预设显示的连续区段。
 *
 * - 两端都截：p 很高时极低机率的尾巴在左边（中 0 次、1 次），p 很低时在右边。
 * - 只截尾端、不挖中间：二项分布是单峰的，高于门槛的列本来就连在一起；就算输入
 *   不是单峰，取「第一个到最后一个」高于门槛的列，也不会让表格中间出现缺口。
 * - `keepSuccesses` 指到的那一列（「想中幾次」）一定留着，就算它落在尾端——使用者
 *   正在问的就是它，把它藏起来等于不回答问题。区段会延伸过去，维持连续。
 * - 所有列都低于门槛时（理论上不会发生）保留最高的那一列，表格不会整片空白。
 */
export function splitDistributionTail<Row extends TailRow>(
  rows: readonly Row[],
  threshold = TAIL_THRESHOLD,
  keepSuccesses?: number,
): TailSplit<Row> {
  if (rows.length === 0) return { visible: [], hidden: 0 };

  let first = -1;
  let last = -1;
  rows.forEach((row, index) => {
    if (row.probability >= threshold) {
      if (first === -1) first = index;
      last = index;
    }
  });

  if (first === -1) {
    let peak = 0;
    rows.forEach((row, index) => {
      if (row.probability > rows[peak].probability) peak = index;
    });
    first = peak;
    last = peak;
  }

  if (keepSuccesses !== undefined) {
    const keep = rows.findIndex((row) => row.successes === keepSuccesses);
    if (keep !== -1) {
      first = Math.min(first, keep);
      last = Math.max(last, keep);
    }
  }

  const visible = rows.slice(first, last + 1);
  return { visible, hidden: rows.length - visible.length };
}

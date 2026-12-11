import type { Bracket } from "./types";

export interface NestedBracket {
  bracket: Bracket;
  /** 巢狀深度：0 為最外層 */
  depth: number;
}

/**
 * 把模型回傳的扁平括號清單整理成巢狀順序。
 *
 * 模型只給每個子句的原文片段，沒有樹狀結構；這裡以「文字包含」推回層級：
 * 某段被另一段更長的片段包住，就是它的子句。父節點取「最小的那個包含者」，
 * 再依原始順序做深度優先展開，子句緊接在父句下面、帶縮排深度。
 * 文字完全相同的重複片段視為兄弟，不互相包含。
 */
export function nestBrackets(brackets: Bracket[]): NestedBracket[] {
  const texts = brackets.map((b) => b.text.trim());
  const parent = texts.map((t, i) => {
    let best = -1;
    texts.forEach((u, j) => {
      if (j === i || !t || u.length <= t.length || !u.includes(t)) return;
      if (best === -1 || u.length < texts[best].length) best = j;
    });
    return best;
  });

  const out: NestedBracket[] = [];
  const visit = (i: number, depth: number) => {
    out.push({ bracket: brackets[i], depth });
    parent.forEach((p, j) => {
      if (p === i) visit(j, depth + 1);
    });
  };
  parent.forEach((p, i) => {
    if (p === -1) visit(i, 0);
  });
  return out;
}

/** 句型的佔位波浪號統一成全形「〜」（半形 ~ 夾在日文裡偏小、不工整） */
export const fullwidthWave = (form: string): string => form.replace(/[~～]/g, "〜");

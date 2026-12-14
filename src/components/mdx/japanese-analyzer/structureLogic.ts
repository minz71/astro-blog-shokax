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

export interface BracketNode {
  bracket: Bracket;
  children: BracketNode[];
}

/**
 * 把 nestBrackets 的深度優先序列（帶深度）還原成樹，畫面才能用巢狀容器畫出
 * 連續的樹狀導引線（父節點的那條線要一路延伸過所有子孫）。
 */
export function bracketTree(list: NestedBracket[]): BracketNode[] {
  const roots: BracketNode[] = [];
  const stack: BracketNode[] = [];
  for (const { bracket, depth } of list) {
    const node: BracketNode = { bracket, children: [] };
    stack.length = Math.min(depth, stack.length);
    const parent = stack.at(-1);
    if (parent) parent.children.push(node);
    else roots.push(node);
    stack.push(node);
  }
  return roots;
}

/** 句型的佔位波浪號統一成全形「〜」（半形 ~ 夾在日文裡偏小、不工整） */
export const fullwidthWave = (form: string): string => form.replace(/[~～]/g, "〜");

/** 詞索引區間，end 不含 */
export interface TokenSpan {
  start: number;
  end: number;
}

const stripSpace = (s: string): string => s.replace(/\s+/gu, "");

/**
 * 在斷詞結果裡找出某段原文涵蓋的詞（句構區滑過時，讓上方的詞卡同步高亮）。
 *
 * 模型給的片段與斷詞各自照抄原文，但換行、空白常不一致，兩邊都先去掉空白再比對。
 * 片段不一定剛好落在詞的邊界上（例如只括到詞的一半），凡是有重疊的詞都算進去。
 * fromToken 讓搜尋從某個詞之後開始：修飾對象通常緊接在子句後面，同一個詞出現兩次時才找得對。
 */
export function findTokenSpan(words: string[], text: string, fromToken = 0): TokenSpan | null {
  const needle = stripSpace(text);
  if (!needle) return null;
  let joined = "";
  /** owner[i] = 第 i 個字元屬於哪個詞 */
  const owner: number[] = [];
  const startChar: number[] = [];
  words.forEach((w, i) => {
    startChar.push(joined.length);
    const s = stripSpace(w);
    joined += s;
    for (let k = 0; k < s.length; k++) owner.push(i);
  });
  const from = fromToken < words.length ? startChar[fromToken] : joined.length;
  const at = joined.indexOf(needle, from);
  if (at === -1) return null;
  return { start: owner[at], end: owner[at + needle.length - 1] + 1 };
}

/** 修飾關係的高亮：子句本身，加上它修飾的對象（優先找子句之後的那一個） */
export function bracketSpans(
  words: string[],
  bracket: Pick<Bracket, "text" | "modifies">,
): { span: TokenSpan | null; target: TokenSpan | null } {
  const span = findTokenSpan(words, bracket.text);
  const mod = bracket.modifies?.trim();
  if (!mod) return { span, target: null };
  const target = (span ? findTokenSpan(words, mod, span.end) : null) ?? findTokenSpan(words, mod);
  return { span, target };
}

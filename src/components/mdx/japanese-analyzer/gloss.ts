import type { Token } from "./types";

/** 釋義裡常見的「換個說法／補充」分隔：取第一段當核心義 */
const SEPARATORS = /[，,、；;／/｜|：:]/;
/** 括號裡多半是補充說明（「（口語）」「（提示話題）」），先整段拿掉 */
const PAREN = /[（(][^）)]*[）)]/g;

/**
 * 卡片上要印的極簡核心義。
 *
 * 新的解析結果有獨立的 gloss 欄位；舊快取與歷史紀錄只有完整的 meaning，
 * 就拿掉括號補充、取 meaning 第一個分隔符前的那段（「為我展示，給我看」→「為我展示」）。
 * 仍然太長的交給 CSS 單行截斷，完整內容在滑過提示與詳解裡。
 */
export function cardGloss(t: Pick<Token, "gloss" | "meaning">): string {
  const g = t.gloss.trim();
  if (g) return g;
  const m = t.meaning.trim();
  if (!m) return "";
  const head = m
    .replace(PAREN, "")
    .split(SEPARATORS)
    .find((part) => part.trim())
    ?.trim();
  return head || m;
}

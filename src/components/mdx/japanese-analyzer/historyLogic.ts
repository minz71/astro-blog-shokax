// 快取與歷史紀錄的純邏輯（不碰 IndexedDB／DOM，方便單元測試）。
//
// 快取 key 的原則：凡是會改變模型輸出的條件都要進 key，這樣換模型、換程度、改 prompt
// 時自然拿不到舊結果，也就不必在「儲存設定」時整個清空快取。

import type { PromptMode } from "./types";

/** 欄位分隔用 NUL：使用者輸入幾乎不可能含有它，避免「a|b」+「c」與「a」+「b|c」撞 key */
const SEP = "\u0000";

export interface ParseKeyParts {
  baseUrl: string;
  model: string;
  targetLang: string;
  /** 程度模式＋自訂前段（見 JapaneseAnalyzer 的 promptKey） */
  prompt: string;
  context: string;
  /** 送去解析的那一塊原文 */
  chunk: string;
}

export interface DetailKeyParts {
  baseUrl: string;
  model: string;
  targetLang: string;
  prompt: string;
  context: string;
  /** 該詞所屬句子的原文 */
  sentence: string;
  word: string;
}

export const parseCacheKey = (p: ParseKeyParts): string =>
  ["parse", p.baseUrl.trim(), p.model.trim(), p.targetLang, p.prompt, p.context, p.chunk].join(SEP);

export const detailCacheKey = (p: DetailKeyParts): string =>
  [
    "detail",
    p.baseUrl.trim(),
    p.model.trim(),
    p.targetLang,
    p.prompt,
    p.context,
    p.sentence,
    p.word,
  ].join(SEP);

/**
 * 歷史紀錄的身分：同一段原文＋同樣的上下文＋同樣的程度，視為同一筆，
 * 再解析一次只會更新時間與結果，不會在清單裡重複出現。
 * 換模型不另立一筆：使用者在意的是「我查過這段」，不是用哪個模型查的。
 */
export const historyIdentity = (input: string, context: string, mode: PromptMode): string =>
  ["history", mode, context.trim(), input.trim()].join(SEP);

/** 清單標題：第一個非空行，過長就截斷 */
export function historyTitle(input: string, max = 40): string {
  const line =
    input
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find(Boolean) ?? "";
  const chars = Array.from(line);
  return chars.length > max ? `${chars.slice(0, max).join("")}…` : line;
}

/**
 * 超過上限時要刪掉哪些：保留 lastUsed 最新的 limit 筆，其餘回傳其 id。
 * lastUsed 相同時以 id 排序，讓結果可預期。
 */
export function pickEvictions(items: { id: string; lastUsed: number }[], limit: number): string[] {
  if (items.length <= limit) return [];
  return items
    .toSorted((a, b) => b.lastUsed - a.lastUsed || a.id.localeCompare(b.id))
    .slice(Math.max(0, limit))
    .map((x) => x.id);
}

const sameDay = (a: Date, b: Date): boolean =>
  a.getFullYear() === b.getFullYear() &&
  a.getMonth() === b.getMonth() &&
  a.getDate() === b.getDate();

const pad2 = (v: number): string => String(v).padStart(2, "0");

/** 清單上的相對時間（以使用者本機時區判斷「昨天」） */
export function formatWhen(ts: number, now: number): string {
  const diff = Math.max(0, now - ts);
  const min = 60_000;
  const hour = 60 * min;
  if (diff < min) return "剛剛";
  if (diff < hour) return `${Math.floor(diff / min)} 分鐘前`;

  const d = new Date(ts);
  const n = new Date(now);
  if (sameDay(d, n)) return `${Math.floor(diff / hour)} 小時前`;

  const yesterday = new Date(n);
  yesterday.setDate(n.getDate() - 1);
  if (sameDay(d, yesterday)) return "昨天";

  const md = `${pad2(d.getMonth() + 1)}/${pad2(d.getDate())}`;
  return d.getFullYear() === n.getFullYear() ? md : `${d.getFullYear()}/${md}`;
}

/** SHA-256 十六進位：IndexedDB 的 key 不存原文，長度固定、也不必擔心超長 key */
export async function hashKey(raw: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(raw));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
}

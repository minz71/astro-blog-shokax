// 把輸入切成「每塊不超過 N 字」的區塊（chunk）送去解析——不是斷句、也不用換行判斷句子。
// 只在句末標點（。！？）等安全邊界切；真正的斷句交給 LLM（句子可跨行）。
//
// 為什麼按字數而不是按塊數：瓶頸是模型的「輸出」量。每個詞都要回讀音、詞性、釋義，
// 每句還有翻譯與句構，輸出 token 約是原文字數的 20–30 倍；一塊太長就會撞到輸出上限、
// JSON 被截斷，整塊失敗。固定每塊字數也讓塊的邊界穩定：長文改一句只有那一塊要重打，
// 其他塊照樣命中快取（舊做法「總長 ÷ 5」會讓所有邊界一起移動）。

const OPEN = "「『（(";
const CLOSE = "」』）)";
const ENDERS = "。．！？!?";

/** 每塊字數：預設值與允許範圍（設定裡可調） */
export const CHUNK_CHARS_DEFAULT = 400;
export const CHUNK_CHARS_MIN = 100;
export const CHUNK_CHARS_MAX = 4000;

/** 收窄成合法的每塊字數；非數字回預設，超出範圍夾到邊界 */
export function clampChunkChars(v: unknown): number {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : Number.NaN;
  if (!Number.isFinite(n)) return CHUNK_CHARS_DEFAULT;
  return Math.min(CHUNK_CHARS_MAX, Math.max(CHUNK_CHARS_MIN, Math.round(n)));
}

/** 以「句末標點（括號外）」為界，把文字切成不可再分的最小單位（保留換行、標點） */
function breakSentences(text: string): string[] {
  const units: string[] = [];
  let buf = "";
  let depth = 0;
  for (const ch of text) {
    buf += ch;
    if (OPEN.includes(ch)) depth++;
    else if (CLOSE.includes(ch)) depth = Math.max(0, depth - 1);
    else if (ENDERS.includes(ch) && depth === 0) {
      units.push(buf);
      buf = "";
    }
  }
  if (buf) units.push(buf);
  return units;
}

/** 在 pattern 之後切開（保留分隔字元在前一段尾端） */
const splitAfter = (s: string, pattern: RegExp): string[] =>
  s.split(pattern).reduce<string[]>((acc, part, i) => {
    if (i % 2 === 1) acc[acc.length - 1] += part;
    else if (part) acc.push(part);
    return acc;
  }, []);

/**
 * 單一句子就超過上限時（例如沒有標點的歌詞）再往下拆：先依換行，再依逗號，
 * 最後才硬切。硬切會斷在句中，但總比整塊因輸出超限而失敗好。
 */
function shrink(unit: string, max: number): string[] {
  if (unit.length <= max) return [unit];
  for (const pattern of [/(\n)/, /([、，,])/]) {
    const parts = splitAfter(unit, pattern);
    if (parts.length > 1) return pack(parts, max).flatMap((p) => shrink(p, max));
  }
  // 用 Array.from 依碼位切，避免把擴充區漢字（代理對）切成兩半
  const chars = Array.from(unit);
  const out: string[] = [];
  for (let i = 0; i < chars.length; i += max) out.push(chars.slice(i, i + max).join(""));
  return out;
}

/** 貪婪打包：在不超過 target 長度的前提下把相鄰單位併成一塊 */
function pack(units: string[], target: number): string[] {
  const out: string[] = [];
  let cur = "";
  for (const u of units) {
    if (cur && cur.length + u.length > target) {
      out.push(cur);
      cur = u;
    } else {
      cur += u;
    }
  }
  if (cur.trim()) out.push(cur);
  return out;
}

/**
 * 切塊：依序把句子併進同一塊，超過 maxChars 就開新的一塊；不限塊數。
 * 短文（不超過上限）只有 1 塊、只打 1 次 API。
 */
export function splitChunks(input: string, maxChars = CHUNK_CHARS_DEFAULT): string[] {
  const text = input.replace(/\r\n?/g, "\n");
  if (!text.trim()) return [];
  const max = clampChunkChars(maxChars);
  const units = breakSentences(text).flatMap((u) => shrink(u, max));
  return pack(units, max)
    .map((c) => c.trim())
    .filter(Boolean);
}

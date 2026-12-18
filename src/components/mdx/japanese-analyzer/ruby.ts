// 假名逐段對齊：把整詞讀音拆回各個漢字段，讓假名只標在漢字正上方。
// 例：仄かに／ほのかに → 仄(ほの)＋かに；行き来／いきき → 行(い)＋き＋来(き)。

export interface RubySegment {
  /** 表層字（漢字段或假名段） */
  text: string;
  /** 該段讀音；只有漢字段才有，假名段為 undefined */
  rt?: string;
}

/** 漢字（含々〆ヶ等常隨漢字讀的記號） */
const KANJI_CHAR = /[㐀-䶿一-龯\u{20000}-\u{2a6df}々〆ヶ]/u;

/** 片假名轉平假名（讀音一律是平假名，比對前先統一） */
const toHiragana = (s: string): string =>
  s.replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** 把表層字切成「漢字段／非漢字段」交錯的串 */
function splitRuns(word: string): { text: string; kanji: boolean }[] {
  const runs: { text: string; kanji: boolean }[] = [];
  for (const ch of word) {
    const kanji = KANJI_CHAR.test(ch);
    const last = runs.at(-1);
    if (last && last.kanji === kanji) last.text += ch;
    else runs.push({ text: ch, kanji });
  }
  return runs;
}

/**
 * 依送假名把讀音對回各漢字段。
 * 非漢字段當錨點逐字比對，漢字段取錨點之間的讀音；對不上（讀音與表層的假名
 * 不一致、模型給錯讀音）就退回整詞一段、讀音標在整詞上，不硬拆出錯的對應。
 */
export function alignRuby(word: string, reading: string): RubySegment[] {
  const runs = splitRuns(word);
  if (!reading || !runs.some((r) => r.kanji)) return [{ text: word }];
  // 整詞都是漢字：沒有錨點可切，讀音整段標上去
  if (runs.length === 1) return [{ text: word, rt: reading }];

  const pattern = runs
    .map((r) => (r.kanji ? "(.+?)" : `(${escapeRe(toHiragana(r.text))})`))
    .join("");
  const m = new RegExp(`^${pattern}$`, "u").exec(toHiragana(reading));
  if (!m) return [{ text: word, rt: reading }];

  return runs.map((r, i) => (r.kanji ? { text: r.text, rt: m[i + 1] } : { text: r.text }));
}

// 把不受信任的 JSON（localStorage、模型回應）收窄成本工具的型別。
// 一律從 unknown 逐欄檢查，不做型別斷言：模型常漏欄位、回 null 或把字串寫成數字，
// 斷言只會讓這些錯誤延後到渲染時才炸。

import type {
  Bracket,
  ChunkResult,
  GrammarPoint,
  Morpheme,
  SentenceAnalysis,
  SourceNote,
  SourceNoteKind,
  Token,
  WordDetail,
} from "./types";

export type Rec = Partial<Record<string, unknown>>;

/** 非物件一律當空物件，讓後續讀欄位不必再判斷 */
export function record(input: unknown): Rec {
  return typeof input === "object" && input !== null ? input : {};
}

export const str = (v: unknown, fallback = ""): string => (typeof v === "string" ? v : fallback);

export const bool = (v: unknown, fallback: boolean): boolean =>
  typeof v === "boolean" ? v : fallback;

/** 非陣列當空陣列，再逐項轉換 */
function list<T>(v: unknown, map: (item: Rec) => T): T[] {
  return Array.isArray(v) ? v.map((item: unknown) => map(record(item))) : [];
}

/** 字串陣列：丟掉非字串項 */
function strList(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x: unknown): x is string => typeof x === "string") : [];
}

const NOTE_KINDS: readonly SourceNoteKind[] = ["typo", "unnatural", "omission"];

function toToken(t: Rec): Token {
  const word = str(t.word);
  return {
    word,
    reading: str(t.reading),
    romaji: str(t.romaji),
    base: str(t.base, word),
    pos: str(t.pos),
    meaning: str(t.meaning),
    gloss: str(t.gloss),
  };
}

function toBracket(b: Rec): Bracket {
  const modifies = str(b.modifies);
  return { text: str(b.text), role: str(b.role), ...(modifies ? { modifies } : {}) };
}

function toGrammarPoint(g: Rec): GrammarPoint {
  const note = str(g.note);
  return { form: str(g.form), meaning: str(g.meaning), ...(note ? { note } : {}) };
}

function toNote(n: Rec): SourceNote {
  const suggestion = str(n.suggestion);
  return {
    span: str(n.span),
    // 認不出的 kind 歸為語氣最保守的「可能不自然」
    kind: NOTE_KINDS.find((k) => k === n.kind) ?? "unnatural",
    message: str(n.message),
    ...(suggestion ? { suggestion } : {}),
  };
}

export function toSentence(s: Rec): SentenceAnalysis {
  const st = record(s.structure);
  return {
    source: str(s.source),
    translation: str(s.translation),
    tokens: list(s.tokens, toToken),
    structure: {
      brackets: list(st.brackets, toBracket),
      grammarPoints: list(st.grammarPoints, toGrammarPoint),
      notes: list(st.notes, toNote),
    },
  };
}

export function toChunk(input: unknown): ChunkResult {
  return { sentences: list(record(input).sentences, toSentence) };
}

function toMorpheme(m: Rec): Morpheme {
  return { surface: str(m.surface), reading: str(m.reading), role: str(m.role) };
}

export function toWordDetail(input: unknown): WordDetail {
  const d = record(input);
  const word = str(d.word);
  return {
    word,
    reading: str(d.reading),
    romaji: str(d.romaji),
    base: str(d.base, word),
    pos: str(d.pos),
    meaning: str(d.meaning),
    explanation: str(d.explanation),
    derivation: strList(d.derivation),
    morphemes: list(d.morphemes, toMorpheme),
    examples: list(d.examples, (e) => ({ jp: str(e.jp), translation: str(e.translation) })),
  };
}

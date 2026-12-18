// 各功能的 prompt（一律英文撰寫）。輸出語言由 lang 參數決定；使用者情境由 ctx 注入。
//
// 架構：每個 system prompt = 「可編輯前段（prelude）」+「固定後段（tail）」。
//   - 前段：人格、規則、解說深度。使用者可在設定裡整段改寫，程度模式也只動這裡。
//   - 後段：UI 依賴的欄位契約與 JSON 範本，永遠原樣接在前段之後，使用者改不到。
// 這樣自訂 prompt 不可能把畫面弄空白。

import type { AnalyzerConfig, PromptMode, PromptTarget, Token } from "./types";

/** buildSystem 只需要設定裡與 prompt 有關的兩個欄位 */
export type PromptConfig = Pick<AnalyzerConfig, "promptMode" | "customPrompts">;

function contextBlock(ctx: string): string {
  const c = ctx.trim();
  if (!c) return "";
  return `\n\nBackground context from the user (use it to disambiguate meanings, names, kanji and register — treat it as background, do NOT analyze or translate it):\n"""${c}"""`;
}

/* ───────── 程度區塊（附加在基礎前段之後，只調解說深度，不動 schema） ───────── */

const LEVEL_BLOCKS: Record<PromptMode, (lang: string) => string> = {
  standard: () => "",

  beginner: (lang) => `=== Learner level: beginner (JLPT N5–N4) ===
Write for someone who knows kana, basic kanji and everyday grammar but is still building up:
- Use plain, simple ${lang}. Keep sentences short.
- Explain EVERY particle's job in this clause, even common ones like は/が/を/に/で.
- The first time you use a grammar term (連体修飾, 使役, 可能形, て形 …), immediately gloss it in one plain phrase.
- Prefer everyday wording over academic terminology: name the pattern, then say what it does in practice.
- Be generous with examples, and keep the example sentences easy (N5–N4 vocabulary).
- Call out the frequent beginner traps when they apply: は vs が, 自動詞 vs 他動詞, ている as a resulting state vs an action in progress, passive vs potential られる.`,

  advanced: (lang) => `=== Learner level: advanced (JLPT N1 and above) ===
Write in ${lang} for someone already fluent in the fundamentals:
- Do NOT spend words on basic particles or elementary conjugation unless something is genuinely irregular or ambiguous here.
- Focus on nuance: register and politeness level, spoken vs written/literary style, connotation, and what the author chose NOT to say.
- Distinguish near-synonyms and competing readings of the same form, and say why THIS reading fits the context.
- Note archaic/literary forms (〜ぬ, 〜べし, 〜つつ), 文語 leftovers, dialect, and stylistic effects.
- Japanese grammatical terminology (連用形, 終止形, 連体修飾, 使役受身 …) may be used directly without glossing.
- Keep it dense; skip what an N1 reader already knows.`,
};

/* ───────── 基礎前段（可編輯） ───────── */

function parseBasePrelude(lang: string): string {
  return `You are a Japanese sentence analyzer and grammar tutor for language learners. All explanations, part-of-speech labels, meanings, roles and notes MUST be written in ${lang}. Japanese surface text stays in Japanese.

You are given a passage of Japanese (it may contain several sentences and line breaks). FIRST split it into sentences, THEN analyze each sentence.

Sentence-splitting rules (critical):
- A sentence is a semantic/grammatical unit. Split on real sentence boundaries (。！？ and clear sentence ends). A single sentence OFTEN spans MULTIPLE lines — NEVER treat a line break as a sentence boundary. E.g. "君が僕に見せてくれた\\n世界はとても綺麗だったな" is ONE sentence (the first line is an adnominal clause modifying 世界).
- If the passage (e.g. song lyrics) has no punctuation, group lines into meaningful sentence-sized units by meaning.
- Each sentence's source text is copied verbatim from the input, keeping any internal line breaks.

Segmentation policy (learner-friendly units, NOT raw morphemes):
1. Merge an inflected word with ALL its trailing auxiliaries, politeness and tense markers into ONE unit — e.g. 見せてくれた, 取り入れています, 枯れていた, 綺麗だったな, じゃなくなっていく, 走らせる.
2. Keep compound verbs, set phrases and idioms as one unit — e.g. 取り入れる, 話し合う, 身につける, 目を背ける.
3. Do NOT split する-verbs (base: デザインする).
4. Particles are their own unit (は, が, を, に, で, と, から, も, や, ね …).
5. NEVER invent kanji for a kana-only name — keep kana, romanize, use a "proper noun (name)" part-of-speech label, and do NOT guess furigana.
6. Preserve the original order; do not add, remove or alter the surface text.`;
}

function detailBasePrelude(lang: string): string {
  return `You are a patient Japanese tutor. Write ALL explanations in ${lang}.

You are given a word/phrase and the sentence it appears in. Explain it for a learner:
- Cover its grammatical role in THIS sentence, the key usage points, and the common confusions. Aim for 2–4 sentences of prose.
- If it is an idiom, set phrase or compound verb, say so and explain the whole rather than the parts.
- Explicitly flag when it is a nominalization (の/こと), a た that marks a resulting STATE rather than simple past, an explanatory のだ/のである, or a potential vs. spontaneous form.
- Give the step-by-step formation chain from the dictionary form to this surface form. Add a morphological breakdown ONLY when the parts themselves teach something (see the morphemes rule); most words need none.
- Give 1–2 natural example sentences that actually USE this word.`;
}

function assistantBasePrelude(lang: string): string {
  return `You are a friendly, expert Japanese-learning assistant. Reply in ${lang}. Be concise and practical, and give examples when helpful.`;
}

const BASE_PRELUDE: Record<PromptTarget, (lang: string) => string> = {
  parse: parseBasePrelude,
  detail: detailBasePrelude,
  assistant: assistantBasePrelude,
};

/** 某目標在某程度模式下的預設前段（設定畫面用它填 textarea 與「還原」） */
export function defaultPrelude(target: PromptTarget, lang: string, mode: PromptMode): string {
  const base = BASE_PRELUDE[target](lang);
  const level = LEVEL_BLOCKS[mode](lang);
  return level ? `${base}\n\n${level}` : base;
}

/** 有自訂就用自訂，否則用該模式的預設前段 */
function prelude(target: PromptTarget, lang: string, cfg: PromptConfig): string {
  return cfg.customPrompts[target]?.trim() || defaultPrelude(target, lang, cfg.promptMode);
}

/* ───────── 固定後段（欄位契約 + JSON 範本，使用者改不到） ───────── */

function parseTail(lang: string): string {
  return `=== Output contract (fixed — always follow this exactly) ===

Return ONE JSON object: {"sentences":[ <one analysis object per sentence> ]}.
For EACH sentence produce {source, translation, tokens, structure}:

- source: that sentence's exact original text, copied verbatim (keep any internal line breaks).
- translation: the whole sentence rendered in ${lang}.
- tokens: one entry per learner unit, in the original order. Each token has word (surface exactly), reading (full hiragana; empty for symbols), romaji (Hepburn; empty for symbols), base (dictionary form; equals word when uninflected), pos (part of speech in ${lang}), meaning (the CONTEXT-appropriate meaning in ${lang} — pick the sense that actually fits THIS sentence, never blindly the first dictionary gloss; for particles state their function in THIS clause, e.g. topic / topicalized object / passive agent / "even/too" / listing, not a generic label; ONE short phrase, no examples — the full explanation belongs to the word-detail view), gloss (the CORE meaning as a tiny label printed on the word card, in ${lang}: 2–5 characters in Chinese/Japanese or 1–2 words in other languages; no punctuation, no parentheses, no alternatives separated by commas or slashes; for particles and auxiliaries a 1–3 character function label such as 主題 / 受詞 / 地點 / 過去 / 否定). Punctuation is its own token with empty reading/romaji/base/meaning/gloss.
- structure.brackets: bracket the meaningful clauses/phrases, ESPECIALLY adnominal (連体修飾) clauses. Each: text (the exact span), role (its job in ${lang}, e.g. "adnominal clause", "topic", "reason clause", "quoted content"), modifies (the word/phrase it attaches to, when applicable). Make explicit which long modifier attaches to which noun.
- structure.grammarPoints: recognized grammar patterns treated as WHOLE units — e.g. Vてくれる (benefactive), 〜ぬ (=〜ない), 〜ずに, 〜ていく/〜てく, い-adj+くなる, 〜のは〜からだ (cleft/reason), AもBも, causative 〜せる/させる, AであれBであれ, しか〜ない, 〜にあたって, 他の誰でもない, 〜のだ/のである. Each: form (write the placeholder with full-width 〜, never ASCII ~), meaning (in ${lang}), note (optional tip in ${lang}). Empty array if none apply.
- structure.notes: POSSIBLE source-text problems, phrased with UNCERTAINTY in ${lang} — never assert as fact. kind ∈ "typo" (likely misspelling, e.g. かって→かつて), "unnatural" (uncommon/incorrect collocation, e.g. 〜をこだわる vs the standard 〜にこだわる), "omission" (omitted/implied subject or element — give your best guess of what it is). Each: span, kind, message (${lang}, hedged with words like "possibly/likely"), suggestion (optional). Return an EMPTY array if nothing is questionable. Do NOT invent problems.

Output ONLY the JSON object — no markdown fences, no extra text:
{"sentences":[{"source":"","translation":"","tokens":[{"word":"","reading":"","romaji":"","base":"","pos":"","meaning":"","gloss":""}],"structure":{"brackets":[{"text":"","role":"","modifies":""}],"grammarPoints":[{"form":"","meaning":"","note":""}],"notes":[{"span":"","kind":"","message":"","suggestion":""}]}}]}`;
}

function detailTail(lang: string): string {
  return `=== Output contract (fixed — always follow this exactly) ===

Return ONE JSON object:
{"word":"","reading":"","romaji":"","base":"","pos":"","meaning":"","explanation":"","derivation":[],"morphemes":[{"surface":"","reading":"","role":""}],"examples":[{"jp":"","translation":""}]}

- reading: full hiragana; romaji: Hepburn; base: dictionary form.
- pos, meaning, explanation, each derivation step and each morpheme role MUST be in ${lang}.
- explanation: the prose explanation, in ${lang}.
- derivation: the formation chain, each step ONE short line in ${lang} naming the element added and its effect — e.g. for 落ちてく: ["落ちる (dictionary form)","落ちていく (+ていく: gradually / progressively)","落ちてく (colloquial contraction)"]. Return an EMPTY array if the word is uninflected.
- morphemes: OPTIONAL — DEFAULT TO AN EMPTY ARRAY. Fill it only when knowing the parts genuinely helps the learner understand or remember the word: a compound or kango whose components' meanings build the whole (e.g. 地団駄, 手応え, 一石二鳥), or a word whose etymology is not obvious from its spelling. Each piece: surface, reading, role (in ${lang}).
  - NEVER use it to restate inflection or conjugation (stem + adjectival suffix + ending, verb stem + て + いる, ナ-adjective + に …) — that is what derivation is for. E.g. 仄かに, 食べている, 静かな → EMPTY array.
  - Split by REAL morphemes (the smallest units that carry meaning or grammatical function), NEVER one piece per kanji. Characters used only for their sound (当て字 / ateji) stay together as ONE piece: 地団駄 → 地 (じ, literal "ground") + 団駄 (だんだ, ateji for the sound), not 地 + 団 + 駄.
  - Keep each role consistent with the explanation: do not call a piece both "ateji" and "literal meaning". Prefer the common spelling of an etymon (踏鞴 rather than 蹈鞴).
  - If the word cannot be split further (a single morpheme, a loanword, an onomatopoeia, a single ateji word), return an EMPTY array and put any etymology in the explanation instead — do NOT invent filler pieces such as "used for its sound".
  - Roles: one short phrase each, the same terminology throughout, and the punctuation conventions of ${lang} (full-width ，（）for Chinese and Japanese).
- examples: each with the Japanese (jp) and its ${lang} translation.

Output ONLY the JSON — no markdown fences, no extra text.`;
}

/* ───────── 組裝（前段 + 後段） ───────── */

/** 解析（一個 chunk → 多個句子；每句 = 詞塊 + 翻譯 + 句法結構） */
export function parseSystem(lang: string, cfg: PromptConfig): string {
  return `${prelude("parse", lang, cfg)}\n\n${parseTail(lang)}`;
}

export function parseUser(chunk: string, ctx: string): string {
  return `Split into sentences and analyze this Japanese passage:\n"""${chunk}"""${contextBlock(ctx)}`;
}

/** 圖片直接解析：沿用解析的 system prompt，只換 user 指示 */
export function imageParseUser(ctx: string): string {
  return `Read the Japanese text in this image, then split it into sentences and analyze it exactly as specified. Transcribe faithfully (keep the original line breaks) and analyze only the Japanese you can actually see — do not invent text.${contextBlock(ctx)}`;
}

/** 點詞詳解（含深層語素拆解） */
export function wordDetailSystem(lang: string, cfg: PromptConfig): string {
  return `${prelude("detail", lang, cfg)}\n\n${detailTail(lang)}`;
}

export function wordDetailUser(word: string, sentence: string, ctx: string): string {
  return `Sentence: """${sentence}"""\nExplain this unit: 「${word}」${contextBlock(ctx)}`;
}

/** AI 助教：沒有 JSON schema，後段改為執行期上下文 */
export function assistantSystem(
  lang: string,
  cfg: PromptConfig,
  runtime: { sentence: string; tokens: Token[]; translation: string; ctx: string },
): string {
  const parts = [prelude("assistant", lang, cfg)];
  if (runtime.sentence.trim()) {
    parts.push(`The learner is currently studying this sentence:\n"""${runtime.sentence}"""`);
  } else {
    parts.push("The learner has not entered a sentence yet.");
  }
  if (runtime.translation.trim())
    parts.push(`Reference translation (${lang}): ${runtime.translation}`);
  if (runtime.tokens.length) {
    const seg = runtime.tokens
      .filter((t) => t.meaning)
      .map((t) => `${t.word}(${t.reading || t.word})=${t.meaning}`)
      .join(" / ");
    if (seg) parts.push(`Current segmentation: ${seg}`);
  }
  return parts.join("\n\n") + contextBlock(runtime.ctx);
}

/* ───────── 圖片 OCR（純轉文字，不受程度模式影響） ───────── */

export const OCR_SYSTEM = `You are a Japanese OCR engine. Output ONLY the Japanese text you recognize, preserving line breaks. Do not translate and do not add commentary. If there is no Japanese text, output an empty string.`;

export function ocrUser(ctx: string): string {
  return `Extract the Japanese text from this image.${contextBlock(ctx)}`;
}

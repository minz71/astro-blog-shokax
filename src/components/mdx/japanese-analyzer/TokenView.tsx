/** @jsxImportSource react */
import { type FC } from "react";
import type { Token, ViewPrefs } from "./types";
import type { TokenSpan } from "./structureLogic";
import { cardGloss } from "./gloss";
import { alignRuby } from "./ruby";

// 詞性色以 CSS 自訂屬性傳給樣式（.ja-token 等）。React 的 CSSProperties 不認得自訂屬性，
// 在這裡宣告一次，各元件的 style 就不必再做型別斷言。
declare module "react" {
  interface CSSProperties {
    "--tk-color"?: string;
  }
}

// 詞性 → 顏色 + 短標籤（不僅靠顏色，另給文字標籤以利無障礙）。
// 以「子字串包含」比對，可容忍模型回傳的變體（如「格助詞」「五段動詞」）。
// 順序很重要：較長、會包含其他詞的必須排在前面，例如「助動詞／形容動詞／感動詞」
// 都含有「動詞」，須先於裸「動詞」比中；「代名詞」須先於「名詞」。
interface PosStyle {
  match: string;
  color: string;
  label: string;
}

const POS_STYLES: PosStyle[] = [
  { match: "代名詞", color: "var(--color-blue)", label: "代" },
  { match: "形容動詞", color: "var(--color-orange)", label: "形動" },
  // 「補助動詞」含子字串「助動詞」與「動詞」，須先於兩者比中；歸為動詞（紅）。
  { match: "補助動詞", color: "var(--color-red)", label: "動" },
  { match: "助動詞", color: "var(--color-green)", label: "助動" },
  { match: "感動詞", color: "var(--color-pink)", label: "感" },
  { match: "動詞", color: "var(--color-red)", label: "動" },
  { match: "形容詞", color: "var(--color-orange)", label: "形" },
  { match: "名詞", color: "var(--color-blue)", label: "名" },
  { match: "副詞", color: "var(--color-purple)", label: "副" },
  { match: "助詞", color: "var(--color-green)", label: "助" },
  { match: "連体詞", color: "var(--color-aqua)", label: "連體" },
  { match: "連體詞", color: "var(--color-aqua)", label: "連體" },
  { match: "接続詞", color: "var(--color-aqua)", label: "接" },
  { match: "接續詞", color: "var(--color-aqua)", label: "接" },
  { match: "感嘆詞", color: "var(--color-pink)", label: "感" },
  { match: "記号", color: "var(--color-grey)", label: "記" },
  { match: "記號", color: "var(--color-grey)", label: "記" },
];

export function posColor(pos: string): string {
  for (const s of POS_STYLES) if (pos.includes(s.match)) return s.color;
  return "var(--color-grey)";
}

export function posLabel(pos: string): string {
  for (const s of POS_STYLES) if (pos.includes(s.match)) return s.label;
  return "";
}

/** 圖例用：主要詞性類別 → 顏色 */
export const POS_LEGEND: { name: string; color: string }[] = [
  { name: "名詞・代名詞", color: "var(--color-blue)" },
  { name: "動詞", color: "var(--color-red)" },
  { name: "形容詞・形容動詞", color: "var(--color-orange)" },
  { name: "副詞", color: "var(--color-purple)" },
  { name: "助詞・助動詞", color: "var(--color-green)" },
  // 圖例是介面文字，跟其他介面一樣用繁體（連體、接續、記號）；比對用的 match 兩種寫法都收
  { name: "連體詞・接續詞", color: "var(--color-aqua)" },
  { name: "感動詞", color: "var(--color-pink)" },
  { name: "記號・其他", color: "var(--color-grey)" },
];

const KANJI = /[㐀-䶿一-龯\u{20000}-\u{2a6df}]/u;
export const hasKanji = (s: string): boolean => KANJI.test(s);

const isPunct = (t: Token): boolean =>
  !t.reading && !t.meaning && /^[\p{P}\p{S}\s]+$/u.test(t.word);

/** 句構區滑過某一項時，上方詞卡的連動高亮 */
export interface TokenHighlight {
  /** 子句／片段本身 */
  span: TokenSpan | null;
  /** 它修飾的對象 */
  target: TokenSpan | null;
  /** clause：修飾關係（藍）；note：原文提示（橘） */
  tone: "clause" | "note";
}

interface Props {
  tokens: Token[];
  view: ViewPrefs;
  selected: number | null;
  onSelect: (index: number) => void;
  highlight?: TokenHighlight | null;
}

const inSpan = (s: TokenSpan | null, i: number): boolean => !!s && i >= s.start && i < s.end;

/** 該詞是否要標假名（只有含漢字、且讀音與表層不同才有意義） */
const rubyable = (t: Token): boolean => hasKanji(t.word) && !!t.reading && t.reading !== t.word;

/**
 * 表層字＋假名：逐段排成「上假名、下字」的直欄，假名只壓在對應的漢字上。
 * 不標假名時也保留一行空白假名位，卡片高度才一致。
 */
const RUBY_CLASSES = {
  chip: { row: "ja-rb-row", rt: "ja-token-reading", base: "ja-token-word" },
  flow: {
    row: "ja-rb-row ja-rb-row--flow",
    rt: "ja-token-flow-reading",
    base: "ja-token-flow-word",
  },
  detail: { row: "ja-rb-row ja-rb-row--detail", rt: "ja-detail-rt", base: "ja-detail-base" },
} as const;

export const RubyStack: FC<{
  word: string;
  reading: string;
  show: boolean;
  variant: keyof typeof RUBY_CLASSES;
}> = ({ word, reading, show, variant }) => {
  const segs = show ? alignRuby(word, reading) : [{ text: word }];
  const cls = RUBY_CLASSES[variant];
  return (
    <span className={cls.row}>
      {segs.map((s, i) => (
        <span key={i} className="ja-rb">
          <span className={`ja-rb-rt ${cls.rt}`}>{s.rt ?? "\u00a0"}</span>
          <span className={cls.base}>{s.text}</span>
        </span>
      ))}
    </span>
  );
};

export const TokenView: FC<Props> = ({ tokens, view, selected, onSelect, highlight }) => {
  const flow = view.view === "flow";
  const hlOn = !!(highlight?.span || highlight?.target);

  /** 高亮的 class 由這裡單一來源拼裝，不另外 classList 改 DOM */
  const hlClass = (i: number): string => {
    if (!highlight) return "";
    if (inSpan(highlight.target, i)) return " ja-tk--target";
    if (inSpan(highlight.span, i)) return ` ja-tk--hl ja-tk--${highlight.tone}`;
    return "";
  };

  return (
    <div className={`ja-tokens${flow ? " ja-tokens--flow" : ""}${hlOn ? " ja-tokens--dim" : ""}`}>
      {tokens.map((t, i) => {
        if (isPunct(t)) {
          return (
            <span key={i} className={`ja-token-punct${hlClass(i)}`}>
              {t.word}
            </span>
          );
        }
        const color = posColor(t.pos);
        const label = posLabel(t.pos);
        const showRuby = view.showFurigana && rubyable(t);
        // 羅馬音不像假名只限漢字：純假名詞也有用（初學者讀假名的輔助），空值則不佔位
        const showRomaji = view.showRomaji && !!t.romaji;
        const gloss = cardGloss(t);
        // 完整的語境釋義放在滑過提示（桌面）；觸控裝置點一下直接開詳解
        const tip =
          t.pos || t.meaning ? (
            <span className="ja-token-tip" role="tooltip">
              {t.pos ? <span className="ja-token-tip-pos">{t.pos}</span> : null}
              {t.meaning ? <span className="ja-token-tip-meaning">{t.meaning}</span> : null}
            </span>
          ) : null;

        // 行文模式：不畫卡片，假名在上、詞性色只留底線
        if (flow) {
          return (
            <button
              key={i}
              type="button"
              className={`ja-token-flow${selected === i ? " ja-token-flow--sel" : ""}${hlClass(i)}`}
              style={{ "--tk-color": color }}
              onClick={() => onSelect(i)}
            >
              <RubyStack word={t.word} reading={t.reading} show={showRuby} variant="flow" />
              {showRomaji ? <span className="ja-token-romaji">{t.romaji}</span> : null}
              {tip}
            </button>
          );
        }

        return (
          <button
            key={i}
            type="button"
            className={`ja-token${selected === i ? " ja-token--sel" : ""}${hlClass(i)}`}
            style={{ "--tk-color": color }}
            onClick={() => onSelect(i)}
          >
            {label ? <span className="ja-token-pos">{label}</span> : null}
            <RubyStack word={t.word} reading={t.reading} show={showRuby} variant="chip" />
            {showRomaji ? <span className="ja-token-romaji">{t.romaji}</span> : null}
            {view.showGloss && gloss ? <span className="ja-token-meaning">{gloss}</span> : null}
            {tip}
          </button>
        );
      })}
    </div>
  );
};

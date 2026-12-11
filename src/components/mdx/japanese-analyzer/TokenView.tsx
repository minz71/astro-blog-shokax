/** @jsxImportSource react */
import { type FC } from "react";
import type { Token, ViewPrefs } from "./types";

// 詞性色以 CSS 自訂屬性傳給樣式（.ja-token 等）。React 的 CSSProperties 不認得自訂屬性，
// 在這裡宣告一次，各元件的 style 就不必再做型別斷言。
declare module "react" {
  interface CSSProperties {
    "--tk-color"?: string;
    /** 修飾關係的巢狀深度（StructurePanel） */
    "--depth"?: number;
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

interface Props {
  tokens: Token[];
  view: ViewPrefs;
  selected: number | null;
  onSelect: (index: number) => void;
}

/** 該詞是否要標假名（只有含漢字、且讀音與表層不同才有意義） */
const rubyable = (t: Token): boolean => hasKanji(t.word) && !!t.reading && t.reading !== t.word;

export const TokenView: FC<Props> = ({ tokens, view, selected, onSelect }) => {
  const flow = view.view === "flow";

  return (
    <div className={`ja-tokens${flow ? " ja-tokens--flow" : ""}`}>
      {tokens.map((t, i) => {
        if (isPunct(t)) {
          return (
            <span key={i} className="ja-token-punct">
              {t.word}
            </span>
          );
        }
        const color = posColor(t.pos);
        const label = posLabel(t.pos);
        const showRuby = view.showFurigana && rubyable(t);
        // 羅馬音不像假名只限漢字：純假名詞也有用（初學者讀假名的輔助），空值則不佔位
        const showRomaji = view.showRomaji && !!t.romaji;
        const title = `${t.pos}${t.meaning ? "・" + t.meaning : ""}`;

        // 行文模式：不畫卡片，假名在上、詞性色只留底線
        if (flow) {
          return (
            <button
              key={i}
              type="button"
              className={`ja-token-flow${selected === i ? " ja-token-flow--sel" : ""}`}
              style={{ "--tk-color": color }}
              onClick={() => onSelect(i)}
              title={title}
            >
              <span className="ja-token-flow-reading">{showRuby ? t.reading : " "}</span>
              <span className="ja-token-flow-word">{t.word}</span>
              {showRomaji ? <span className="ja-token-romaji">{t.romaji}</span> : null}
            </button>
          );
        }

        return (
          <button
            key={i}
            type="button"
            className={`ja-token${selected === i ? " ja-token--sel" : ""}`}
            style={{ "--tk-color": color }}
            onClick={() => onSelect(i)}
            title={title}
          >
            {label ? <span className="ja-token-pos">{label}</span> : null}
            <span className="ja-token-reading">{showRuby ? t.reading : " "}</span>
            <span className="ja-token-word">{t.word}</span>
            {showRomaji ? <span className="ja-token-romaji">{t.romaji}</span> : null}
            {view.showGloss && t.meaning ? (
              <span className="ja-token-meaning">{t.meaning}</span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
};

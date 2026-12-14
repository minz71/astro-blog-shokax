/** @jsxImportSource react */
import { type FC, type ReactNode } from "react";
import type { SentenceStructure, SourceNote, SourceNoteKind } from "./types";
import {
  IconSitemap,
  IconAlertTriangle,
  IconInfo,
  IconChevronDown,
  IconTree,
  IconBook,
  IconMessageAlert,
} from "./icons";
import { Disclosure } from "./Collapse";
import {
  bracketSpans,
  bracketTree,
  findTokenSpan,
  fullwidthWave,
  nestBrackets,
  type BracketNode,
} from "./structureLogic";
import type { TokenHighlight } from "./TokenView";

const NOTE_LABEL: Record<SourceNoteKind, string> = {
  typo: "可能的錯字",
  unnatural: "可能不自然",
  omission: "省略／隱含",
};

/** 句型名裡的佔位「〜」上主題粉紅，句型本體維持正文色 */
function formWithWave(form: string): ReactNode[] {
  return fullwidthWave(form)
    .split(/(〜)/)
    .filter(Boolean)
    .map((part, i) =>
      part === "〜" ? (
        <span key={i} className="ja-grammar-wave">
          〜
        </span>
      ) : (
        part
      ),
    );
}

/** 錯字、不自然才是「要留意」；省略／隱含只是語境補充，用中性的資訊樣式 */
const isWarning = (n: SourceNote) => n.kind === "typo" || n.kind === "unnatural";

interface Props {
  structure: SentenceStructure;
  /** 本句斷詞的表層字，用來把句構項目對回上方詞卡 */
  words: string[];
  /** 滑過／聚焦某一項時回報要高亮的詞；離開時傳 null */
  onHighlight: (h: TokenHighlight | null) => void;
}

/**
 * 句法結構層：連體修飾等括號、固定句型、原文提示（保守語氣）。
 *
 * 預設收合：詞塊與翻譯才是第一眼要看的，句構是想深入時才展開的補充。
 * 摘要列直接寫出各有幾項；有「可能的錯字／不自然」時另外標出來，收合也不會漏看。
 */
export const StructurePanel: FC<Props> = ({ structure, words, onHighlight }) => {
  const brackets = structure.brackets ?? [];
  const points = structure.grammarPoints ?? [];
  const notes = structure.notes ?? [];
  if (!brackets.length && !points.length && !notes.length) return null;

  const warnCount = notes.filter(isWarning).length;

  /** 滑鼠、鍵盤焦點與觸控點選共用的連動高亮；對不回詞卡的項目就不掛（也不給焦點） */
  const linkProps = (h: TokenHighlight) =>
    h.span || h.target
      ? {
          tabIndex: 0,
          onMouseEnter: () => onHighlight(h),
          onMouseLeave: () => onHighlight(null),
          onFocus: () => onHighlight(h),
          onBlur: () => onHighlight(null),
          "data-linked": "",
        }
      : {};
  /** 修飾關係畫成巢狀：子句包在父句的導引線裡，父節點的線一路延伸過所有子孫 */
  const renderTree = (nodes: BracketNode[], nested: boolean): ReactNode =>
    nodes.map(({ bracket: b, children }, i) => (
      <div key={i} className="ja-bracket-node">
        <div
          className={`ja-bracket${nested ? " ja-bracket--nested" : ""}`}
          {...linkProps({ ...bracketSpans(words, b), tone: "clause" })}
        >
          <div className="ja-bracket-line">
            <span className="ja-bracket-text">{b.text}</span>
            {b.modifies ? (
              <>
                <span className="ja-bracket-arrow" aria-label="修飾">
                  →
                </span>
                <span className="ja-bracket-modifies">{b.modifies}</span>
              </>
            ) : null}
          </div>
          {b.role ? <div className="ja-bracket-role">{b.role}</div> : null}
        </div>
        {children.length ? (
          <div className="ja-bracket-children">{renderTree(children, true)}</div>
        ) : null}
      </div>
    ));

  const counts = [
    brackets.length ? `${brackets.length} 個修飾` : "",
    points.length ? `${points.length} 個句型` : "",
    notes.length ? `${notes.length} 則提示` : "",
  ].filter(Boolean);

  return (
    <Disclosure
      className="ja-structure"
      summaryClassName="ja-structure-summary"
      bodyClassName="ja-structure-body"
      summary={
        <>
          <IconSitemap />
          <span className="ja-structure-title">句構與文法</span>
          <span className="ja-structure-count">{counts.join("・")}</span>
          {warnCount ? <span className="ja-structure-warn">{warnCount} 則需留意</span> : null}
          <span className="ja-structure-chevron">
            <IconChevronDown />
          </span>
        </>
      }
    >
      {brackets.length ? (
        <section className="ja-structure-group">
          <h4 className="ja-structure-heading">
            <IconTree />
            修飾關係
          </h4>
          {/* 上行：〔子句〕→ 修飾對象；下行：文法角色 */}
          <div className="ja-brackets">
            {renderTree(bracketTree(nestBrackets(brackets)), false)}
          </div>
        </section>
      ) : null}

      {points.length ? (
        <section className="ja-structure-group">
          <h4 className="ja-structure-heading">
            <IconBook />
            句型與慣用語
          </h4>
          <div className="ja-grammar">
            {/* 定義清單：左欄句型名＋簡義，右欄解說；窄時折回單欄 */}
            {points.map((g, i) => (
              <div key={i} className="ja-grammar-item">
                <div className="ja-grammar-head">
                  <span className="ja-grammar-form">{formWithWave(g.form)}</span>
                  {/* 主題的 --note-bg / --note-text 只定義在提示框類別（.danger 等）上，
                      借用 danger 取得部落格提示框的淡粉底紅字；該類別只設變數、沒有其他樣式 */}
                  {g.meaning ? (
                    <span className="ja-grammar-meaning danger">{g.meaning}</span>
                  ) : null}
                </div>
                {g.note ? <p className="ja-grammar-note">{g.note}</p> : null}
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {notes.length ? (
        <section className="ja-structure-group">
          <h4 className="ja-structure-heading">
            <IconMessageAlert />
            原文提示
          </h4>
          <div className="ja-notes">
            {notes.map((n, i) => (
              <div
                key={i}
                className={`ja-note-item${isWarning(n) ? "" : " ja-note-item--info"}`}
                {...linkProps({
                  span: n.span ? findTokenSpan(words, n.span) : null,
                  target: null,
                  tone: "note",
                })}
              >
                <span className="ja-note-icon">
                  {isWarning(n) ? <IconAlertTriangle /> : <IconInfo />}
                </span>
                <div className="ja-note-body">
                  <span className="ja-note-head">
                    <span className="ja-note-kind">{NOTE_LABEL[n.kind] ?? "提示"}</span>
                    {n.span ? <span className="ja-note-span">{n.span}</span> : null}
                  </span>
                  <span className="ja-note-msg">{n.message}</span>
                  {n.suggestion ? (
                    <span className="ja-note-suggest">建議：{n.suggestion}</span>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : null}
    </Disclosure>
  );
};

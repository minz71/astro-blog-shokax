/** @jsxImportSource react */
import { type FC } from "react";
import type { SentenceStructure, SourceNote, SourceNoteKind } from "./types";
import { IconSitemap, IconAlertTriangle, IconInfo, IconChevronDown } from "./icons";
import { Disclosure } from "./Collapse";
import { fullwidthWave, nestBrackets } from "./structureLogic";

const NOTE_LABEL: Record<SourceNoteKind, string> = {
  typo: "可能的錯字",
  unnatural: "可能不自然",
  omission: "省略／隱含",
};

/** 錯字、不自然才是「要留意」；省略／隱含只是語境補充，用中性的資訊樣式 */
const isWarning = (n: SourceNote) => n.kind === "typo" || n.kind === "unnatural";

interface Props {
  structure: SentenceStructure;
}

/**
 * 句法結構層：連體修飾等括號、固定句型、原文提示（保守語氣）。
 *
 * 預設收合：詞塊與翻譯才是第一眼要看的，句構是想深入時才展開的補充。
 * 摘要列直接寫出各有幾項；有「可能的錯字／不自然」時另外標出來，收合也不會漏看。
 */
export const StructurePanel: FC<Props> = ({ structure }) => {
  const brackets = structure.brackets ?? [];
  const points = structure.grammarPoints ?? [];
  const notes = structure.notes ?? [];
  if (!brackets.length && !points.length && !notes.length) return null;

  const warnCount = notes.filter(isWarning).length;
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
          <h4 className="ja-structure-heading">修飾關係</h4>
          <div className="ja-brackets">
            {/* 上行：〔子句〕→ 修飾對象；下行：文法角色。被包住的子句縮排在父句下面 */}
            {nestBrackets(brackets).map(({ bracket: b, depth }, i) => (
              <div
                key={i}
                className={`ja-bracket${depth ? " ja-bracket--nested" : ""}`}
                style={{ "--depth": Math.min(depth, 4) }}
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
            ))}
          </div>
        </section>
      ) : null}

      {points.length ? (
        <section className="ja-structure-group">
          <h4 className="ja-structure-heading">句型與慣用語</h4>
          <div className="ja-grammar">
            {points.map((g, i) => (
              <div key={i} className="ja-grammar-item">
                <span className="ja-grammar-form">{fullwidthWave(g.form)}</span>
                <span className="ja-grammar-meaning">
                  {g.meaning}
                  {g.note ? <span className="ja-grammar-note">{g.note}</span> : null}
                </span>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {notes.length ? (
        <section className="ja-structure-group">
          <h4 className="ja-structure-heading">原文提示</h4>
          <div className="ja-notes">
            {notes.map((n, i) => (
              <div key={i} className={`ja-note-item${isWarning(n) ? "" : " ja-note-item--info"}`}>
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

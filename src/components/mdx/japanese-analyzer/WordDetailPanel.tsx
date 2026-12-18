/** @jsxImportSource react */
import React, { type FC } from "react";
import type { Token, ViewPrefs, WordDetail } from "./types";
import { posColor, RubyStack } from "./TokenView";
import { IconVolume, IconX } from "./icons";

interface Props {
  word: string;
  /** 解析結果裡的這個詞：詳解還在載入時先秀詞性與語境釋義，不必空等 */
  token?: Token | null;
  detail: WordDetail | null;
  /** 工具列的顯示偏好：羅馬音跟著「羅馬音」開關走 */
  view: ViewPrefs;
  loading: boolean;
  error: string | null;
  onClose: () => void;
  onSpeak: (text: string) => void;
}

export const WordDetailPanel: FC<Props> = ({
  word,
  token,
  detail,
  view,
  loading,
  error,
  onClose,
  onSpeak,
}) => {
  return (
    <div className="ja-detail">
      <div className="ja-detail-head">
        <div className="ja-detail-word">
          {/* 讀音逐段對回漢字（仄かに → 仄(ほの)かに），送假名上方不標 */}
          <RubyStack
            word={detail?.word ?? word}
            reading={detail?.reading ?? token?.reading ?? ""}
            show
            variant="detail"
          />
          <button
            className="ja-icon-btn ja-icon-btn--sm"
            type="button"
            onClick={() => onSpeak(detail?.word ?? word)}
            aria-label="朗讀"
          >
            <IconVolume />
          </button>
        </div>
        <button className="ja-icon-btn" type="button" onClick={onClose} aria-label="關閉">
          <IconX />
        </button>
      </div>

      {(loading || error) && token && (token.pos || token.meaning) ? (
        <div className="ja-detail-quick">
          {token.pos ? (
            <span className="ja-chip" style={{ "--tk-color": posColor(token.pos) }}>
              {token.pos}
            </span>
          ) : null}
          {token.meaning ? <p className="ja-detail-meaning">{token.meaning}</p> : null}
        </div>
      ) : null}
      {loading ? (
        <div className="ja-detail-loading">
          <span className="ja-spinner" /> 查詢中…
        </div>
      ) : error ? (
        <div className="ja-inline-error">{error}</div>
      ) : detail ? (
        <div className="ja-detail-body">
          <div className="ja-detail-meta">
            <span className="ja-chip" style={{ "--tk-color": posColor(detail.pos) }}>
              {detail.pos}
            </span>
            {view.showRomaji && detail.romaji ? (
              <span className="ja-detail-aside ja-detail-aside--mono">{detail.romaji}</span>
            ) : null}
            {/* 有推導鏈時第一步就是辭書形，這裡不重複 */}
            {detail.base && detail.base !== detail.word && !detail.derivation?.length ? (
              <span className="ja-detail-aside">辭書形 {detail.base}</span>
            ) : null}
          </div>
          {detail.meaning ? <p className="ja-detail-meaning">{detail.meaning}</p> : null}
          {detail.explanation ? <p className="ja-detail-explain">{detail.explanation}</p> : null}

          {detail.derivation?.length ? (
            <div className="ja-derivation">
              <div className="ja-sub-label">活用推導</div>
              <div className="ja-derivation-chain">
                {detail.derivation.map((step, i) => (
                  <React.Fragment key={i}>
                    {i > 0 ? <span className="ja-derivation-arrow">→</span> : null}
                    <span className="ja-derivation-step">{step}</span>
                  </React.Fragment>
                ))}
              </div>
            </div>
          ) : null}

          {/* 只拆得出一塊就等於沒拆（單純詞、外來語、整詞借字），不顯示這一區 */}
          {(detail.morphemes?.length ?? 0) >= 2 ? (
            <div className="ja-morphemes">
              <div className="ja-sub-label">語素拆解</div>
              <div className="ja-morpheme-row">
                {detail.morphemes.map((m, i) => (
                  <span key={i} className="ja-morpheme">
                    <span className="ja-morpheme-surface">{m.surface}</span>
                    {m.reading && m.reading !== m.surface ? (
                      <span className="ja-morpheme-reading">{m.reading}</span>
                    ) : null}
                    {m.role ? <span className="ja-morpheme-role">{m.role}</span> : null}
                  </span>
                ))}
              </div>
            </div>
          ) : null}

          {detail.examples?.length ? (
            <div className="ja-examples">
              <div className="ja-sub-label">例句</div>
              {detail.examples.map((ex, i) => (
                <div key={i} className="ja-example">
                  <div className="ja-example-jp">
                    <span>{ex.jp}</span>
                    <button
                      className="ja-icon-btn ja-icon-btn--sm"
                      type="button"
                      onClick={() => onSpeak(ex.jp)}
                      aria-label="朗讀例句"
                    >
                      <IconVolume />
                    </button>
                  </div>
                  <div className="ja-example-zh">{ex.translation}</div>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
};

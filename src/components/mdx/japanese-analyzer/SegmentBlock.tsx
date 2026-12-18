/** @jsxImportSource react */
import { useState, type FC } from "react";
import type { SentenceAnalysis, ViewPrefs, WordDetail } from "./types";
import { TokenView, type TokenHighlight } from "./TokenView";
import { StructurePanel } from "./StructurePanel";
import { WordDetailPanel } from "./WordDetailPanel";
import { IconVolume } from "./icons";
import { Collapse } from "./Collapse";

interface Props {
  sentence: SentenceAnalysis;
  /** 顯示偏好（詞塊/行文、假名、釋義） */
  view: ViewPrefs;
  /** 本句被選取的 token index；未選則為 null */
  selectedTok: number | null;
  onSelectTok: (tok: number) => void;
  detail: WordDetail | null;
  detailLoading: boolean;
  detailError: string | null;
  onCloseDetail: () => void;
  onSpeak: (text: string) => void;
}

export const SegmentBlock: FC<Props> = ({
  sentence,
  view,
  selectedTok,
  onSelectTok,
  detail,
  detailLoading,
  detailError,
  onCloseDetail,
  onSpeak,
}) => {
  // 句構區滑過的項目 → 上方詞卡高亮；狀態留在這一句裡，class 由 TokenView 統一拼裝
  const [highlight, setHighlight] = useState<TokenHighlight | null>(null);
  const tokens = sentence.tokens ?? [];

  return (
    <div className="ja-seg">
      <div className="ja-seg-head">
        {sentence.translation ? (
          <p className="ja-seg-translation">{sentence.translation}</p>
        ) : (
          <span className="ja-seg-raw">{sentence.source}</span>
        )}
        {/* 只放圖示時緊貼中文譯文，會被當成「朗讀中文」；明寫「日文原句」並移到右側 */}
        <button
          className="ja-speak-btn"
          type="button"
          onClick={() => onSpeak(sentence.source)}
          title={`朗讀日文原句：${sentence.source}`}
        >
          <IconVolume /> 日文原句
        </button>
      </div>

      {sentence.tokens?.length ? (
        <TokenView
          tokens={sentence.tokens}
          view={view}
          selected={selectedTok}
          onSelect={onSelectTok}
          highlight={highlight}
        />
      ) : null}

      {/* 詳解卡展開／收合都有高度動畫；關閉時 Collapse 沿用最後的內容縮回去 */}
      <Collapse open={selectedTok !== null}>
        {selectedTok !== null ? (
          <WordDetailPanel
            word={sentence.tokens?.[selectedTok]?.word ?? ""}
            token={sentence.tokens?.[selectedTok] ?? null}
            detail={detail}
            view={view}
            loading={detailLoading}
            error={detailError}
            onClose={onCloseDetail}
            onSpeak={onSpeak}
          />
        ) : null}
      </Collapse>

      {sentence.structure ? (
        <StructurePanel
          structure={sentence.structure}
          words={tokens.map((t) => t.word)}
          onHighlight={setHighlight}
        />
      ) : null}
    </div>
  );
};

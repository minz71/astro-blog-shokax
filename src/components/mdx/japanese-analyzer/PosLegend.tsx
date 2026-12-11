/** @jsxImportSource react */
import { type FC } from "react";
import { POS_LEGEND } from "./TokenView";
import { IconChevronDown } from "./icons";
import { Disclosure } from "./Collapse";

/**
 * 詞性顏色圖例（附文字名稱，不只靠顏色）。
 *
 * 預設收合：每張詞塊右上角本來就有文字詞性標籤，八種顏色的圖例常駐只會讓結果區更花，
 * 需要對照時再展開。外層 display: contents，開關留在提示文字旁，圖例本身換行佔滿一列。
 */
export const PosLegend: FC = () => (
  <Disclosure
    className="ja-legend-wrap"
    summaryClassName="ja-legend-toggle"
    summary={
      <>
        詞性顏色
        <IconChevronDown />
      </>
    }
  >
    <div className="ja-legend" aria-label="詞性圖例">
      {POS_LEGEND.map((p) => (
        <span key={p.name} className="ja-legend-item">
          <span className="ja-legend-dot" style={{ background: p.color }} />
          {p.name}
        </span>
      ))}
    </div>
  </Disclosure>
);

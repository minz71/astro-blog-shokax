/** @jsxImportSource react */
import { useEffect, useId, useState, type FC } from "react";
import { formatWhen } from "./historyLogic";
import type { HistoryMeta } from "./historyStore";
import { IconChevronDown, IconHistory, IconTrash, IconX } from "./icons";
import { Disclosure } from "./Collapse";
import { modeLabel } from "./modes";
import { useEscape } from "./useModal";

interface Props {
  items: HistoryMeta[];
  /** 是否在本機保存（關閉時清單為空、也不再寫入） */
  enabled: boolean;
  /** 正在播關閉動畫 */
  closing: boolean;
  onToggleEnabled: (on: boolean) => void;
  onRestore: (id: string) => void;
  onDelete: (id: string) => void;
  onClearAll: () => void;
  onClose: () => void;
}

/**
 * 歷史紀錄彈窗：點一筆就從本機還原原文與解析結果，不呼叫 API。
 *
 * 用彈窗而不是在輸入框上方展開，開關都不會推動頁面；標題列與底部固定，
 * 只有清單本身捲動，紀錄多的時候也不會把彈窗撐出視窗。
 */
export const HistoryPanel: FC<Props> = ({
  items,
  enabled,
  closing,
  onToggleEnabled,
  onRestore,
  onDelete,
  onClearAll,
  onClose,
}) => {
  // 「全部清除」要按兩次：第一次只把按鈕換成確認文字，幾秒內沒再按就復原
  const [confirming, setConfirming] = useState(false);
  useEffect(() => {
    if (!confirming) return undefined;
    const t = window.setTimeout(() => setConfirming(false), 4000);
    return () => window.clearTimeout(t);
  }, [confirming]);

  useEscape(!closing, onClose);
  const titleId = useId();
  const now = Date.now();

  return (
    <div
      className={`ja-modal-overlay${closing ? " ja-modal-overlay--closing" : ""}`}
      onClick={onClose}
    >
      <div
        className="ja-modal ja-history"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="ja-modal-head">
          <h3 className="ja-modal-title ja-history-heading" id={titleId}>
            <IconHistory /> 歷史紀錄
            {enabled && items.length ? <span className="ja-hint">（{items.length}）</span> : null}
          </h3>
          <button
            className="ja-icon-btn"
            type="button"
            onClick={onClose}
            aria-label="關閉歷史紀錄"
            title="關閉（Esc）"
          >
            <IconX />
          </button>
        </div>

        <div className="ja-history-scroll">
          {!enabled ? (
            <p className="ja-history-empty">
              已關閉保存。重新整理後不會保留解析結果，每次都會重新呼叫 API。
            </p>
          ) : items.length ? (
            <ul className="ja-history-list">
              {items.map((h) => (
                <li key={h.id} className="ja-history-item">
                  <button
                    type="button"
                    className="ja-history-open"
                    onClick={() => onRestore(h.id)}
                    // 模型名稱對學習者是技術雜訊，只放在滑過提示裡
                    title={`還原這筆（不呼叫 API）${h.model ? `\n模型：${h.model}` : ""}`}
                  >
                    <span className="ja-history-title">{h.title || "（空白）"}</span>
                    <span className="ja-history-meta">
                      {formatWhen(h.updatedAt, now)} · {modeLabel(h.promptMode)} · {h.sentenceCount}{" "}
                      句
                    </span>
                  </button>
                  <button
                    className="ja-icon-btn ja-icon-btn--sm"
                    type="button"
                    onClick={() => onDelete(h.id)}
                    aria-label={`刪除「${h.title}」`}
                    title="刪除這筆"
                  >
                    <IconTrash />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="ja-history-empty">
              還沒有紀錄。解析過的內容會出現在這裡，之後點一下就能還原。
            </p>
          )}
        </div>

        {/* 保存開關、全部清除與隱私說明屬於偏好設定，收進摺疊區：平常只看清單，也避免誤觸清除 */}
        <Disclosure
          className="ja-history-settings"
          summaryClassName="ja-history-settings-toggle"
          bodyClassName="ja-history-settings-body"
          summary={
            <>
              保存設定
              <IconChevronDown />
            </>
          }
        >
          <div className="ja-history-foot">
            <label className="ja-history-switch">
              <input
                type="checkbox"
                checked={enabled}
                onChange={(e) => onToggleEnabled(e.target.checked)}
              />
              在這個瀏覽器保存紀錄
            </label>
            {enabled && items.length ? (
              <button
                className="ja-btn-danger ja-btn-ghost--sm"
                type="button"
                onClick={() => {
                  if (!confirming) {
                    setConfirming(true);
                    return;
                  }
                  setConfirming(false);
                  onClearAll();
                }}
              >
                {confirming ? "再按一次確認清除" : "全部清除"}
              </button>
            ) : null}
          </div>
          <p className="ja-history-note">
            紀錄與快取只存在你這台裝置的瀏覽器（IndexedDB），未加密；關閉保存會一併清除。
          </p>
        </Disclosure>
      </div>
    </div>
  );
};

import { useEffect, useRef, useState } from "react";

/** 彈窗收合動畫的長度，需與 CSS 的 jaFadeOut / jaPopOut 一致 */
export const MODAL_EXIT_MS = 180;

/**
 * 讓彈窗關閉時先播完淡出動畫再卸載。
 *
 * 回傳 mounted（要不要渲染）與 closing（正在淡出，給元件加關閉中的 class）。
 * 「剛關閉」用一筆狀態記住，計時結束才清掉，期間仍渲染。
 */
export function usePresence(open: boolean, ms = MODAL_EXIT_MS) {
  const [lingering, setLingering] = useState(false);
  const [wasOpen, setWasOpen] = useState(open);

  // 依 React 文件的「依前一次 props 調整 state」寫法：open 由真轉假時進入淡出
  if (open !== wasOpen) {
    setWasOpen(open);
    setLingering(!open);
  }

  useEffect(() => {
    if (!lingering) return undefined;
    const t = window.setTimeout(() => setLingering(false), ms);
    return () => window.clearTimeout(t);
  }, [lingering, ms]);

  return { mounted: open || lingering, closing: !open && lingering };
}

/** 彈窗開著時按 Esc 關閉；回呼用 ref 保存，避免每次渲染都重新掛監聽 */
export function useEscape(active: boolean, onEscape: () => void) {
  const cb = useRef(onEscape);
  useEffect(() => {
    cb.current = onEscape;
  });
  useEffect(() => {
    if (!active) return undefined;
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") cb.current();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [active]);
}

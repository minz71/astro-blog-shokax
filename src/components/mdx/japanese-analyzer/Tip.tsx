/** @jsxImportSource react */
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FC,
  type ReactNode,
} from "react";
import { IconInfo } from "./icons";

interface Props {
  /** ⓘ 按鈕的無障礙名稱 */
  label: string;
  children: ReactNode;
}

/** 提示框寬度上限（px），與 CSS 的 .ja-tip-body 一致 */
const TIP_WIDTH = 304;
const MARGIN = 8;

/**
 * 欄位旁的 ⓘ 說明提示，取代欄位下方一大段灰字。
 *
 * - 滑鼠：滑過即顯示；鍵盤：聚焦即顯示。
 * - 觸控：iOS Safari 點 <button> 不會讓它取得焦點，純 CSS 的 :focus-within 永遠打不開，
 *   所以用狀態管理，點一下開、點外面或按 Esc 關。
 * - 用 fixed 定位並夾在視窗內：設定彈窗的內容區會捲動，absolute 的提示框會被裁掉。
 */
export const Tip: FC<Props> = ({ label, children }) => {
  const [hover, setHover] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const tipId = useId();
  const open = hover || pinned;

  useLayoutEffect(() => {
    if (!open) return;
    const r = btnRef.current?.getBoundingClientRect();
    if (!r) return;
    const width = Math.min(TIP_WIDTH, window.innerWidth - MARGIN * 2);
    const left = Math.min(Math.max(MARGIN, r.left - 8), window.innerWidth - width - MARGIN);
    setPos({ top: r.bottom + 6, left });
  }, [open]);

  // 點外面、按 Esc、捲動都收起（固定定位的提示框不會跟著內容捲走）
  useEffect(() => {
    if (!open) return undefined;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent && e.key !== "Escape") return;
      const t = e.target;
      if (e.type === "pointerdown" && t instanceof Node && btnRef.current?.contains(t)) return;
      // Esc 只收提示，不要連帶關掉外層彈窗
      if (e instanceof KeyboardEvent) e.stopPropagation();
      setPinned(false);
      setHover(false);
    };
    window.addEventListener("pointerdown", close, true);
    window.addEventListener("keydown", close, true);
    window.addEventListener("scroll", close, true);
    return () => {
      window.removeEventListener("pointerdown", close, true);
      window.removeEventListener("keydown", close, true);
      window.removeEventListener("scroll", close, true);
    };
  }, [open]);

  return (
    <span
      className="ja-tip"
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
    >
      <button
        ref={btnRef}
        type="button"
        className="ja-tip-btn"
        aria-label={label}
        aria-expanded={open}
        aria-describedby={open ? tipId : undefined}
        onClick={(e) => {
          // 放在 <label> 裡時，別讓點擊把焦點送進欄位
          e.preventDefault();
          setPinned((p) => !p);
        }}
        onFocus={() => setHover(true)}
        onBlur={() => setHover(false)}
      >
        <IconInfo />
      </button>
      {open && pos ? (
        <span
          className="ja-tip-body"
          role="tooltip"
          id={tipId}
          style={{ top: pos.top, left: pos.left }}
        >
          {children}
        </span>
      ) : null}
    </span>
  );
};

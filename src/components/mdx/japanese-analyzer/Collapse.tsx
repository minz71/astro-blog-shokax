/** @jsxImportSource react */
import { useId, useRef, useState, type FC, type ReactNode } from "react";

interface CollapseProps {
  open: boolean;
  id?: string;
  className?: string;
  children?: ReactNode;
}

/**
 * 高度展開／收合動畫。
 *
 * 用 grid-template-rows 0fr ↔ 1fr 過場，內容高度不必事先量測。原生 <details> 關閉時
 * 內容會瞬間消失、無法做收合動畫，所以工具內一律改用這個元件。
 *
 * 收合過程中沿用最後一次展開時的內容：呼叫端關閉時可以直接傳 null（例如詞的詳解），
 * 外框照樣能縮回去，而不是內容先消失再跳。收起時加上 inert，Tab 不會停在看不見的欄位。
 */
export const Collapse: FC<CollapseProps> = ({ open, id, className, children }) => {
  const last = useRef<ReactNode>(children);
  if (open) last.current = children;

  return (
    <div
      id={id}
      className={`ja-collapse${open ? " ja-collapse--open" : ""}${className ? ` ${className}` : ""}`}
      inert={!open}
      aria-hidden={open ? undefined : true}
    >
      <div className="ja-collapse-clip">{open ? children : last.current}</div>
    </div>
  );
};

interface DisclosureProps {
  /** 開關按鈕上的內容（標題、摘要、箭頭等） */
  summary: ReactNode;
  className?: string;
  summaryClassName?: string;
  bodyClassName?: string;
  defaultOpen?: boolean;
  children: ReactNode;
}

/** 取代 <details>/<summary>：按鈕帶 aria-expanded，內容用 Collapse 做動畫 */
export const Disclosure: FC<DisclosureProps> = ({
  summary,
  className,
  summaryClassName,
  bodyClassName,
  defaultOpen = false,
  children,
}) => {
  const [open, setOpen] = useState(defaultOpen);
  const bodyId = useId();

  return (
    <div className={`${className ?? ""}${open ? " is-open" : ""}`}>
      <button
        type="button"
        className={summaryClassName}
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={() => setOpen((o) => !o)}
      >
        {summary}
      </button>
      <Collapse open={open} id={bodyId}>
        <div className={bodyClassName}>{children}</div>
      </Collapse>
    </div>
  );
};

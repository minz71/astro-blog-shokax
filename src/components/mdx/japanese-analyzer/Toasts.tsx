/** @jsxImportSource react */
import { useState, useCallback, type FC } from "react";
import type { ToastItem, ToastType } from "./types";
import { IconCheck, IconInfo, IconX } from "./icons";

let _id = 0;

export function useToasts() {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const show = useCallback((msg: string, type: ToastType = "info") => {
    const id = ++_id;
    setToasts((p) => [...p, { id, msg, type, visible: false }]);
    setTimeout(
      () => setToasts((p) => p.map((t) => (t.id === id ? { ...t, visible: true } : t))),
      20,
    );
    const dur = Math.min(9000, Math.max(3500, 2200 + msg.length * 45));
    setTimeout(() => {
      setToasts((p) => p.map((t) => (t.id === id ? { ...t, visible: false } : t)));
      setTimeout(() => setToasts((p) => p.filter((t) => t.id !== id)), 320);
    }, dur);
  }, []);
  return { toasts, show };
}

export const Toasts: FC<{ items: ToastItem[] }> = ({ items }) => (
  <div className="ja-toasts">
    {items.map((t) => (
      <div
        key={t.id}
        className={`ja-toast ja-toast--${t.type}${t.visible ? " ja-toast--show" : ""}`}
      >
        {t.type === "success" ? (
          <IconCheck />
        ) : t.type === "error" || t.type === "warn" ? (
          <IconX />
        ) : (
          <IconInfo />
        )}
        <span>{t.msg}</span>
      </div>
    ))}
  </div>
);

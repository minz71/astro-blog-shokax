/** @jsxImportSource react */
import { useRef, useEffect, type FC, type KeyboardEvent } from "react";
import type { ChatMessage } from "./types";
import { IconSend, IconTrash, IconX } from "./icons";

interface Props {
  messages: ChatMessage[];
  input: string;
  streaming: boolean;
  /** 正在播關閉動畫 */
  closing: boolean;
  onInput: (v: string) => void;
  onSend: () => void;
  onClear: () => void;
  onClose: () => void;
}

export const ChatPanel: FC<Props> = ({
  messages,
  input,
  streaming,
  closing,
  onInput,
  onSend,
  onClear,
  onClose,
}) => {
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, streaming]);

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (!streaming) onSend();
    }
  };

  const visible = messages.filter((m) => m.role !== "system");

  return (
    <div className={`ja-chat${closing ? " ja-chat--closing" : ""}`}>
      <div className="ja-chat-head">
        <span className="ja-chat-title">AI 日語助教</span>
        <div className="ja-chat-head-acts">
          {visible.length > 0 ? (
            <button className="ja-btn-ghost ja-btn-ghost--sm" type="button" onClick={onClear}>
              <IconTrash /> 清除
            </button>
          ) : null}
          <button
            className="ja-icon-btn ja-icon-btn--sm"
            type="button"
            onClick={onClose}
            aria-label="關閉助教"
          >
            <IconX />
          </button>
        </div>
      </div>

      <div className="ja-chat-log" ref={scrollRef}>
        {visible.length === 0 ? (
          <div className="ja-chat-empty">問我任何關於當前句子的文法、詞彙或用法問題。</div>
        ) : (
          visible.map((m, i) => (
            <div key={i} className={`ja-msg ja-msg--${m.role}`}>
              <div className="ja-msg-bubble">
                {m.content ||
                  (streaming && i === visible.length - 1 ? <span className="ja-spinner" /> : "")}
              </div>
            </div>
          ))
        )}
      </div>

      <div className="ja-chat-input">
        <textarea
          className="ja-textarea ja-textarea--chat"
          value={input}
          onChange={(e) => onInput(e.target.value)}
          onKeyDown={onKey}
          placeholder="輸入問題，Enter 送出，Shift+Enter 換行"
          rows={2}
        />
        <button
          className="ja-btn-primary ja-btn-icon"
          type="button"
          onClick={onSend}
          disabled={streaming || !input.trim()}
          aria-label="送出"
        >
          <IconSend />
        </button>
      </div>
    </div>
  );
};

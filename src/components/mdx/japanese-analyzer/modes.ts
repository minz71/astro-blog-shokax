import type { PromptMode } from "./types";

/**
 * 解說程度的顯示資訊（工具列、設定、歷史共用，順序即由淺到深）。
 *
 * JLPT 一般把 N5–N4 歸為初級、N3–N2 為中級、N1 為高級：「基礎」模式的 prompt
 * 本來就是寫給 N5–N4（每個助詞都解釋、は/が 等初級陷阱），「標準」是預設的中級深度。
 * 內部值（beginner / standard / advanced）沿用不改，已存的設定與歷史不必遷移。
 */
export const PROMPT_MODE_OPTIONS: {
  value: PromptMode;
  /** 工具列與歷史用的短標籤 */
  label: string;
  /** 設定下拉選單用的完整說明 */
  long: string;
  /** 滑過提示 */
  title: string;
}[] = [
  {
    value: "beginner",
    label: "基礎 N5–N4",
    long: "基礎（JLPT N5–N4）",
    title: "用字淺白、每個助詞都解釋、語法術語會先白話說明",
  },
  {
    value: "standard",
    label: "標準 N3–N2",
    long: "標準（JLPT N3–N2，預設）",
    title: "一般深度的解說",
  },
  {
    value: "advanced",
    label: "進階 N1+",
    long: "進階（JLPT N1 以上）",
    title: "略過基礎、聚焦語感／文體／近義辨析，可直接用日語語法術語",
  },
];

/** 歷史紀錄等處用的短標籤 */
export const modeLabel = (mode: PromptMode): string =>
  PROMPT_MODE_OPTIONS.find((o) => o.value === mode)?.label ?? "";

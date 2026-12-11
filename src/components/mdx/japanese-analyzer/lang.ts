// 輸出語言（釋義 / 翻譯 / 解說所用的語言）。UI 介面文字本身不隨此變動。

export interface LangOption {
  code: string;
  /** 選單顯示名稱 */
  label: string;
  /** 送進 prompt 的英文語言名（給 LLM 讀） */
  promptName: string;
}

export const LANG_OPTIONS: LangOption[] = [
  { code: "zh-Hant", label: "繁體中文", promptName: "Traditional Chinese (繁體中文)" },
  { code: "zh-Hans", label: "简体中文", promptName: "Simplified Chinese (简体中文)" },
  { code: "ja", label: "日本語", promptName: "Japanese (日本語)" },
  { code: "ko", label: "한국어", promptName: "Korean (한국어)" },
  { code: "en", label: "English", promptName: "English" },
];

/** 依瀏覽器語系推測預設輸出語言 */
export function detectLang(): string {
  if (typeof navigator === "undefined") return "en";
  const l = (navigator.language || "en").toLowerCase();
  if (l.startsWith("zh")) {
    return l.includes("tw") || l.includes("hk") || l.includes("mo") || l.includes("hant")
      ? "zh-Hant"
      : "zh-Hans";
  }
  const base = l.split("-")[0];
  return LANG_OPTIONS.some((o) => o.code === base) ? base : "en";
}

/** 取得送進 prompt 的英文語言名（找不到則回退 English） */
export function langPromptName(code: string): string {
  return LANG_OPTIONS.find((o) => o.code === code)?.promptName ?? "English";
}

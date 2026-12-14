// 日文解析工具 —— 共用型別定義

/** 單一供應商的憑證（OpenAI 相容） */
export interface ProviderCreds {
  /** OpenAI 相容端點 base URL，例如 https://openrouter.ai/api/v1（不含結尾斜線） */
  baseUrl: string;
  /** 使用者自帶的 API Key（僅存於瀏覽器，加密儲存） */
  apiKey: string;
  /** 模型名稱 */
  model: string;
}

/** TTS 供應商憑證（OpenAI 相容 /audio/speech） */
export interface TtsCreds extends ProviderCreds {
  /** 語音名稱，例如 alloy、nova */
  voice: string;
  /** 語音風格 / 語境指示（gpt-4o-mini-tts 的 instructions；空字串則不送出） */
  instructions: string;
}

/** 解說深度模式（只影響 prompt 前段，不動輸出 schema） */
export type PromptMode = "standard" | "beginner" | "advanced";

/** 可自訂 prompt 前段的三個目標（圖片直接解析沿用 parse） */
export type PromptTarget = "parse" | "detail" | "assistant";

/** 使用者自訂的 prompt 前段；空字串代表沿用該程度模式的預設 */
export type CustomPrompts = Record<PromptTarget, string>;

/** 圖片處理方式：轉成文字填入輸入框 / 直接輸出解析結果 */
export type ImageMode = "ocr" | "analyze";

/** 整體設定：三種用途各自獨立 + 輸出語言 */
export interface AnalyzerConfig {
  /** 文字：解析 / 翻譯 / 詳解 / 助教 */
  llm: ProviderCreds;
  /** 圖片 OCR（多模態）；未設定時退回 llm */
  ocr: ProviderCreds;
  /** 語音朗讀；未設定時退回瀏覽器 Web Speech API */
  tts: TtsCreds;
  /** 輸出語言（釋義、翻譯、解說使用的語言）代碼 */
  targetLang: string;
  /** AI 助教是否串流（逐字）輸出 */
  stream: boolean;
  /** 解析時每塊（每次 API 呼叫）的字數上限；見 segment.ts */
  chunkChars: number;
  /** 解說深度：基礎（N5–N4）/ 標準（N3–N2）/ 進階（N1） */
  promptMode: PromptMode;
  /** 自訂的 prompt 前段（固定的 JSON 契約後段不受影響） */
  customPrompts: CustomPrompts;
  /** 上傳／貼上圖片時的處理方式 */
  imageMode: ImageMode;
}

/** 顯示偏好：不進 AnalyzerConfig（由工具列直接切換，見 storage.ts 的說明） */
export interface ViewPrefs {
  /** 詞塊卡片 / 行文排版 */
  view: "chip" | "flow";
  /** 是否標假名 */
  showFurigana: boolean;
  /** 是否在詞塊下方顯示羅馬音 */
  showRomaji: boolean;
  /** 是否顯示釋義 */
  showGloss: boolean;
}

/** 句子切分後的「學習者單位」（詞塊，非最小語素） */
export interface Token {
  /** 表層形（原文照抄） */
  word: string;
  /** 平假名讀音 */
  reading: string;
  /** 羅馬音 */
  romaji: string;
  /** 辭書形（原形）；未活用時等同 word */
  base: string;
  /** 詞性（輸出語言） */
  pos: string;
  /** 語境對應的釋義（輸出語言）；完整版，放在滑過提示與詳解 */
  meaning: string;
  /** 卡片上的極簡核心義（2–5 字）；舊快取／歷史沒有此欄，為空時由 meaning 推出 */
  gloss: string;
}

/** 語素（點詞後的深層拆解，即評論者說的第二層） */
export interface Morpheme {
  surface: string;
  reading: string;
  /** 在此詞中的角色（輸出語言） */
  role: string;
}

/** 點詞後的詳細解說 */
export interface WordDetail {
  word: string;
  reading: string;
  romaji: string;
  base: string;
  pos: string;
  meaning: string;
  /** 在此句中的語法角色、用法、易混淆處（輸出語言） */
  explanation: string;
  /** 活用／構詞推導鏈：辭書形 → … → 表層形，每步一句（輸出語言）；未活用則為空 */
  derivation: string[];
  /** 深層語素拆解 */
  morphemes: Morpheme[];
  examples: { jp: string; translation: string }[];
}

/** 子句／片語括號（連體修飾等），標明角色與修飾對象 */
export interface Bracket {
  /** 括起的原文片段 */
  text: string;
  /** 在句中的角色（輸出語言），例如「連體修飾子句」「主題」「原因子句」 */
  role: string;
  /** 修飾／依附的對象（若有） */
  modifies?: string;
}

/** 整組辨識的固定句型 */
export interface GrammarPoint {
  /** 句型形式，例如「〜のは〜からだ」 */
  form: string;
  /** 意義／功能（輸出語言） */
  meaning: string;
  /** 用法補充（輸出語言，選填） */
  note?: string;
}

export type SourceNoteKind = "typo" | "unnatural" | "omission";

/** 原文可能的問題提示（一律以不確定語氣呈現） */
export interface SourceNote {
  /** 有疑慮的片段，或被省略的成分 */
  span: string;
  kind: SourceNoteKind;
  /** 說明（輸出語言，語氣保守） */
  message: string;
  /** 建議寫法（選填） */
  suggestion?: string;
}

/** 一段的句法結構層 */
export interface SentenceStructure {
  brackets: Bracket[];
  grammarPoints: GrammarPoint[];
  notes: SourceNote[];
}

/** 單一句子的分析（斷句由 LLM 依語意/標點判斷，可跨行） */
export interface SentenceAnalysis {
  /** 這句的原文（照抄，可能含換行） */
  source: string;
  translation: string;
  tokens: Token[];
  structure: SentenceStructure;
}

/** 一個 chunk（最多 5 塊/篇）一次呼叫回傳的多個句子 */
export interface ChunkResult {
  sentences: SentenceAnalysis[];
}

export type ChatRole = "system" | "user" | "assistant";

export interface ChatMessage {
  role: ChatRole;
  content: string;
}

export type ToastType = "info" | "success" | "error" | "warn";

export interface ToastItem {
  id: number;
  msg: string;
  type: ToastType;
  visible: boolean;
}

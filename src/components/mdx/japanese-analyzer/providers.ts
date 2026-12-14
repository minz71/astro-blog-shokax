// 服務商預設與憑證的退回邏輯（純函式，有單元測試）
import type { ProviderCreds } from "./types";
import { normalizeBaseUrl } from "./apiClient";

export interface ProviderPreset {
  id: string;
  label: string;
  /** OpenAI 相容端點 */
  baseUrl: string;
  /** 模型欄的範例（只當 placeholder，不會自動填入） */
  modelHint: string;
}

/**
 * 常見服務商的 OpenAI 相容端點。快速填入只改端點，不碰金鑰與已填的模型。
 * 這幾家都允許瀏覽器直接跨來源呼叫（CORS），純前端工具才用得了。
 */
export const PROVIDER_PRESETS: ProviderPreset[] = [
  {
    id: "openai",
    label: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    modelHint: "例如 gpt-4.1-mini",
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    modelHint: "例如 google/gemini-2.5-flash",
  },
  {
    id: "gemini",
    label: "Gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    modelHint: "例如 gemini-2.5-flash",
  },
];

/** 目前端點對應哪個預設（比對時忽略結尾斜線與大小寫） */
export function matchPreset(baseUrl: string): ProviderPreset | undefined {
  const u = normalizeBaseUrl(baseUrl).toLowerCase();
  if (!u) return undefined;
  return PROVIDER_PRESETS.find((p) => p.baseUrl.toLowerCase() === u);
}

/**
 * 圖片（OCR／圖片解析）實際使用的憑證：
 * 有填圖片專用端點就用它的端點＋金鑰，否則沿用文字設定；模型優先用圖片的。
 * 端點與金鑰綁在一起退回，避免拿 A 家的金鑰打 B 家的端點。
 */
export function resolveOcrCreds(llm: ProviderCreds, ocr: ProviderCreds): ProviderCreds {
  const own = !!ocr.baseUrl.trim();
  return {
    baseUrl: own ? ocr.baseUrl : llm.baseUrl,
    apiKey: own ? ocr.apiKey : llm.apiKey,
    model: ocr.model.trim() || llm.model,
  };
}

/** 三個欄位都有值才算可用 */
export const credsReady = (c: ProviderCreds): boolean =>
  !!(c.baseUrl.trim() && c.apiKey.trim() && c.model.trim());

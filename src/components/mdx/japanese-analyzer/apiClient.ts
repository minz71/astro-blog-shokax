// OpenAI 相容 API 客戶端（純前端直連）。
// 只依賴 /chat/completions；圖片 OCR 透過多模態 message 完成。

import type { ProviderCreds } from "./types";
import { record, str } from "./normalize";

export type ApiErrorKind = "config" | "network" | "auth" | "http" | "parse";

export class ApiError extends Error {
  kind: ApiErrorKind;
  status?: number;
  constructor(kind: ApiErrorKind, message: string, status?: number) {
    super(message);
    this.name = "ApiError";
    this.kind = kind;
    this.status = status;
  }
}

/** 訊息內容：純文字或多模態片段（供 OCR 傳圖用） */
export type ContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };

export interface ReqMessage {
  role: "system" | "user" | "assistant";
  content: string | ContentPart[];
}

interface ChatOptions {
  jsonMode?: boolean;
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
}

export function normalizeBaseUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, "");
}

function assertCreds(creds: ProviderCreds, label: string): void {
  if (!creds.apiKey.trim()) {
    throw new ApiError("config", `尚未設定${label} API Key，請先點右上角「設定」填入你的金鑰。`);
  }
  if (!normalizeBaseUrl(creds.baseUrl)) {
    throw new ApiError("config", `尚未設定${label} API 端點（Base URL），請在「設定」中填入。`);
  }
  if (!creds.model.trim()) {
    throw new ApiError("config", `尚未設定${label}模型名稱，請在「設定」中填入。`);
  }
}

async function requestChat(
  creds: ProviderCreds,
  messages: ReqMessage[],
  opts: ChatOptions & { stream: boolean; label: string },
): Promise<Response> {
  assertCreds(creds, opts.label);
  const url = `${normalizeBaseUrl(creds.baseUrl)}/chat/completions`;
  const body: Record<string, unknown> = {
    model: creds.model.trim(),
    messages,
    temperature: opts.temperature ?? 0.2,
    stream: opts.stream,
  };
  if (opts.jsonMode) body.response_format = { type: "json_object" };
  if (opts.maxTokens) body.max_tokens = opts.maxTokens;

  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${creds.apiKey.trim()}`,
      },
      body: JSON.stringify(body),
      signal: opts.signal,
    });
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") throw e;
    throw new ApiError(
      "network",
      "無法連線到 API 端點。多半是該端點不允許瀏覽器跨來源（CORS）呼叫，或網址錯誤／無網路。" +
        "請改用支援 CORS 的 OpenAI 相容端點（例如 OpenRouter、或自架有開 CORS 的中轉）。",
    );
  }

  if (!res.ok) {
    let detail = "";
    try {
      const msg = str(record(record(await res.clone().json()).error).message);
      detail = msg ? `：${msg}` : "";
    } catch {
      try {
        detail = `：${(await res.clone().text()).slice(0, 200)}`;
      } catch {
        /* ignore */
      }
    }
    if (res.status === 401 || res.status === 403) {
      throw new ApiError("auth", `金鑰驗證失敗（${res.status}）${detail}`, res.status);
    }
    throw new ApiError("http", `API 回應錯誤（${res.status}）${detail}`, res.status);
  }
  return res;
}

/** 取 choices[0] 的 message（非串流）或 delta（串流）內容；結構不符就回空字串 */
function choiceContent(data: unknown, field: "message" | "delta"): string {
  const choices = record(data).choices;
  const first: unknown = Array.isArray(choices) ? choices[0] : undefined;
  return str(record(record(first)[field]).content);
}

/** 非串流：回傳整段內容字串 */
export async function chat(
  creds: ProviderCreds,
  messages: ReqMessage[],
  opts: ChatOptions & { label?: string } = {},
): Promise<string> {
  const res = await requestChat(creds, messages, {
    ...opts,
    stream: false,
    label: opts.label ?? "",
  });
  let data: unknown;
  try {
    data = await res.json();
  } catch {
    throw new ApiError("parse", "無法解析 API 回應（非合法 JSON）。");
  }
  return choiceContent(data, "message");
}

/** 串流：逐段 yield 內容 delta（SSE） */
export async function* chatStream(
  creds: ProviderCreds,
  messages: ReqMessage[],
  opts: ChatOptions & { label?: string } = {},
): AsyncGenerator<string> {
  const res = await requestChat(creds, messages, {
    ...opts,
    stream: true,
    label: opts.label ?? "",
  });
  if (!res.body) {
    const text = choiceContent(await res.json(), "message");
    if (text) yield text;
    return;
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  while (true) {
    // 串流必須逐塊循序讀取，無法平行化
    // eslint-disable-next-line no-await-in-loop
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    const lines = buf.split("\n");
    buf = lines.pop() ?? "";
    for (const line of lines) {
      const t = line.trim();
      if (!t.startsWith("data:")) continue;
      const payload = t.slice(5).trim();
      if (payload === "[DONE]") return;
      try {
        const delta = choiceContent(JSON.parse(payload), "delta");
        if (delta) yield delta;
      } catch {
        /* 忽略非資料行 / 心跳 */
      }
    }
  }
}

/**
 * 防禦性 JSON 擷取：LLM 常回傳被 ```json 包住或前後帶說明文字的內容。
 * 依序嘗試：整段 parse → 程式碼柵欄內 → 第一個 { 到最後一個 }。
 */
export function extractJson(text: string): unknown {
  const raw = text.trim();
  const attempts: string[] = [raw];

  const fence = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence?.[1]) attempts.push(fence[1].trim());

  const first = raw.indexOf("{");
  const last = raw.lastIndexOf("}");
  if (first !== -1 && last > first) attempts.push(raw.slice(first, last + 1));

  for (const candidate of attempts) {
    try {
      return JSON.parse(candidate);
    } catch {
      /* try next */
    }
  }
  throw new ApiError("parse", "模型回傳的內容不是合法 JSON，無法解析。");
}

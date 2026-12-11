// 設定與 API Key 的本機儲存（v2：三組供應商）。
//
// 安全模型（誠實說明）：純前端 BYOK，金鑰必須在瀏覽器端解密才能使用，無法達到
// 伺服器級機密性。這裡以 Web Crypto (AES-GCM) 用裝置隨機密鑰加密後存入 localStorage，
// 避免金鑰以明文躺在 DevTools / localStorage 被隨手看到。三把金鑰打包成一個加密 blob；
// 其餘非機密設定（baseUrl / model / voice / instructions / 語言）以明文儲存。
// 金鑰只會直接送往使用者設定的端點，永不經過本站伺服器。

import type { AnalyzerConfig, ImageMode, PromptMode, ViewPrefs } from "./types";
import { detectLang } from "./lang";
import { bool, record, str } from "./normalize";
import { CHUNK_CHARS_DEFAULT, clampChunkChars } from "./segment";

const SETTINGS_KEY = "ja_analyzer_settings_v2";
const KEYS_BLOB = "ja_analyzer_keys_v2";
const DEVICE_SECRET = "ja_analyzer_ds_v2";
const VIEW_KEY = "ja_analyzer_view_v1";

const hasWindow = (): boolean => typeof window !== "undefined" && !!window.localStorage;

interface Keys {
  llm: string;
  ocr: string;
  tts: string;
}

export function defaultConfig(): AnalyzerConfig {
  return {
    llm: { baseUrl: "", apiKey: "", model: "" },
    ocr: { baseUrl: "", apiKey: "", model: "" },
    tts: { baseUrl: "", apiKey: "", model: "", voice: "", instructions: "" },
    targetLang: detectLang(),
    stream: true,
    chunkChars: CHUNK_CHARS_DEFAULT,
    promptMode: "standard",
    customPrompts: { parse: "", detail: "", assistant: "" },
    imageMode: "ocr",
  };
}

const PROMPT_MODES: readonly PromptMode[] = ["standard", "beginner", "advanced"];
const IMAGE_MODES: readonly ImageMode[] = ["ocr", "analyze"];

/** 收窄成列舉之一；認不出來就用 fallback（避免舊資料或手改 localStorage 打壞設定） */
const oneOf = <T extends string>(allowed: readonly T[], v: unknown, fallback: T): T =>
  allowed.find((a) => a === v) ?? fallback;

/* ───────── 明文設定（不含金鑰） ───────── */

/** 讀取設定（金鑰欄位一律為空，需再以 loadKeys 填入） */
export function loadSettings(): AnalyzerConfig {
  const cfg = defaultConfig();
  if (!hasWindow()) return cfg;
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return cfg;
    const p = record(JSON.parse(raw));
    const llm = record(p.llm);
    const ocr = record(p.ocr);
    const tts = record(p.tts);
    const custom = record(p.customPrompts);
    return {
      llm: { baseUrl: str(llm.baseUrl), apiKey: "", model: str(llm.model) },
      ocr: { baseUrl: str(ocr.baseUrl), apiKey: "", model: str(ocr.model) },
      tts: {
        baseUrl: str(tts.baseUrl),
        apiKey: "",
        model: str(tts.model),
        voice: str(tts.voice),
        instructions: str(tts.instructions),
      },
      targetLang: str(p.targetLang) || cfg.targetLang,
      stream: bool(p.stream, true),
      chunkChars: clampChunkChars(p.chunkChars),
      promptMode: oneOf(PROMPT_MODES, p.promptMode, "standard"),
      customPrompts: {
        parse: str(custom.parse),
        detail: str(custom.detail),
        assistant: str(custom.assistant),
      },
      imageMode: oneOf(IMAGE_MODES, p.imageMode, "ocr"),
    };
  } catch {
    return cfg;
  }
}

export function saveSettings(cfg: AnalyzerConfig): void {
  if (!hasWindow()) return;
  const stripped = {
    llm: { baseUrl: cfg.llm.baseUrl.trim(), model: cfg.llm.model.trim() },
    ocr: { baseUrl: cfg.ocr.baseUrl.trim(), model: cfg.ocr.model.trim() },
    tts: {
      baseUrl: cfg.tts.baseUrl.trim(),
      model: cfg.tts.model.trim(),
      voice: cfg.tts.voice.trim(),
      instructions: cfg.tts.instructions.trim(),
    },
    targetLang: cfg.targetLang,
    stream: cfg.stream,
    chunkChars: clampChunkChars(cfg.chunkChars),
    promptMode: cfg.promptMode,
    customPrompts: {
      parse: cfg.customPrompts.parse.trim(),
      detail: cfg.customPrompts.detail.trim(),
      assistant: cfg.customPrompts.assistant.trim(),
    },
    imageMode: cfg.imageMode,
  };
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(stripped));
}

/* ───────── 顯示偏好（獨立一支 key） ─────────
   刻意不放進 AnalyzerConfig：這些是由工具列（設定 modal 之外）切換的，
   而 SettingsModal 的 cloneConfig 是逐欄手寫的，放進去會在存檔時被打回預設。 */

export function defaultViewPrefs(): ViewPrefs {
  // 羅馬音預設關閉：已有假名時多半用不到，需要時再從工具列打開
  return { view: "chip", showFurigana: true, showRomaji: false, showGloss: true };
}

export function loadViewPrefs(): ViewPrefs {
  const d = defaultViewPrefs();
  if (!hasWindow()) return d;
  try {
    const raw = localStorage.getItem(VIEW_KEY);
    if (!raw) return d;
    const p = record(JSON.parse(raw));
    return {
      view: p.view === "flow" ? "flow" : "chip",
      showFurigana: bool(p.showFurigana, d.showFurigana),
      showRomaji: bool(p.showRomaji, d.showRomaji),
      showGloss: bool(p.showGloss, d.showGloss),
    };
  } catch {
    return d;
  }
}

export function saveViewPrefs(prefs: ViewPrefs): void {
  if (!hasWindow()) return;
  localStorage.setItem(VIEW_KEY, JSON.stringify(prefs));
}

/* ───────── 是否在本機保存解析紀錄（快取＋歷史，存在 IndexedDB，見 historyStore.ts） ───────── */

const HISTORY_PREF_KEY = "ja_analyzer_history_v1";

/** 預設開啟；只有使用者明確關掉才是 false */
export function loadHistoryEnabled(): boolean {
  if (!hasWindow()) return true;
  return localStorage.getItem(HISTORY_PREF_KEY) !== "off";
}

export function saveHistoryEnabled(on: boolean): void {
  if (!hasWindow()) return;
  localStorage.setItem(HISTORY_PREF_KEY, on ? "on" : "off");
}

/* ───────── 三把金鑰（AES-GCM 加密） ───────── */

function toB64(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

function fromB64(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function getCryptoKey(): Promise<CryptoKey> {
  let ds = localStorage.getItem(DEVICE_SECRET);
  if (!ds) {
    ds = toB64(crypto.getRandomValues(new Uint8Array(32)));
    localStorage.setItem(DEVICE_SECRET, ds);
  }
  const baseKey = await crypto.subtle.importKey("raw", fromB64(ds), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: new TextEncoder().encode("ja-analyzer:v2"),
      iterations: 100_000,
      hash: "SHA-256",
    },
    baseKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

async function encryptSecret(plain: string): Promise<string> {
  const key = await getCryptoKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    new TextEncoder().encode(plain),
  );
  const packed = new Uint8Array(iv.length + ct.byteLength);
  packed.set(iv, 0);
  packed.set(new Uint8Array(ct), iv.length);
  return toB64(packed);
}

async function decryptSecret(blob: string): Promise<string> {
  const key = await getCryptoKey();
  const packed = fromB64(blob);
  const iv = packed.slice(0, 12);
  const ct = packed.slice(12);
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, ct);
  return new TextDecoder().decode(pt);
}

export async function loadKeys(): Promise<Keys> {
  const empty: Keys = { llm: "", ocr: "", tts: "" };
  if (!hasWindow()) return empty;
  const blob = localStorage.getItem(KEYS_BLOB);
  if (!blob) return empty;
  try {
    const parsed = record(JSON.parse(await decryptSecret(blob)));
    return { llm: str(parsed.llm), ocr: str(parsed.ocr), tts: str(parsed.tts) };
  } catch {
    localStorage.removeItem(KEYS_BLOB);
    return empty;
  }
}

export async function saveKeys(keys: Keys): Promise<void> {
  if (!hasWindow()) return;
  const anySet = keys.llm.trim() || keys.ocr.trim() || keys.tts.trim();
  if (!anySet) {
    localStorage.removeItem(KEYS_BLOB);
    return;
  }
  localStorage.setItem(
    KEYS_BLOB,
    await encryptSecret(
      JSON.stringify({ llm: keys.llm.trim(), ocr: keys.ocr.trim(), tts: keys.tts.trim() }),
    ),
  );
}

export function clearKeys(): void {
  if (!hasWindow()) return;
  localStorage.removeItem(KEYS_BLOB);
}

/* ───────── 一次載入（設定 + 金鑰合併） ───────── */

export async function loadAll(): Promise<AnalyzerConfig> {
  const cfg = loadSettings();
  const keys = await loadKeys();
  cfg.llm.apiKey = keys.llm;
  cfg.ocr.apiKey = keys.ocr;
  cfg.tts.apiKey = keys.tts;
  return cfg;
}

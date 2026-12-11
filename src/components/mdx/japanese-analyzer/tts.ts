// 文字轉語音：
//  - 若使用者設定了 OpenAI 相容 TTS（baseUrl + key + model），走 /audio/speech，
//    可帶 voice 與 instructions（語境/風格）。
//  - 否則退回瀏覽器內建 Web Speech API（零金鑰、零成本）。

import type { TtsCreds } from "./types";
import { ApiError, normalizeBaseUrl } from "./apiClient";

/* ───────── Web Speech API（預設後備） ───────── */

export function webSpeechSupported(): boolean {
  return typeof window !== "undefined" && "speechSynthesis" in window;
}

let cachedJaVoice: SpeechSynthesisVoice | null = null;

function pickJaVoice(): SpeechSynthesisVoice | null {
  if (cachedJaVoice) return cachedJaVoice;
  const voices = window.speechSynthesis.getVoices();
  cachedJaVoice =
    voices.find((v) => v.lang === "ja-JP") ??
    voices.find((v) => v.lang.toLowerCase().startsWith("ja")) ??
    null;
  return cachedJaVoice;
}

export function warmUpVoices(): void {
  if (!webSpeechSupported()) return;
  window.speechSynthesis.getVoices();
  window.speechSynthesis.onvoiceschanged = () => {
    cachedJaVoice = null;
    pickJaVoice();
  };
}

function speakWebSpeech(text: string, rate = 1): boolean {
  if (!webSpeechSupported() || !text.trim()) return false;
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = "ja-JP";
  u.rate = rate;
  const voice = pickJaVoice();
  if (voice) u.voice = voice;
  window.speechSynthesis.speak(u);
  return true;
}

/* ───────── OpenAI 相容 /audio/speech ───────── */

export function ttsConfigured(creds: TtsCreds): boolean {
  return !!(creds.baseUrl.trim() && creds.apiKey.trim() && creds.model.trim());
}

let currentAudio: HTMLAudioElement | null = null;

async function speakOpenAI(creds: TtsCreds, text: string): Promise<void> {
  const url = `${normalizeBaseUrl(creds.baseUrl)}/audio/speech`;
  const body: Record<string, unknown> = {
    model: creds.model.trim(),
    input: text,
    voice: creds.voice.trim() || "alloy",
    response_format: "mp3",
  };
  // 語境指示只在非空時送出（非 OpenAI 端點可能不認得此欄位）
  if (creds.instructions.trim()) body.instructions = creds.instructions.trim();

  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${creds.apiKey.trim()}`,
      },
      body: JSON.stringify(body),
    });
  } catch {
    throw new ApiError(
      "network",
      "無法連線到 TTS 端點（可能未開放 CORS 或網址錯誤）。將改用瀏覽器內建語音。",
    );
  }
  if (!res.ok) {
    let detail = "";
    try {
      detail = `：${(await res.clone().text()).slice(0, 160)}`;
    } catch {
      /* ignore */
    }
    throw new ApiError("http", `TTS 回應錯誤（${res.status}）${detail}`, res.status);
  }
  const buf = await res.arrayBuffer();
  const blob = new Blob([buf], { type: "audio/mpeg" });
  const objUrl = URL.createObjectURL(blob);
  stopSpeaking();
  const audio = new Audio(objUrl);
  currentAudio = audio;
  audio.addEventListener("ended", () => URL.revokeObjectURL(objUrl));
  await audio.play();
}

export function stopSpeaking(): void {
  if (webSpeechSupported()) window.speechSynthesis.cancel();
  if (currentAudio) {
    currentAudio.pause();
    currentAudio = null;
  }
}

/**
 * 朗讀日文。優先使用設定的 OpenAI 相容 TTS，失敗則自動退回 Web Speech。
 * 回傳最終使用的方式或錯誤資訊，交由呼叫端提示。
 */
export async function speak(
  creds: TtsCreds,
  text: string,
): Promise<{ ok: boolean; usedFallback: boolean; message?: string }> {
  if (!text.trim()) return { ok: false, usedFallback: false, message: "沒有可朗讀的文字" };

  if (ttsConfigured(creds)) {
    try {
      await speakOpenAI(creds, text);
      return { ok: true, usedFallback: false };
    } catch (e) {
      const msg = e instanceof ApiError ? e.message : "TTS 失敗，改用瀏覽器語音";
      if (speakWebSpeech(text)) return { ok: true, usedFallback: true, message: msg };
      return { ok: false, usedFallback: true, message: msg };
    }
  }

  if (speakWebSpeech(text)) return { ok: true, usedFallback: false };
  return {
    ok: false,
    usedFallback: false,
    message: webSpeechSupported() ? "沒有可用的日文語音" : "此瀏覽器不支援語音朗讀",
  };
}

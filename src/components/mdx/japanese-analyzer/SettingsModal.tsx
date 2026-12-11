/** @jsxImportSource react */
import { useState, useEffect, type FC, type ChangeEvent } from "react";
import type {
  AnalyzerConfig,
  CustomPrompts,
  ImageMode,
  PromptTarget,
  ProviderCreds,
} from "./types";
import { LANG_OPTIONS, langPromptName } from "./lang";
import { defaultPrelude } from "./prompts";
import { IconX, IconInfo } from "./icons";
import { Disclosure } from "./Collapse";
import { PROMPT_MODE_OPTIONS } from "./modes";
import { CHUNK_CHARS_DEFAULT, CHUNK_CHARS_MAX, CHUNK_CHARS_MIN, clampChunkChars } from "./segment";
import { useEscape } from "./useModal";

interface Props {
  config: AnalyzerConfig;
  onSave: (cfg: AnalyzerConfig) => void;
  onClearKeys: () => void;
  /** 正在播關閉動畫 */
  closing: boolean;
  onClose: () => void;
}

// ⚠️ 逐欄手寫，不是 spread：AnalyzerConfig 新增欄位時這裡也要補，
// 否則使用者按「儲存」會把沒 clone 到的欄位打回預設。
function cloneConfig(c: AnalyzerConfig): AnalyzerConfig {
  return {
    llm: { ...c.llm },
    ocr: { ...c.ocr },
    tts: { ...c.tts },
    targetLang: c.targetLang,
    stream: c.stream,
    chunkChars: c.chunkChars,
    promptMode: c.promptMode,
    customPrompts: { ...c.customPrompts },
    imageMode: c.imageMode,
  };
}

const IMAGE_MODE_OPTIONS: { value: ImageMode; label: string; hint: string }[] = [
  {
    value: "ocr",
    label: "轉成文字填入輸入框",
    hint: "只做辨識，文字進輸入框後由你按「解析」，可先確認或修改。",
  },
  {
    value: "analyze",
    label: "直接輸出解析結果",
    hint: "一次呼叫就出結果，同時把辨識到的原文回填輸入框；模型需同時具備視覺與結構化 JSON 輸出能力。",
  },
];

const PROMPT_TARGETS = ["parse", "detail", "assistant"] as const;

const PROMPT_FIELDS: { target: PromptTarget; label: string; hint: string }[] = [
  {
    target: "parse",
    label: "解析（斷詞／句構／翻譯）",
    hint: "此內容同時套用於「圖片直接輸出解析結果」。",
  },
  { target: "detail", label: "點詞詳解", hint: "點任一詞展開的活用推導與用法解說。" },
  { target: "assistant", label: "AI 助教", hint: "右側對話面板的人格與回答風格。" },
];

export const SettingsModal: FC<Props> = ({ config, onSave, onClearKeys, closing, onClose }) => {
  useEscape(!closing, onClose);
  const [cfg, setCfg] = useState<AnalyzerConfig>(() => cloneConfig(config));
  const [showKeys, setShowKeys] = useState(false);

  const keyType = showKeys ? "text" : "password";

  const setProvider =
    (section: "llm" | "ocr" | "tts", key: keyof ProviderCreds) =>
    (e: ChangeEvent<HTMLInputElement>) =>
      setCfg((c) => ({ ...c, [section]: { ...c[section], [key]: e.target.value } }));

  const setTtsExtra = (key: "voice" | "instructions") => (e: ChangeEvent<HTMLInputElement>) =>
    setCfg((c) => ({ ...c, tts: { ...c.tts, [key]: e.target.value } }));

  const clearKeys = () => {
    onClearKeys();
    setCfg((c) => ({
      ...c,
      llm: { ...c.llm, apiKey: "" },
      ocr: { ...c.ocr, apiKey: "" },
      tts: { ...c.tts, apiKey: "" },
    }));
  };

  const lang = langPromptName(cfg.targetLang);

  // textarea 走本地草稿，而不是每次 render 都從 custom||預設 推導出來 ——
  // 否則使用者一全選刪除，值就會瞬間彈回預設，等於無法清空。
  const [drafts, setDrafts] = useState<CustomPrompts>(() => {
    const l = langPromptName(config.targetLang);
    const seed = (t: PromptTarget) =>
      config.customPrompts[t] || defaultPrelude(t, l, config.promptMode);
    return { parse: seed("parse"), detail: seed("detail"), assistant: seed("assistant") };
  });

  // 切換程度／輸出語言時，只重新填入「沒有自訂」的那幾格
  useEffect(() => {
    setDrafts((d) => {
      const next = { ...d };
      for (const t of PROMPT_TARGETS) {
        if (!cfg.customPrompts[t].trim()) next[t] = defaultPrelude(t, lang, cfg.promptMode);
      }
      return next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 只在程度/語言變動時重新填入
  }, [cfg.promptMode, cfg.targetLang]);

  const setPrompt = (target: PromptTarget, value: string) => {
    setDrafts((d) => ({ ...d, [target]: value }));
    setCfg((c) => ({ ...c, customPrompts: { ...c.customPrompts, [target]: value } }));
  };

  /** 內容與目前程度的預設前段相同（或空白）就不算自訂 —— 所以「清空」等於「還原」 */
  const isCustom = (target: PromptTarget): boolean => {
    const v = cfg.customPrompts[target].trim();
    return !!v && v !== defaultPrelude(target, lang, cfg.promptMode).trim();
  };

  /** 還原：清掉自訂，並把 textarea 填回目前程度的預設前段 */
  const resetPrompt = (target: PromptTarget) => {
    setCfg((c) => ({ ...c, customPrompts: { ...c.customPrompts, [target]: "" } }));
    setDrafts((d) => ({ ...d, [target]: defaultPrelude(target, lang, cfg.promptMode) }));
  };

  /** 存檔前把「其實等於預設」的內容正規化成空字串，避免預設前段被凍結成快照 */
  const save = () => {
    const normalized: CustomPrompts = { parse: "", detail: "", assistant: "" };
    for (const t of PROMPT_TARGETS) normalized[t] = isCustom(t) ? cfg.customPrompts[t] : "";
    onSave({ ...cfg, chunkChars: clampChunkChars(cfg.chunkChars), customPrompts: normalized });
  };

  // 自訂內容整段取代了含程度區塊的前段，所以「解說程度」對已自訂的項目不再有作用
  const customizedTargets = PROMPT_TARGETS.filter(isCustom);

  const providerFields = (section: "llm" | "ocr" | "tts", modelHint?: string) => (
    <>
      <label className="ja-field">
        <span className="ja-field-label">API 端點（Base URL）</span>
        <input
          className="ja-input"
          type="text"
          value={cfg[section].baseUrl}
          onChange={setProvider(section, "baseUrl")}
          placeholder="例如 https://openrouter.ai/api/v1"
          spellCheck={false}
          autoComplete="off"
        />
      </label>
      <label className="ja-field">
        <span className="ja-field-label ja-field-label--row">
          API Key
          {/* 金鑰存放方式收在這裡的提示，不另外寫成一段說明 */}
          <span className="ja-tip">
            <button
              type="button"
              className="ja-tip-btn"
              aria-label="金鑰存在哪裡"
              aria-describedby={`ja-key-tip-${section}`}
            >
              <IconInfo />
            </button>
            <span className="ja-tip-body" role="tooltip" id={`ja-key-tip-${section}`}>
              金鑰只存在你這台裝置的瀏覽器（AES-GCM 加密後放進
              localStorage），只會直接送往你設定的端點，不經過本站伺服器。純前端工具做不到伺服器級保密：能在本網域執行
              JavaScript 的程式理論上都拿得到解密後的金鑰。在共用電腦上用完，請按「刪除所有金鑰」。
            </span>
          </span>
        </span>
        <input
          className="ja-input"
          type={keyType}
          value={cfg[section].apiKey}
          onChange={setProvider(section, "apiKey")}
          aria-describedby={`ja-key-tip-${section}`}
          placeholder="sk-..."
          spellCheck={false}
          autoComplete="off"
        />
      </label>
      <label className="ja-field">
        <span className="ja-field-label">模型</span>
        <input
          className="ja-input"
          type="text"
          value={cfg[section].model}
          onChange={setProvider(section, "model")}
          placeholder={modelHint ?? "例如 gpt-4o-mini"}
          spellCheck={false}
          autoComplete="off"
        />
      </label>
    </>
  );

  return (
    <div
      className={`ja-modal-overlay${closing ? " ja-modal-overlay--closing" : ""}`}
      onClick={onClose}
    >
      <div
        className="ja-modal"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
      >
        <div className="ja-modal-head">
          <h3 className="ja-modal-title">設定</h3>
          <button className="ja-icon-btn" onClick={onClose} aria-label="關閉">
            <IconX />
          </button>
        </div>

        <div className="ja-modal-body">
          <label className="ja-field">
            <span className="ja-field-label">輸出語言（釋義／翻譯／解說）</span>
            <select
              className="ja-input ja-select"
              value={cfg.targetLang}
              onChange={(e) => setCfg((c) => ({ ...c, targetLang: e.target.value }))}
            >
              {LANG_OPTIONS.map((o) => (
                <option key={o.code} value={o.code}>
                  {o.label}
                </option>
              ))}
            </select>
            <span className="ja-field-hint">
              預設依你的瀏覽器語系；只影響輸出內容，不影響介面文字。
            </span>
          </label>

          <label className="ja-checkline">
            <input
              type="checkbox"
              checked={cfg.stream}
              onChange={(e) => setCfg((c) => ({ ...c, stream: e.target.checked }))}
            />
            <span>串流輸出（解析／翻譯／詳解／助教）</span>
          </label>

          <label className="ja-field">
            <span className="ja-field-label">每次解析的字數上限</span>
            <input
              className="ja-input ja-input--num"
              type="number"
              inputMode="numeric"
              min={CHUNK_CHARS_MIN}
              max={CHUNK_CHARS_MAX}
              step={50}
              value={Number.isFinite(cfg.chunkChars) ? cfg.chunkChars : ""}
              onChange={(e) => setCfg((c) => ({ ...c, chunkChars: e.target.valueAsNumber }))}
              // 離開欄位時夾回合法範圍，讓使用者看到實際會用的值
              onBlur={() => setCfg((c) => ({ ...c, chunkChars: clampChunkChars(c.chunkChars) }))}
            />
            <span className="ja-field-hint">
              長文會依句子切成每塊不超過這個字數，一塊呼叫一次 API。預設 {CHUNK_CHARS_DEFAULT}{" "}
              字。模型要為每個詞輸出讀音、詞性與釋義，輸出量約是原文的 20–30
              倍；調太大容易超過模型的輸出上限，整塊解析失敗。範圍 {CHUNK_CHARS_MIN}–
              {CHUNK_CHARS_MAX}。
            </span>
          </label>

          <label className="ja-checkline">
            <input
              type="checkbox"
              checked={showKeys}
              onChange={(e) => setShowKeys(e.target.checked)}
            />
            <span>顯示金鑰</span>
          </label>

          <Disclosure
            className="ja-section"
            summaryClassName="ja-section-summary"
            bodyClassName="ja-section-body"
            summary="文字（解析 / 翻譯 / 詳解 / 助教）"
            defaultOpen
          >
            {providerFields("llm")}
          </Disclosure>

          <Disclosure
            className="ja-section"
            summaryClassName="ja-section-summary"
            bodyClassName="ja-section-body"
            summary="Prompt 與解說程度"
          >
            <label className="ja-field">
              <span className="ja-field-label">解說程度</span>
              <select
                className="ja-input ja-select"
                value={cfg.promptMode}
                onChange={(e) => {
                  const picked = PROMPT_MODE_OPTIONS.find((o) => o.value === e.target.value);
                  if (picked) setCfg((c) => ({ ...c, promptMode: picked.value }));
                }}
              >
                {PROMPT_MODE_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.long}
                  </option>
                ))}
              </select>
              <span className="ja-field-hint">
                只調整解說的深淺與用語（工具列也能切換），不影響輸出格式。
                {customizedTargets.length ? (
                  <>
                    {" "}
                    <strong>
                      目前有 {customizedTargets.length} 段 prompt 已自訂，程度只影響其餘未自訂的項目
                    </strong>
                    （自訂內容已整段取代含程度指示的前段；按該格的「還原」即可讓程度重新生效）。
                  </>
                ) : null}
              </span>
            </label>

            <p className="ja-field-hint">
              下面三段是各功能 prompt 的<strong>前段</strong>，可以整段改寫。 UI 依賴的{" "}
              <strong>JSON 輸出格式會固定接在你的內容之後</strong>，改不到、也不會把畫面弄壞。
              清空或按「還原」即回到目前程度的預設內容。
            </p>

            {PROMPT_FIELDS.map((f) => {
              const customized = isCustom(f.target);
              return (
                <div className="ja-field" key={f.target}>
                  <span className="ja-field-label ja-field-label--row">
                    {f.label}
                    {customized ? <span className="ja-tag">已自訂</span> : null}
                    <button
                      className="ja-link-btn"
                      type="button"
                      onClick={() => resetPrompt(f.target)}
                      disabled={!customized}
                    >
                      還原
                    </button>
                  </span>
                  <textarea
                    className="ja-input ja-prompt-area"
                    value={drafts[f.target]}
                    onChange={(e) => setPrompt(f.target, e.target.value)}
                    spellCheck={false}
                    rows={6}
                  />
                  <span className="ja-field-hint">{f.hint}</span>
                </div>
              );
            })}
          </Disclosure>

          <Disclosure
            className="ja-section"
            summaryClassName="ja-section-summary"
            bodyClassName="ja-section-body"
            summary="圖片（多模態）"
          >
            <div className="ja-field">
              <span className="ja-field-label">圖片處理模式</span>
              {IMAGE_MODE_OPTIONS.map((o) => (
                <label className="ja-radioline" key={o.value}>
                  <input
                    type="radio"
                    name="ja-image-mode"
                    checked={cfg.imageMode === o.value}
                    onChange={() => setCfg((c) => ({ ...c, imageMode: o.value }))}
                  />
                  <span>
                    {o.label}
                    <span className="ja-field-hint">{o.hint}</span>
                  </span>
                </label>
              ))}
            </div>
            <p className="ja-field-hint">
              留空任一欄則沿用上面的「文字」設定；模型需支援視覺（如 gpt-4o、gemini-2.x）。
            </p>
            {providerFields("ocr", "支援視覺的模型")}
          </Disclosure>

          <Disclosure
            className="ja-section"
            summaryClassName="ja-section-summary"
            bodyClassName="ja-section-body"
            summary="語音朗讀 TTS"
          >
            <p className="ja-field-hint">
              留空則使用瀏覽器內建語音（免金鑰）。填入則走 OpenAI 相容 /audio/speech。
            </p>
            {providerFields("tts", "例如 gpt-4o-mini-tts")}
            <div className="ja-field-2col">
              <label className="ja-field">
                <span className="ja-field-label">語音 voice</span>
                <input
                  className="ja-input"
                  type="text"
                  value={cfg.tts.voice}
                  onChange={setTtsExtra("voice")}
                  placeholder="例如 alloy、nova"
                  spellCheck={false}
                  autoComplete="off"
                />
              </label>
              <label className="ja-field">
                <span className="ja-field-label">語境指示 instructions（選填）</span>
                <input
                  className="ja-input"
                  type="text"
                  value={cfg.tts.instructions}
                  onChange={setTtsExtra("instructions")}
                  placeholder="例如 speak slowly and clearly"
                  spellCheck={false}
                  autoComplete="off"
                />
              </label>
            </div>
          </Disclosure>

          <div className="ja-note">
            <IconInfo />
            <p>三個端點都需各自允許瀏覽器跨來源（CORS）。</p>
          </div>
        </div>

        <div className="ja-modal-foot">
          <button className="ja-btn-danger" type="button" onClick={clearKeys}>
            刪除所有金鑰
          </button>
          <div className="ja-modal-foot-right">
            <button className="ja-btn-ghost" type="button" onClick={onClose}>
              取消
            </button>
            <button className="ja-btn-primary" type="button" onClick={save}>
              儲存
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

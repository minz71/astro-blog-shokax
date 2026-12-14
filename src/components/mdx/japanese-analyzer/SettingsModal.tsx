/** @jsxImportSource react */
import {
  useState,
  useEffect,
  useId,
  useRef,
  type FC,
  type ChangeEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import type {
  AnalyzerConfig,
  CustomPrompts,
  ImageMode,
  PromptTarget,
  ProviderCreds,
} from "./types";
import { LANG_OPTIONS, langPromptName } from "./lang";
import { defaultPrelude } from "./prompts";
import {
  IconX,
  IconEye,
  IconEyeOff,
  IconPlug,
  IconCheck,
  IconAlertTriangle,
  IconSliders,
  IconKey,
  IconFileText,
  IconImage,
  IconVolume,
  IconTrash,
} from "./icons";
import { Tip } from "./Tip";
import { PROMPT_MODE_OPTIONS } from "./modes";
import { CHUNK_CHARS_DEFAULT, CHUNK_CHARS_MAX, CHUNK_CHARS_MIN, clampChunkChars } from "./segment";
import { useEscape } from "./useModal";
import { chat, ApiError } from "./apiClient";
import { PROVIDER_PRESETS, credsReady, matchPreset, resolveOcrCreds } from "./providers";
import { speak, ttsConfigured } from "./tts";

export type SettingsTab = "general" | "api" | "prompt" | "media";

interface Props {
  config: AnalyzerConfig;
  /** 開啟時停在哪一頁；未指定時：文字模型還沒設定好就開在「API 模型」 */
  initialTab?: SettingsTab;
  onSave: (cfg: AnalyzerConfig) => void;
  onClearKeys: () => void;
  /** 正在播關閉動畫 */
  closing: boolean;
  onClose: () => void;
}

type Section = "llm" | "ocr" | "tts";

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

const PROMPT_TARGETS = ["parse", "detail", "assistant"] as const;

/** 內容與該程度的預設前段相同（或空白）就不算自訂 —— 所以「清空」等於「還原」 */
function isCustomIn(c: AnalyzerConfig, target: PromptTarget): boolean {
  const v = c.customPrompts[target].trim();
  return !!v && v !== defaultPrelude(target, langPromptName(c.targetLang), c.promptMode).trim();
}

/** 存檔前的正規化：等於預設的 prompt 存成空字串（避免預設被凍結成快照）、字數夾回範圍 */
function normalizeForSave(c: AnalyzerConfig): AnalyzerConfig {
  const customPrompts: CustomPrompts = { parse: "", detail: "", assistant: "" };
  for (const t of PROMPT_TARGETS) customPrompts[t] = isCustomIn(c, t) ? c.customPrompts[t] : "";
  return { ...cloneConfig(c), chunkChars: clampChunkChars(c.chunkChars), customPrompts };
}

const sameConfig = (a: AnalyzerConfig, b: AnalyzerConfig): boolean =>
  JSON.stringify(normalizeForSave(a)) === JSON.stringify(normalizeForSave(b));

const TABS: { id: SettingsTab; label: string; icon: FC }[] = [
  { id: "general", label: "一般", icon: IconSliders },
  { id: "api", label: "API 模型", icon: IconKey },
  { id: "prompt", label: "Prompt", icon: IconFileText },
  { id: "media", label: "多模態與語音", icon: IconImage },
];

const IMAGE_MODE_OPTIONS: { value: ImageMode; label: string; hint: string }[] = [
  {
    value: "ocr",
    label: "轉成文字填入輸入框",
    hint: "先確認或修改辨識結果，再自己按「解析」。",
  },
  {
    value: "analyze",
    label: "直接輸出解析結果",
    hint: "一次呼叫出結果；模型需同時支援視覺與 JSON 輸出。",
  },
];

const PROMPT_FIELDS: { target: PromptTarget; label: string; hint: string }[] = [
  {
    target: "parse",
    label: "解析",
    hint: "斷詞、句構與翻譯。也套用於「圖片直接輸出解析結果」。",
  },
  { target: "detail", label: "點詞詳解", hint: "點任一詞展開的活用推導與用法解說。" },
  { target: "assistant", label: "AI 助教", hint: "助教對話的人格與回答風格。" },
];

type TestState =
  | { status: "idle" }
  | { status: "testing" }
  | { status: "ok"; msg: string }
  | { status: "fail"; msg: string };

const IDLE: TestState = { status: "idle" };
const TEST_TIMEOUT_MS = 20000;

export const SettingsModal: FC<Props> = ({
  config,
  initialTab,
  onSave,
  onClearKeys,
  closing,
  onClose,
}) => {
  const [cfg, setCfg] = useState<AnalyzerConfig>(() => cloneConfig(config));
  const [tab, setTab] = useState<SettingsTab>(
    () => initialTab ?? (credsReady(config.llm) ? "general" : "api"),
  );
  const [promptTab, setPromptTab] = useState<PromptTarget>("parse");
  const [showKey, setShowKey] = useState<Record<Section, boolean>>({
    llm: false,
    ocr: false,
    tts: false,
  });
  const [tests, setTests] = useState<Record<Section, TestState>>({
    llm: IDLE,
    ocr: IDLE,
    tts: IDLE,
  });
  /** 有未儲存的變更時按 × / Esc / 點背景：先停在確認列，再按一次才真的關 */
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [confirmClearKeys, setConfirmClearKeys] = useState(false);
  const aborts = useRef(new Set<AbortController>());
  const titleId = useId();
  const tabIds = useId();

  const dirty = !sameConfig(cfg, config);

  const requestClose = () => {
    if (dirty && !confirmDiscard) {
      setConfirmDiscard(true);
      return;
    }
    onClose();
  };
  useEscape(!closing, requestClose);

  // 關閉時中止還在跑的測試連線
  useEffect(() => {
    const set = aborts.current;
    return () => {
      for (const ac of set) ac.abort();
    };
  }, []);

  // 一有新的修改，就收起「要放棄嗎？」確認列
  const update = (fn: (c: AnalyzerConfig) => AnalyzerConfig) => {
    setConfirmDiscard(false);
    setCfg(fn);
  };

  const setProvider =
    (section: Section, key: keyof ProviderCreds) => (e: ChangeEvent<HTMLInputElement>) => {
      const value = e.target.value;
      update((c) => ({ ...c, [section]: { ...c[section], [key]: value } }));
      // 改了憑證，上一次的測試結果就不再代表現況
      setTests((t) => ({ ...t, [section]: IDLE, ...(section === "llm" ? { ocr: IDLE } : {}) }));
    };

  const applyPreset = (section: Section, baseUrl: string) => {
    update((c) => ({ ...c, [section]: { ...c[section], baseUrl } }));
    setTests((t) => ({ ...t, [section]: IDLE }));
  };

  const setTtsExtra = (key: "voice" | "instructions") => (e: ChangeEvent<HTMLInputElement>) => {
    const value = e.target.value;
    update((c) => ({ ...c, tts: { ...c.tts, [key]: value } }));
  };

  const clearKeys = () => {
    if (!confirmClearKeys) {
      setConfirmClearKeys(true);
      return;
    }
    setConfirmClearKeys(false);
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
    update((c) => ({ ...c, customPrompts: { ...c.customPrompts, [target]: value } }));
  };

  const isCustom = (target: PromptTarget): boolean => isCustomIn(cfg, target);

  /** 還原：清掉自訂，並把 textarea 填回目前程度的預設前段 */
  const resetPrompt = (target: PromptTarget) => {
    update((c) => ({ ...c, customPrompts: { ...c.customPrompts, [target]: "" } }));
    setDrafts((d) => ({ ...d, [target]: defaultPrelude(target, lang, cfg.promptMode) }));
  };

  const save = () => onSave(normalizeForSave(cfg));

  // 自訂內容整段取代了含程度區塊的前段，所以「解說程度」對已自訂的項目不再有作用
  const customizedTargets = PROMPT_TARGETS.filter(isCustom);

  /* ───────── 測試連線 ───────── */

  const runTest = async (section: Section) => {
    const setResult = (s: TestState) => setTests((t) => ({ ...t, [section]: s }));

    if (section === "tts") {
      // TTS 沒有便宜的「探測」端點：直接試念一句，失敗時 speak 會自己退回瀏覽器語音
      setResult({ status: "testing" });
      const r = await speak(cfg.tts, "これはテストです。");
      if (!ttsConfigured(cfg.tts)) {
        setResult(
          r.ok
            ? { status: "ok", msg: "未填 TTS，正在用瀏覽器內建語音朗讀" }
            : { status: "fail", msg: r.message ?? "無法朗讀" },
        );
      } else if (r.ok && !r.usedFallback) {
        setResult({ status: "ok", msg: "TTS 端點正常，正在播放測試語音" });
      } else {
        setResult({ status: "fail", msg: r.message ?? "TTS 失敗" });
      }
      return;
    }

    const creds = section === "ocr" ? resolveOcrCreds(cfg.llm, cfg.ocr) : cfg.llm;
    if (!credsReady(creds)) {
      setResult({ status: "fail", msg: "請先填完端點、金鑰與模型" });
      return;
    }
    const ac = new AbortController();
    aborts.current.add(ac);
    let timedOut = false;
    const timer = window.setTimeout(() => {
      timedOut = true;
      ac.abort();
    }, TEST_TIMEOUT_MS);
    setResult({ status: "testing" });
    try {
      // 用正式呼叫同一條路徑，測得出 CORS、金鑰、模型名稱；回應內容是否為空不重要
      await chat(creds, [{ role: "user", content: "Reply with just: OK" }], {
        temperature: 0,
        signal: ac.signal,
        label: section === "ocr" ? "圖片" : "文字",
      });
      setResult({ status: "ok", msg: `連線成功：${creds.model.trim()} 有回應` });
    } catch (e) {
      if (timedOut) setResult({ status: "fail", msg: "逾時：20 秒內沒有回應" });
      else if (e instanceof DOMException && e.name === "AbortError") return;
      else
        setResult({
          status: "fail",
          msg: e instanceof ApiError || e instanceof Error ? e.message : String(e),
        });
    } finally {
      window.clearTimeout(timer);
      aborts.current.delete(ac);
    }
  };

  const testResult = (section: Section) => {
    const t = tests[section];
    if (t.status === "idle") return null;
    if (t.status === "testing")
      return (
        <span className="ja-test-result" role="status">
          <span className="ja-spinner" /> 測試中…
        </span>
      );
    return (
      <span className={`ja-test-result ja-test-result--${t.status}`} role="status">
        {t.status === "ok" ? <IconCheck /> : <IconAlertTriangle />}
        {t.msg}
      </span>
    );
  };

  /* ───────── 欄位 ───────── */

  const providerFields = (
    section: Section,
    opts: { presets: boolean; test: string; modelHint?: string },
  ) => {
    const preset = matchPreset(cfg[section].baseUrl);
    const keyVisible = showKey[section];
    return (
      <>
        {opts.presets ? (
          <div className="ja-presets" role="group" aria-label="快速填入端點">
            <span className="ja-presets-label">快速填入</span>
            {PROVIDER_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                className={`ja-preset${preset?.id === p.id ? " ja-preset--on" : ""}`}
                aria-pressed={preset?.id === p.id}
                onClick={() => applyPreset(section, p.baseUrl)}
                title={p.baseUrl}
              >
                {p.label}
              </button>
            ))}
          </div>
        ) : null}
        <label className="ja-field">
          <span className="ja-field-label">API 端點（Base URL）</span>
          <input
            className="ja-input"
            type="text"
            value={cfg[section].baseUrl}
            onChange={setProvider(section, "baseUrl")}
            placeholder={
              section === "ocr"
                ? "留空則沿用「API 模型」的端點與金鑰"
                : "例如 https://openrouter.ai/api/v1"
            }
            spellCheck={false}
            autoComplete="off"
          />
        </label>
        <div className="ja-field">
          <span className="ja-field-label ja-field-label--row">
            <label htmlFor={`${tabIds}-${section}-key`}>API Key</label>
            <Tip label="金鑰存在哪裡">
              金鑰只存在這台裝置的瀏覽器（AES-GCM 加密後放進
              localStorage），只會直接送往你設定的端點，不經過本站伺服器。純前端工具做不到伺服器級保密；在共用電腦上用完，請到「API
              模型」頁按「刪除所有金鑰」。
            </Tip>
          </span>
          <div className="ja-input-wrap">
            <input
              id={`${tabIds}-${section}-key`}
              className="ja-input ja-input--with-btn"
              type={keyVisible ? "text" : "password"}
              value={cfg[section].apiKey}
              onChange={setProvider(section, "apiKey")}
              placeholder="sk-..."
              spellCheck={false}
              autoComplete="off"
            />
            <button
              type="button"
              className="ja-input-btn"
              onClick={() => setShowKey((s) => ({ ...s, [section]: !s[section] }))}
              aria-label={keyVisible ? "隱藏金鑰" : "顯示金鑰"}
              aria-pressed={keyVisible}
              title={keyVisible ? "隱藏金鑰" : "顯示金鑰"}
            >
              {keyVisible ? <IconEyeOff /> : <IconEye />}
            </button>
          </div>
        </div>
        <label className="ja-field">
          <span className="ja-field-label">模型</span>
          <input
            className="ja-input"
            type="text"
            value={cfg[section].model}
            onChange={setProvider(section, "model")}
            placeholder={
              section === "ocr" && !cfg.ocr.model.trim() && cfg.llm.model.trim()
                ? `留空則沿用 ${cfg.llm.model.trim()}`
                : (preset?.modelHint ?? opts.modelHint ?? "例如 gpt-4.1-mini")
            }
            spellCheck={false}
            autoComplete="off"
          />
        </label>
        <div className="ja-test-row">
          <button
            type="button"
            className="ja-btn-ghost ja-btn-ghost--sm"
            onClick={() => void runTest(section)}
            disabled={tests[section].status === "testing"}
          >
            {section === "tts" ? <IconVolume /> : <IconPlug />}
            {opts.test}
          </button>
          {testResult(section)}
        </div>
      </>
    );
  };

  /* ───────── 各分頁 ───────── */

  const generalPane = (
    <>
      <label className="ja-field">
        <span className="ja-field-label ja-field-label--row">
          輸出語言
          <Tip label="輸出語言說明">
            釋義、翻譯與解說使用的語言。預設依你的瀏覽器語系；不影響介面文字。
          </Tip>
        </span>
        <select
          className="ja-input ja-select"
          value={cfg.targetLang}
          onChange={(e) => {
            const value = e.target.value;
            update((c) => ({ ...c, targetLang: value }));
          }}
        >
          {LANG_OPTIONS.map((o) => (
            <option key={o.code} value={o.code}>
              {o.label}
            </option>
          ))}
        </select>
      </label>

      <div className="ja-field">
        <label className="ja-checkline">
          <input
            type="checkbox"
            checked={cfg.stream}
            onChange={(e) => {
              const checked = e.target.checked;
              update((c) => ({ ...c, stream: checked }));
            }}
          />
          <span>串流輸出</span>
          <Tip label="串流輸出說明">
            解析、詳解與助教都改用串流傳輸，助教的回答會逐字出現。少數代理不支援串流時可關閉。
          </Tip>
        </label>
      </div>

      <div className="ja-field">
        <span className="ja-field-label ja-field-label--row">
          <label htmlFor={`${tabIds}-chunk`}>每段字數上限</label>
          <Tip label="每段字數上限說明">
            長文會依句子切成每段不超過這個字數，一段呼叫一次
            API。模型要為每個詞輸出讀音、詞性與釋義，輸出量約是原文的 20–30
            倍，調太大容易超過模型的輸出上限、整段失敗。範圍 {CHUNK_CHARS_MIN}–{CHUNK_CHARS_MAX}。
          </Tip>
        </span>
        <div className="ja-num-row">
          <input
            id={`${tabIds}-chunk`}
            className="ja-input ja-input--num"
            type="number"
            inputMode="numeric"
            min={CHUNK_CHARS_MIN}
            max={CHUNK_CHARS_MAX}
            step={50}
            value={Number.isFinite(cfg.chunkChars) ? cfg.chunkChars : ""}
            onChange={(e) => {
              const n = e.target.valueAsNumber;
              update((c) => ({ ...c, chunkChars: n }));
            }}
            // 離開欄位時夾回合法範圍，讓使用者看到實際會用的值
            onBlur={() => setCfg((c) => ({ ...c, chunkChars: clampChunkChars(c.chunkChars) }))}
          />
          <span className="ja-field-hint">字（預設 {CHUNK_CHARS_DEFAULT}）</span>
        </div>
      </div>
    </>
  );

  const apiPane = (
    <>
      <p className="ja-pane-lead">
        解析、翻譯、詳解與助教共用這組設定。需為 OpenAI
        相容格式，且端點允許瀏覽器跨來源（CORS）呼叫。
      </p>
      {providerFields("llm", { presets: true, test: "測試連線" })}
      <div className="ja-danger-zone">
        <div className="ja-danger-text">
          <strong>刪除所有金鑰</strong>
          <span className="ja-field-hint">連同圖片與語音的金鑰，立即從這台裝置移除。</span>
        </div>
        <button className="ja-btn-danger" type="button" onClick={clearKeys}>
          <IconTrash />
          {confirmClearKeys ? "再按一次確認刪除" : "刪除所有金鑰"}
        </button>
      </div>
    </>
  );

  const activePrompt = PROMPT_FIELDS.find((f) => f.target === promptTab) ?? PROMPT_FIELDS[0];
  const promptPane = (
    <>
      <div className="ja-field">
        <span className="ja-field-label ja-field-label--row">
          解說程度
          <Tip label="解說程度說明">
            與主畫面「解說程度」是同一個設定，兩邊改都會同步。只調整解說的深淺與用語，不影響輸出格式。
          </Tip>
        </span>
        <div className="ja-seg-ctl" role="radiogroup" aria-label="解說程度">
          {PROMPT_MODE_OPTIONS.map((o) => (
            <button
              key={o.value}
              type="button"
              role="radio"
              aria-checked={cfg.promptMode === o.value}
              className={`ja-seg-opt${cfg.promptMode === o.value ? " ja-seg-opt--on" : ""}`}
              onClick={() => update((c) => ({ ...c, promptMode: o.value }))}
              title={o.title}
            >
              {o.label}
            </button>
          ))}
        </div>
        {customizedTargets.length ? (
          <span className="ja-field-hint ja-field-hint--warn">
            有 {customizedTargets.length}{" "}
            段已自訂，程度只影響其餘項目；按該段的「還原」可讓程度重新生效。
          </span>
        ) : null}
      </div>

      <div className="ja-prompt-editor">
        <div className="ja-prompt-head">
          <div className="ja-subtabs" role="tablist" aria-label="Prompt 項目">
            {PROMPT_FIELDS.map((f) => (
              <button
                key={f.target}
                type="button"
                role="tab"
                aria-selected={promptTab === f.target}
                className={`ja-subtab${promptTab === f.target ? " ja-subtab--on" : ""}`}
                onClick={() => setPromptTab(f.target)}
              >
                {f.label}
                {isCustom(f.target) ? (
                  <span className="ja-subtab-dot" aria-label="已自訂" title="已自訂" />
                ) : null}
              </button>
            ))}
          </div>
          <div className="ja-prompt-tools">
            <Tip label="Prompt 說明">
              這裡是各功能 prompt 的<strong>前段</strong>，可整段改寫。UI 依賴的 JSON
              輸出格式固定接在後面，改不到、也不會把畫面弄壞。清空或按「還原」即回到目前程度的預設。
              <br />
              {activePrompt.hint}
            </Tip>
            <button
              className="ja-link-btn"
              type="button"
              onClick={() => resetPrompt(activePrompt.target)}
              disabled={!isCustom(activePrompt.target)}
            >
              還原預設
            </button>
          </div>
        </div>
        <textarea
          className="ja-input ja-prompt-area"
          aria-label={`${activePrompt.label} prompt`}
          value={drafts[activePrompt.target]}
          onChange={(e) => setPrompt(activePrompt.target, e.target.value)}
          spellCheck={false}
        />
      </div>
    </>
  );

  const mediaPane = (
    <>
      <section className="ja-pane-section">
        <h4 className="ja-pane-heading">圖片（多模態）</h4>
        <div className="ja-field" role="radiogroup" aria-label="圖片處理模式">
          {IMAGE_MODE_OPTIONS.map((o) => (
            <label className="ja-radioline" key={o.value}>
              <input
                type="radio"
                name="ja-image-mode"
                checked={cfg.imageMode === o.value}
                onChange={() => update((c) => ({ ...c, imageMode: o.value }))}
              />
              <span>
                {o.label}
                <span className="ja-field-hint">{o.hint}</span>
              </span>
            </label>
          ))}
        </div>
        <p className="ja-pane-lead">留空的欄位沿用「API 模型」的設定；模型需支援視覺。</p>
        {providerFields("ocr", {
          presets: true,
          test: "測試連線",
          modelHint: "支援視覺的模型",
        })}
      </section>

      <section className="ja-pane-section">
        <h4 className="ja-pane-heading">語音朗讀 TTS</h4>
        <p className="ja-pane-lead">
          留空則用瀏覽器內建語音（免金鑰）；填入則走 OpenAI 相容 /audio/speech。
        </p>
        {providerFields("tts", { presets: false, test: "試聽", modelHint: "例如 gpt-4o-mini-tts" })}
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
            <span className="ja-field-label">語境指示（選填）</span>
            <input
              className="ja-input"
              type="text"
              value={cfg.tts.instructions}
              onChange={setTtsExtra("instructions")}
              placeholder="例如 speak slowly"
              spellCheck={false}
              autoComplete="off"
            />
          </label>
        </div>
      </section>
    </>
  );

  const panes: Record<SettingsTab, ReactNode> = {
    general: generalPane,
    api: apiPane,
    prompt: promptPane,
    media: mediaPane,
  };

  /** 分頁列的方向鍵切換（WAI-ARIA tabs） */
  const onTabKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const keys = ["ArrowDown", "ArrowRight", "ArrowUp", "ArrowLeft"];
    if (!keys.includes(e.key)) return;
    e.preventDefault();
    const step = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : -1;
    const i = TABS.findIndex((t) => t.id === tab);
    const next = TABS[(i + step + TABS.length) % TABS.length];
    setTab(next.id);
    document.getElementById(`${tabIds}-tab-${next.id}`)?.focus();
  };

  return (
    <div
      className={`ja-modal-overlay${closing ? " ja-modal-overlay--closing" : ""}`}
      onClick={requestClose}
    >
      <div
        className="ja-modal ja-settings"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <div className="ja-modal-head">
          <h3 className="ja-modal-title" id={titleId}>
            設定
          </h3>
          <button className="ja-icon-btn" onClick={requestClose} aria-label="關閉">
            <IconX />
          </button>
        </div>

        <div className="ja-settings-layout">
          <div
            className="ja-settings-nav"
            role="tablist"
            aria-label="設定分頁"
            aria-orientation="vertical"
            onKeyDown={onTabKey}
          >
            {TABS.map((t) => {
              const Icon = t.icon;
              const on = tab === t.id;
              return (
                <button
                  key={t.id}
                  id={`${tabIds}-tab-${t.id}`}
                  type="button"
                  role="tab"
                  aria-selected={on}
                  aria-controls={`${tabIds}-pane`}
                  tabIndex={on ? 0 : -1}
                  className={`ja-settings-tab${on ? " ja-settings-tab--on" : ""}`}
                  onClick={() => setTab(t.id)}
                >
                  <Icon />
                  {t.label}
                </button>
              );
            })}
          </div>
          <div
            className={`ja-settings-pane ja-settings-pane--${tab}`}
            id={`${tabIds}-pane`}
            role="tabpanel"
            aria-labelledby={`${tabIds}-tab-${tab}`}
          >
            {panes[tab]}
          </div>
        </div>

        <div className={`ja-modal-foot${confirmDiscard ? " ja-modal-foot--confirm" : ""}`}>
          <span className="ja-save-status" role="status">
            {confirmDiscard ? (
              <>
                <IconAlertTriangle /> 變更還沒儲存，要放棄嗎？
              </>
            ) : dirty ? (
              <>
                <span className="ja-save-dot" /> 有未儲存的變更
              </>
            ) : (
              <>
                <IconCheck /> 所有變更都已儲存
              </>
            )}
          </span>
          <div className="ja-modal-foot-right">
            <button className="ja-btn-ghost" type="button" onClick={onClose}>
              {confirmDiscard ? "放棄變更" : dirty ? "取消" : "關閉"}
            </button>
            <button className="ja-btn-primary" type="button" onClick={save} disabled={!dirty}>
              儲存
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

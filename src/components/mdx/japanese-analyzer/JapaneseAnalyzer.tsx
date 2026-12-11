/** @jsxImportSource react */
import {
  useState,
  useEffect,
  useId,
  useRef,
  type FC,
  type ChangeEvent,
  type ClipboardEvent,
} from "react";
// 樣式由外層 JapaneseAnalyzer.astro 匯入：寫在這個 client:only 元件裡，Astro 會把它掛到每一頁

import type {
  AnalyzerConfig,
  ProviderCreds,
  ViewPrefs,
  WordDetail,
  ChatMessage,
  ChunkResult,
  SentenceAnalysis,
} from "./types";
import {
  loadAll,
  loadSettings,
  saveSettings,
  saveKeys,
  clearKeys,
  defaultConfig,
  loadViewPrefs,
  saveViewPrefs,
  defaultViewPrefs,
  loadHistoryEnabled,
  saveHistoryEnabled,
} from "./storage";
import { detailCacheKey, historyIdentity, parseCacheKey } from "./historyLogic";
import {
  cacheGet,
  cachePut,
  clearAllStored,
  historyDelete,
  historyList,
  historyLoad,
  historySave,
  type HistoryMeta,
} from "./historyStore";
import {
  chat,
  chatStream,
  extractJson,
  ApiError,
  type ContentPart,
  type ReqMessage,
} from "./apiClient";
import { langPromptName } from "./lang";
import { splitChunks } from "./segment";
import { toChunk, toWordDetail } from "./normalize";
import {
  parseSystem,
  parseUser,
  imageParseUser,
  wordDetailSystem,
  wordDetailUser,
  assistantSystem,
  OCR_SYSTEM,
  ocrUser,
} from "./prompts";
import { speak, warmUpVoices } from "./tts";
import { useToasts, Toasts } from "./Toasts";
import { SettingsModal } from "./SettingsModal";
import { ChatPanel } from "./ChatPanel";
import { SegmentBlock } from "./SegmentBlock";
import { PosLegend } from "./PosLegend";
import { Collapse } from "./Collapse";
import { PROMPT_MODE_OPTIONS } from "./modes";
import { usePresence } from "./useModal";
import { HistoryPanel } from "./HistoryPanel";
import {
  IconSparkles,
  IconSettings,
  IconVolume,
  IconImage,
  IconChat,
  IconChevronDown,
  IconHistory,
  IconCheck,
} from "./icons";

// 每次解析輸出保留的 token 上限（防止某些代理預設過低造成截斷）
const PARSE_MAX_TOKENS = 32768;

function errMsg(e: unknown): string {
  if (e instanceof DOMException && e.name === "AbortError") return "";
  if (e instanceof ApiError) return e.message;
  if (e instanceof Error) return e.message;
  return String(e);
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    // readAsDataURL 的結果必為字串；保險起見仍檢查，避免把 ArrayBuffer 當字串傳下去
    r.addEventListener("load", () =>
      typeof r.result === "string" ? resolve(r.result) : reject(new Error("讀取圖片失敗")),
    );
    r.addEventListener("error", () => reject(new Error("讀取圖片失敗")));
    r.readAsDataURL(file);
  });
}

const JapaneseAnalyzer: FC = () => {
  const [config, setConfig] = useState<AnalyzerConfig>(() => ({
    ...defaultConfig(),
    ...loadSettings(),
  }));
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [viewPrefs, setViewPrefs] = useState<ViewPrefs>(defaultViewPrefs);

  const [input, setInput] = useState("");
  const [showContext, setShowContext] = useState(false);
  const [context, setContext] = useState("");

  const [sentences, setSentences] = useState<SentenceAnalysis[]>([]);
  const [analyzing, setAnalyzing] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });

  // 選取：(句索引, 詞索引)
  const [selection, setSelection] = useState<{ sent: number; tok: number } | null>(null);
  const [detail, setDetail] = useState<WordDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const detailReq = useRef(0);

  const [chatOpen, setChatOpen] = useState(false);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatInput, setChatInput] = useState("");
  const [chatStreaming, setChatStreaming] = useState(false);

  const [ocrLoading, setOcrLoading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  // 兩層快取：記憶體 Map（同一次瀏覽）＋ IndexedDB（跨重新整理，可由使用者關閉）
  // key 一律由 historyLogic 組出，兩層共用，不會各算各的而對不上
  const parseCache = useRef(new Map<string, ChunkResult>());
  const detailCache = useRef(new Map<string, WordDetail>());

  const [historyOpen, setHistoryOpen] = useState(false);
  const modeLabelId = useId();
  // 彈窗關閉時先播淡出動畫再卸載
  const historyPresence = usePresence(historyOpen);
  const settingsPresence = usePresence(settingsOpen);
  const chatPresence = usePresence(chatOpen);
  const [historyItems, setHistoryItems] = useState<HistoryMeta[]>([]);
  const [historyOn, setHistoryOn] = useState(true);

  const { toasts, show: toast } = useToasts();

  const refreshHistory = async () => setHistoryItems(await historyList());

  useEffect(() => {
    void loadAll().then(setConfig);
    setViewPrefs(loadViewPrefs());
    warmUpVoices();
    const on = loadHistoryEnabled();
    setHistoryOn(on);
    if (on) void historyList().then(setHistoryItems);
  }, []);

  /** 讀快取：先記憶體、再 IndexedDB（取回的是不可信的資料，要重新收窄） */
  const getParse = async (key: string): Promise<ChunkResult | undefined> => {
    const hit = parseCache.current.get(key);
    if (hit || !historyOn) return hit;
    const stored = await cacheGet(key);
    if (stored === undefined) return undefined;
    const result = toChunk(stored);
    if (!result.sentences.length) return undefined;
    parseCache.current.set(key, result);
    return result;
  };

  const getDetail = async (key: string): Promise<WordDetail | undefined> => {
    const hit = detailCache.current.get(key);
    if (hit || !historyOn) return hit;
    const stored = await cacheGet(key);
    if (stored === undefined) return undefined;
    const result = toWordDetail(stored);
    detailCache.current.set(key, result);
    return result;
  };

  /** 解析完整成功才記進歷史：只成功一半的結果還原回來會讓人以為是完整的 */
  const recordHistory = async (
    src: string,
    ctx: string,
    all: SentenceAnalysis[],
    model: string,
  ) => {
    if (!historyOn || !all.length) return;
    const ok = await historySave({
      input: src,
      context: ctx,
      promptMode: config.promptMode,
      model,
      sentences: all,
      identity: historyIdentity(src, ctx, config.promptMode),
    });
    if (ok) await refreshHistory();
  };

  const restoreHistory = async (id: string) => {
    if (analyzing) return;
    const body = await historyLoad(id);
    if (!body) {
      toast("這筆紀錄已無法讀取，可能已被清除", "warn");
      await refreshHistory();
      return;
    }
    setInput(body.input);
    setContext(body.context);
    setShowContext(!!body.context);
    setSentences(body.sentences);
    setSelection(null);
    setDetail(null);
    setDetailError(null);
    setProgress({ done: 0, total: 0 });
    toast("已還原紀錄（未呼叫 API）", "success");
  };

  const deleteHistory = async (id: string) => {
    await historyDelete(id);
    await refreshHistory();
  };

  /** 清掉所有本機保存：IndexedDB、記憶體快取與清單一起清，否則「清除後」仍會命中快取 */
  const wipeStored = async () => {
    await clearAllStored();
    parseCache.current.clear();
    detailCache.current.clear();
    setHistoryItems([]);
  };

  const toggleHistory = async (on: boolean) => {
    saveHistoryEnabled(on);
    setHistoryOn(on);
    if (on) {
      await refreshHistory();
      toast("之後的解析會保存在這個瀏覽器", "success");
    } else {
      await wipeStored();
      toast("已關閉保存並清除所有紀錄與快取", "success");
    }
  };

  const clearHistory = async () => {
    await wipeStored();
    toast("已清除所有紀錄與快取", "success");
  };

  /** 顯示偏好由工具列直接改，改完立刻落盤 */
  const patchView = (patch: Partial<ViewPrefs>) =>
    setViewPrefs((v) => {
      const next = { ...v, ...patch };
      saveViewPrefs(next);
      return next;
    });

  /** 設定 modal 之外變更設定（目前只有程度模式），一樣立刻落盤 */
  const patchConfig = (patch: Partial<AnalyzerConfig>) =>
    setConfig((c) => {
      const next = { ...c, ...patch };
      saveSettings(next);
      return next;
    });

  const langName = () => langPromptName(config.targetLang);

  /** 快取 key 的 prompt 面向（程度模式與自訂前段都會改變輸出） */
  const promptKey = (target: "parse" | "detail") =>
    `${config.promptMode}|${config.customPrompts[target]}`;

  const llmReady = (): boolean =>
    !!(config.llm.baseUrl.trim() && config.llm.apiKey.trim() && config.llm.model.trim());

  const ensureLlm = (): boolean => {
    if (!llmReady()) {
      toast("請先在「設定」填入文字模型的端點、金鑰與模型", "warn");
      setSettingsOpen(true);
      return false;
    }
    return true;
  };

  // OCR：有填 OCR 端點就用它的 baseUrl+key，否則沿用文字設定；模型優先用 OCR 的
  const ocrCreds = (): ProviderCreds => {
    const l = config.llm;
    const o = config.ocr;
    const useOcrEndpoint = !!o.baseUrl.trim();
    return {
      baseUrl: useOcrEndpoint ? o.baseUrl : l.baseUrl,
      apiKey: useOcrEndpoint ? o.apiKey : l.apiKey,
      model: o.model.trim() || l.model,
    };
  };

  /* ───────── 設定 ───────── */

  const onSaveSettings = (next: AnalyzerConfig) => {
    saveSettings(next);
    void saveKeys({ llm: next.llm.apiKey, ocr: next.ocr.apiKey, tts: next.tts.apiKey });
    setConfig(next);
    // 不必清快取：端點、模型、語言、prompt 都在快取 key 裡，換了自然不會命中
    setSettingsOpen(false);
    toast("設定已儲存", "success");
  };

  const onClearKeys = () => {
    clearKeys();
    setConfig((c) => ({
      ...c,
      llm: { ...c.llm, apiKey: "" },
      ocr: { ...c.ocr, apiKey: "" },
      tts: { ...c.tts, apiKey: "" },
    }));
    toast("已刪除本機所有金鑰", "success");
  };

  const doSpeak = async (text: string) => {
    const r = await speak(config.tts, text);
    if (!r.ok && r.message) toast(r.message, "error");
    else if (r.usedFallback && r.message) toast(r.message, "warn");
  };

  // 依「串流輸出」開關取得完整文字：開啟則串流傳輸並蒐集字串、最後組回完整內容
  // （解析／詳解仍是 JSON，組完再 extractJson）；關閉則一次取回。
  const runText = async (
    messages: ReqMessage[],
    opts: { jsonMode?: boolean; temperature?: number; maxTokens?: number; label?: string },
  ): Promise<string> => {
    if (config.stream) {
      let out = "";
      for await (const delta of chatStream(config.llm, messages, opts)) out += delta;
      return out;
    }
    return chat(config.llm, messages, opts);
  };

  /* ───────── 解析（切塊 → 依序呼叫 → 逐塊累積句子） ───────── */

  const handleAnalyze = async () => {
    if (analyzing || !input.trim()) return;
    if (!ensureLlm()) return;

    const chunks = splitChunks(input, config.chunkChars);
    if (!chunks.length) return;

    const ctx = context.trim();
    setSentences([]);
    setSelection(null);
    setDetail(null);
    setDetailError(null);
    setProgress({ done: 0, total: chunks.length });
    setAnalyzing(true);

    // 用區域陣列累積：迴圈結束時 sentences state 還是舊的閉包值，不能拿來存歷史
    const src = input;
    const all: SentenceAnalysis[] = [];
    let failed = 0;
    try {
      for (const chunk of chunks) {
        const key = parseCacheKey({
          baseUrl: config.llm.baseUrl,
          model: config.llm.model,
          targetLang: config.targetLang,
          prompt: promptKey("parse"),
          context: ctx,
          chunk,
        });
        // eslint-disable-next-line no-await-in-loop -- 依序查快取，命中就不打 API
        let result = await getParse(key);
        if (!result) {
          try {
            // eslint-disable-next-line no-await-in-loop -- 依序執行、刻意限制併發
            const text = await runText(
              [
                { role: "system", content: parseSystem(langName(), config) },
                { role: "user", content: parseUser(chunk, ctx) },
              ],
              { jsonMode: true, maxTokens: PARSE_MAX_TOKENS, label: "文字" },
            );
            result = toChunk(extractJson(text));
            parseCache.current.set(key, result);
            // 空結果不寫進 IndexedDB：多半是模型回錯格式，留著只會一直命中壞資料
            if (historyOn && result.sentences.length) void cachePut(key, "parse", result);
          } catch (e) {
            failed++;
            const m = errMsg(e);
            if (m) toast(m, "error");
            setProgress((p) => ({ ...p, done: p.done + 1 }));
            continue;
          }
        }
        const sents = result.sentences;
        all.push(...sents);
        setSentences((prev) => [...prev, ...sents]);
        setProgress((p) => ({ ...p, done: p.done + 1 }));
      }
    } finally {
      setAnalyzing(false);
      if (failed) toast(`有 ${failed} 個區塊解析失敗`, "warn");
    }
    if (!failed) await recordHistory(src, ctx, all, config.llm.model);
  };

  /* ───────── 點詞詳解（該詞所屬句子的原句作上下文） ───────── */

  const handleSelect = async (sent: number, tok: number) => {
    const tokObj = sentences[sent]?.tokens?.[tok];
    if (!tokObj) return;
    if (selection && selection.sent === sent && selection.tok === tok) {
      setSelection(null);
      return;
    }
    setSelection({ sent, tok });
    if (!ensureLlm()) return;

    const sentence = sentences[sent]?.source ?? "";
    const ctx = context.trim();
    const cacheKey = detailCacheKey({
      baseUrl: config.llm.baseUrl,
      model: config.llm.model,
      targetLang: config.targetLang,
      prompt: promptKey("detail"),
      context: ctx,
      sentence,
      word: tokObj.word,
    });

    const reqId = ++detailReq.current;
    setDetail(null);
    setDetailError(null);
    setDetailLoading(true);

    const cached = await getDetail(cacheKey);
    // 查 IndexedDB 的空檔裡使用者可能又點了別的詞
    if (reqId !== detailReq.current) return;
    if (cached) {
      setDetail(cached);
      setDetailLoading(false);
      return;
    }

    try {
      const text = await runText(
        [
          { role: "system", content: wordDetailSystem(langName(), config) },
          { role: "user", content: wordDetailUser(tokObj.word, sentence, ctx) },
        ],
        { jsonMode: true, temperature: 0.3, label: "文字" },
      );
      if (reqId !== detailReq.current) return;
      const normalized = toWordDetail(extractJson(text));
      detailCache.current.set(cacheKey, normalized);
      if (historyOn) void cachePut(cacheKey, "detail", normalized);
      setDetail(normalized);
    } catch (e) {
      if (reqId !== detailReq.current) return;
      const m = errMsg(e);
      if (m) setDetailError(m);
    } finally {
      if (reqId === detailReq.current) setDetailLoading(false);
    }
  };

  /* ───────── AI 助教（帶入聚焦的那一句作為上下文） ───────── */

  const handleChatSend = async () => {
    const q = chatInput.trim();
    if (!q || chatStreaming) return;
    if (!ensureLlm()) return;

    const focus = selection?.sent ?? null;
    const focusSent = focus != null ? sentences[focus] : undefined;
    const sentence =
      focus != null
        ? (focusSent?.source ?? "")
        : sentences.length
          ? sentences.map((s) => s.source).join("\n")
          : input;

    const history: ChatMessage[] = [...chatMessages, { role: "user", content: q }];
    setChatMessages([...history, { role: "assistant", content: "" }]);
    setChatInput("");
    setChatStreaming(true);
    try {
      const sys = assistantSystem(langName(), config, {
        sentence,
        tokens: focusSent?.tokens ?? [],
        translation: focusSent?.translation ?? "",
        ctx: context.trim(),
      });
      const msgs: ChatMessage[] = [{ role: "system", content: sys }, ...history];
      if (config.stream) {
        for await (const delta of chatStream(config.llm, msgs, {
          temperature: 0.5,
          label: "文字",
        })) {
          setChatMessages((prev) => {
            const next = [...prev];
            const last = next[next.length - 1];
            if (last?.role === "assistant")
              next[next.length - 1] = { ...last, content: last.content + delta };
            return next;
          });
        }
      } else {
        const full = await chat(config.llm, msgs, { temperature: 0.5, label: "文字" });
        setChatMessages((prev) => {
          const next = [...prev];
          const last = next[next.length - 1];
          if (last?.role === "assistant") next[next.length - 1] = { ...last, content: full };
          return next;
        });
      }
    } catch (e) {
      const m = errMsg(e);
      setChatMessages((prev) => {
        const next = [...prev];
        const last = next[next.length - 1];
        if (last?.role === "assistant" && !last.content)
          next[next.length - 1] = { ...last, content: `⚠️ ${m}` };
        return next;
      });
      if (m) toast(m, "error");
    } finally {
      setChatStreaming(false);
    }
  };

  /* ───────── 圖片：兩種模式 ───────── */

  /** 取得可用的視覺憑證；缺欄位就提示並開啟設定 */
  const ensureVision = (): ProviderCreds | null => {
    const creds = ocrCreds();
    if (!(creds.baseUrl.trim() && creds.apiKey.trim() && creds.model.trim())) {
      toast("請先在「設定」填入 OCR（或文字）的端點、金鑰與視覺模型", "warn");
      setSettingsOpen(true);
      return null;
    }
    return creds;
  };

  /** 模式一：圖片 → 純文字，填回輸入框 */
  const runOcr = async (file: File) => {
    if (ocrLoading) return;
    const creds = ensureVision();
    if (!creds) return;
    setOcrLoading(true);
    try {
      const dataUrl = await fileToDataUrl(file);
      const content: ContentPart[] = [
        { type: "text", text: ocrUser(context.trim()) },
        { type: "image_url", image_url: { url: dataUrl } },
      ];
      const text = await chat(
        creds,
        [
          { role: "system", content: OCR_SYSTEM },
          { role: "user", content },
        ],
        { temperature: 0, label: "OCR" },
      );
      const clean = text.trim();
      if (!clean) {
        toast("圖片中未辨識到日文", "warn");
        return;
      }
      setInput(clean);
      toast("已擷取圖片文字", "success");
    } catch (e) {
      const m = errMsg(e);
      if (m) toast(m, "error");
    } finally {
      setOcrLoading(false);
    }
  };

  /**
   * 模式二：圖片 → 直接輸出解析結果。
   * 刻意不走 runText（那條硬寫 config.llm，會用到文字模型而非視覺模型），
   * 也刻意不寫入 parseCache（其 key 以文字端點開頭，會與文字解析撞 key）。
   */
  const runImageAnalyze = async (file: File) => {
    if (ocrLoading || analyzing) return;
    const creds = ensureVision();
    if (!creds) return;

    setSentences([]);
    setSelection(null);
    setDetail(null);
    setDetailError(null);
    setProgress({ done: 0, total: 1 });
    setOcrLoading(true);
    setAnalyzing(true);
    try {
      const dataUrl = await fileToDataUrl(file);
      const content: ContentPart[] = [
        { type: "text", text: imageParseUser(context.trim()) },
        { type: "image_url", image_url: { url: dataUrl } },
      ];
      const text = await chat(
        creds,
        [
          { role: "system", content: parseSystem(langName(), config) },
          { role: "user", content },
        ],
        { jsonMode: true, maxTokens: PARSE_MAX_TOKENS, label: "圖片解析" },
      );
      const result = toChunk(extractJson(text));
      if (!result.sentences.length) {
        toast("圖片中未辨識到日文", "warn");
        return;
      }
      setSentences(result.sentences);
      // 回填輸入框，否則「朗讀整句」停用、也無法重新解析
      const src = result.sentences.map((s) => s.source).join("\n");
      setInput(src);
      setProgress({ done: 1, total: 1 });
      toast("已從圖片解析", "success");
      // 歷史只存辨識出的文字與解析，不存圖片本身
      await recordHistory(src, context.trim(), result.sentences, creds.model);
    } catch (e) {
      const m = errMsg(e);
      if (m) toast(m, "error");
    } finally {
      setOcrLoading(false);
      setAnalyzing(false);
    }
  };

  const handleImage = (file: File) =>
    config.imageMode === "analyze" ? runImageAnalyze(file) : runOcr(file);

  const onFilePick = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) void handleImage(file);
    e.target.value = "";
  };

  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const item = Array.from(e.clipboardData.items).find((it) => it.type.startsWith("image/"));
    if (item) {
      const file = item.getAsFile();
      if (file) {
        e.preventDefault();
        void handleImage(file);
      }
    }
  };

  const hasInput = input.trim().length > 0;
  const imageBusy = ocrLoading || analyzing;

  return (
    <div id="ja-analyzer-root">
      <div className="ja-shell">
        <header className="ja-header">
          <div className="ja-brand">
            <h2 className="ja-title">日文句子解析</h2>
            <p className="ja-subtitle">斷詞・假名・句構・翻譯・AI 助教</p>
          </div>
          <div className="ja-header-acts">
            <button
              className="ja-btn-ghost"
              type="button"
              onClick={() => {
                setHistoryOpen(true);
                if (historyOn) void refreshHistory();
              }}
              aria-haspopup="dialog"
            >
              <IconHistory /> 歷史
            </button>
            <button
              className={`ja-btn-ghost${chatOpen ? " ja-btn--active" : ""}`}
              type="button"
              onClick={() => setChatOpen((o) => !o)}
            >
              <IconChat /> 助教
            </button>
            <button className="ja-btn-ghost" type="button" onClick={() => setSettingsOpen(true)}>
              <IconSettings /> 設定
            </button>
          </div>
        </header>

        <div className={`ja-workspace${chatPresence.mounted ? " ja-workspace--split" : ""}`}>
          <div className="ja-main">
            <div className="ja-input-card">
              <textarea
                className="ja-textarea"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onPaste={onPaste}
                placeholder="輸入日文句子或整段文字，例如：今日はいい天気ですね。（保留原文換行；也可貼上或上傳含日文的圖片）"
                rows={4}
              />

              <div className="ja-context">
                <div className="ja-context-row">
                  <button
                    className={`ja-context-toggle${showContext ? " ja-context-toggle--open" : ""}`}
                    type="button"
                    onClick={() => setShowContext((s) => !s)}
                    aria-expanded={showContext}
                  >
                    <IconChevronDown /> 情境／上下文（選填）
                  </button>
                </div>
                <Collapse open={showContext}>
                  <textarea
                    className="ja-textarea ja-textarea--ctx"
                    value={context}
                    onChange={(e) => setContext(e.target.value)}
                    placeholder="提供背景可提升準確度，例如：這是遊戲角色『こはね』的服裝設定說明。"
                    rows={2}
                  />
                </Collapse>
              </div>

              <div className="ja-actions">
                <button
                  className="ja-btn-primary"
                  type="button"
                  onClick={handleAnalyze}
                  disabled={analyzing || !hasInput}
                >
                  {analyzing ? <span className="ja-spinner" /> : <IconSparkles />}
                  {analyzing ? "解析中…" : "解析"}
                </button>
                <button
                  className="ja-btn ja-btn-icon"
                  type="button"
                  onClick={() => void doSpeak(input)}
                  disabled={!hasInput}
                  title="朗讀整句"
                  aria-label="朗讀整句"
                >
                  <IconVolume />
                </button>
                <button
                  className="ja-btn ja-btn-icon"
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  disabled={imageBusy}
                  title={
                    config.imageMode === "analyze"
                      ? "上傳圖片直接解析（可在設定改為只轉文字）"
                      : "上傳圖片辨識文字（可在設定改為直接解析）"
                  }
                  aria-label={
                    config.imageMode === "analyze" ? "上傳圖片直接解析" : "上傳圖片辨識文字"
                  }
                >
                  {imageBusy ? <span className="ja-spinner" /> : <IconImage />}
                </button>
                <input ref={fileRef} type="file" accept="image/*" hidden onChange={onFilePick} />
                {/* 解說程度排在動作列右側：它決定「按下解析之後」的輸出，跟解析按鈕放一起。
                    三選一用相連的分段控制＋前綴標籤，和下方可複選的顯示標籤在外觀上分開 */}
                <div className="ja-mode-field">
                  <span className="ja-mode-label" id={modeLabelId}>
                    解析深度
                  </span>
                  <div className="ja-seg-ctl" role="radiogroup" aria-labelledby={modeLabelId}>
                    {PROMPT_MODE_OPTIONS.map((o) => (
                      <button
                        key={o.value}
                        type="button"
                        role="radio"
                        className={`ja-seg-opt${config.promptMode === o.value ? " ja-seg-opt--on" : ""}`}
                        onClick={() => patchConfig({ promptMode: o.value })}
                        title={`${o.title}（下次按「解析」時生效）`}
                        aria-checked={config.promptMode === o.value}
                      >
                        {o.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            {sentences.length || analyzing ? (
              <fieldset className="ja-result">
                <legend className="ja-legend-title">解析結果</legend>
                <div className="ja-result-head">
                  <div className="ja-result-info">
                    <span className="ja-hint">點任一詞看詳解</span>
                    <PosLegend />
                  </div>
                  <div className="ja-view-toggles">
                    {/* 詞塊／行文是二選一的版面，用小型分段控制；假名、羅馬音、釋義可複選，用帶勾的標籤 */}
                    <div className="ja-seg-ctl ja-seg-ctl--sm" role="radiogroup" aria-label="排版">
                      {(["chip", "flow"] as const).map((v) => (
                        <button
                          key={v}
                          type="button"
                          role="radio"
                          className={`ja-seg-opt${viewPrefs.view === v ? " ja-seg-opt--on" : ""}`}
                          onClick={() => patchView({ view: v })}
                          aria-checked={viewPrefs.view === v}
                        >
                          {v === "chip" ? "詞塊" : "行文"}
                        </button>
                      ))}
                    </div>
                    <div className="ja-chips" role="group" aria-label="顯示項目">
                      {(
                        [
                          ["showFurigana", "假名"],
                          ["showRomaji", "羅馬音"],
                          ["showGloss", "釋義"],
                        ] as const
                      ).map(([key, label]) => (
                        <button
                          key={key}
                          type="button"
                          className={`ja-chip-toggle${viewPrefs[key] ? " ja-chip-toggle--on" : ""}`}
                          onClick={() => patchView({ [key]: !viewPrefs[key] })}
                          aria-pressed={viewPrefs[key]}
                        >
                          <span className="ja-chip-check" aria-hidden="true">
                            <IconCheck />
                          </span>
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
                <div className="ja-segments">
                  {sentences.map((s, i) => (
                    <SegmentBlock
                      key={i}
                      sentence={s}
                      view={viewPrefs}
                      selectedTok={selection?.sent === i ? selection.tok : null}
                      onSelectTok={(tok) => void handleSelect(i, tok)}
                      detail={selection?.sent === i ? detail : null}
                      detailLoading={selection?.sent === i ? detailLoading : false}
                      detailError={selection?.sent === i ? detailError : null}
                      onCloseDetail={() => setSelection(null)}
                      onSpeak={(t) => void doSpeak(t)}
                    />
                  ))}
                </div>
                {analyzing ? (
                  <div className="ja-seg-loading">
                    <span className="ja-spinner" /> 解析中…（{progress.done}/{progress.total} 區塊）
                  </div>
                ) : null}
              </fieldset>
            ) : null}
          </div>

          {chatPresence.mounted ? (
            <div className="ja-chat-col">
              <ChatPanel
                closing={chatPresence.closing}
                messages={chatMessages}
                input={chatInput}
                streaming={chatStreaming}
                onInput={setChatInput}
                onSend={handleChatSend}
                onClear={() => setChatMessages([])}
                onClose={() => setChatOpen(false)}
              />
            </div>
          ) : null}
        </div>
      </div>

      {historyPresence.mounted ? (
        <HistoryPanel
          items={historyOn ? historyItems : []}
          enabled={historyOn}
          closing={historyPresence.closing}
          onToggleEnabled={(on) => void toggleHistory(on)}
          onRestore={(id) => {
            // 還原後直接回到主畫面看結果；刪除則留在彈窗裡繼續整理
            setHistoryOpen(false);
            void restoreHistory(id);
          }}
          onDelete={(id) => void deleteHistory(id)}
          onClearAll={() => void clearHistory()}
          onClose={() => setHistoryOpen(false)}
        />
      ) : null}

      {settingsPresence.mounted ? (
        <SettingsModal
          config={config}
          onSave={onSaveSettings}
          onClearKeys={onClearKeys}
          closing={settingsPresence.closing}
          onClose={() => setSettingsOpen(false)}
        />
      ) : null}

      <Toasts items={toasts} />
    </div>
  );
};

export default JapaneseAnalyzer;

// 解析快取與歷史紀錄的本機儲存（IndexedDB）。
//
// 為什麼不用 localStorage：一篇長文的解析 JSON 就可能幾十 KB，localStorage 約 5 MB 且同步阻塞。
//
// 三個 object store：
//   - cache        解析塊與點詞詳解的結果，key 是 historyLogic 組出的字串再取 SHA-256
//   - history      歷史清單的「摘要」（標題、時間、句數…），開清單只讀這個，很輕
//   - historyBody  還原用的完整內容（原文、上下文、所有句子的解析）
//
// 所有函式都吞掉例外、回傳安全的預設值：IndexedDB 不可用（隱私模式、被封鎖、配額滿）時，
// 工具退回只用記憶體快取，照常運作，只是重新整理後不保留。

import { hashKey, historyTitle, pickEvictions } from "./historyLogic";
import { record, str, toChunk } from "./normalize";
import type { PromptMode, SentenceAnalysis } from "./types";

const DB_NAME = "ja-analyzer";
const DB_VERSION = 1;
const CACHE = "cache";
const HISTORY = "history";
const BODY = "historyBody";

/** 快取最多保留幾筆（依最後使用時間淘汰最舊的） */
export const CACHE_LIMIT = 300;
/** 歷史清單最多保留幾筆 */
export const HISTORY_LIMIT = 50;

const PROMPT_MODES: readonly PromptMode[] = ["standard", "beginner", "advanced"];

export interface HistoryMeta {
  id: string;
  title: string;
  promptMode: PromptMode;
  model: string;
  sentenceCount: number;
  createdAt: number;
  updatedAt: number;
}

export interface HistoryBody {
  id: string;
  input: string;
  context: string;
  sentences: SentenceAnalysis[];
}

export interface HistorySaveInput {
  input: string;
  context: string;
  promptMode: PromptMode;
  model: string;
  sentences: SentenceAnalysis[];
  /** historyLogic.historyIdentity 的結果 */
  identity: string;
}

/* ───────── IndexedDB 的 Promise 包裝 ───────── */

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  const p = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB 不可用"));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.addEventListener("upgradeneeded", () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(CACHE)) {
        db.createObjectStore(CACHE, { keyPath: "id" }).createIndex("lastUsed", "lastUsed");
      }
      if (!db.objectStoreNames.contains(HISTORY)) {
        db.createObjectStore(HISTORY, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(BODY)) {
        db.createObjectStore(BODY, { keyPath: "id" });
      }
    });
    req.addEventListener("success", () => resolve(req.result));
    req.addEventListener("error", () => reject(req.error ?? new Error("IndexedDB 開啟失敗")));
  });
  // 失敗不要卡住：下次呼叫再試一次
  dbPromise = p.catch((e: unknown) => {
    dbPromise = null;
    throw e;
  });
  return dbPromise;
}

function done(req: IDBRequest): Promise<unknown> {
  return new Promise((resolve, reject) => {
    req.addEventListener("success", () => resolve(req.result));
    req.addEventListener("error", () => reject(req.error ?? new Error("IndexedDB 請求失敗")));
  });
}

function committed(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.addEventListener("complete", () => resolve());
    tx.addEventListener("abort", () => reject(tx.error ?? new Error("IndexedDB 交易中止")));
    tx.addEventListener("error", () => reject(tx.error ?? new Error("IndexedDB 交易失敗")));
  });
}

/* ───────── 快取 ───────── */

/** 取快取（原始值，呼叫端自己用 normalize 收窄）；順手更新最後使用時間 */
export async function cacheGet(rawKey: string): Promise<unknown> {
  try {
    const id = await hashKey(rawKey);
    const db = await openDb();
    const rec = record(await done(db.transaction(CACHE).objectStore(CACHE).get(id)));
    if (!("value" in rec)) return undefined;
    // 更新 lastUsed 不必等它完成
    const tx = db.transaction(CACHE, "readwrite");
    tx.objectStore(CACHE).put({ ...rec, lastUsed: Date.now() });
    void committed(tx).catch(() => undefined);
    return rec.value;
  } catch {
    return undefined;
  }
}

export async function cachePut(rawKey: string, kind: "parse" | "detail", value: unknown) {
  try {
    const id = await hashKey(rawKey);
    const db = await openDb();
    const tx = db.transaction(CACHE, "readwrite");
    const store = tx.objectStore(CACHE);
    store.put({ id, kind, value, lastUsed: Date.now() });
    // 超過上限：沿著 lastUsed 索引由舊到新，只讀 key（不載入值），刪掉多出來的
    const total = Number(await done(store.count()));
    let excess = total - CACHE_LIMIT;
    if (excess > 0) {
      const cursorReq = store.index("lastUsed").openKeyCursor();
      cursorReq.addEventListener("success", () => {
        const cursor = cursorReq.result;
        if (!cursor || excess <= 0) return;
        store.delete(cursor.primaryKey);
        excess--;
        cursor.continue();
      });
    }
    await committed(tx);
  } catch {
    /* 存不進去就算了：記憶體快取仍然有效 */
  }
}

/* ───────── 歷史紀錄 ───────── */

function toMeta(input: unknown): HistoryMeta | null {
  const r = record(input);
  const id = str(r.id);
  if (!id) return null;
  return {
    id,
    title: str(r.title),
    promptMode: PROMPT_MODES.find((m) => m === r.promptMode) ?? "standard",
    model: str(r.model),
    sentenceCount: typeof r.sentenceCount === "number" ? r.sentenceCount : 0,
    createdAt: typeof r.createdAt === "number" ? r.createdAt : 0,
    updatedAt: typeof r.updatedAt === "number" ? r.updatedAt : 0,
  };
}

/** 最新的在前 */
export async function historyList(): Promise<HistoryMeta[]> {
  try {
    const db = await openDb();
    const all = await done(db.transaction(HISTORY).objectStore(HISTORY).getAll());
    if (!Array.isArray(all)) return [];
    return all
      .map((x: unknown) => toMeta(x))
      .filter((m): m is HistoryMeta => m !== null)
      .toSorted((a, b) => b.updatedAt - a.updatedAt);
  } catch {
    return [];
  }
}

export async function historyLoad(id: string): Promise<HistoryBody | null> {
  try {
    const db = await openDb();
    const r = record(await done(db.transaction(BODY).objectStore(BODY).get(id)));
    if (str(r.id) !== id) return null;
    return {
      id,
      input: str(r.input),
      context: str(r.context),
      sentences: toChunk({ sentences: r.sentences }).sentences,
    };
  } catch {
    return null;
  }
}

/** 新增或更新一筆（同一 identity 只會有一筆）；回傳是否成功 */
export async function historySave(entry: HistorySaveInput): Promise<boolean> {
  try {
    const id = await hashKey(entry.identity);
    const db = await openDb();
    const now = Date.now();
    const tx = db.transaction([HISTORY, BODY], "readwrite");
    const metaStore = tx.objectStore(HISTORY);
    const prev = toMeta(await done(metaStore.get(id)));
    const meta: HistoryMeta = {
      id,
      title: historyTitle(entry.input),
      promptMode: entry.promptMode,
      model: entry.model,
      sentenceCount: entry.sentences.length,
      createdAt: prev?.createdAt ?? now,
      updatedAt: now,
    };
    metaStore.put(meta);
    tx.objectStore(BODY).put({
      id,
      input: entry.input,
      context: entry.context,
      sentences: entry.sentences,
    });
    // 清單超過上限就刪最舊的（摘要很小，整批讀出來挑即可）
    const all = await done(metaStore.getAll());
    const items = (Array.isArray(all) ? all : [])
      .map((x: unknown) => toMeta(x))
      .filter((m): m is HistoryMeta => m !== null)
      .map((m) => ({ id: m.id, lastUsed: m.updatedAt }));
    for (const old of pickEvictions(items, HISTORY_LIMIT)) {
      metaStore.delete(old);
      tx.objectStore(BODY).delete(old);
    }
    await committed(tx);
    return true;
  } catch {
    return false;
  }
}

export async function historyDelete(id: string): Promise<void> {
  try {
    const db = await openDb();
    const tx = db.transaction([HISTORY, BODY], "readwrite");
    tx.objectStore(HISTORY).delete(id);
    tx.objectStore(BODY).delete(id);
    await committed(tx);
  } catch {
    /* 忽略 */
  }
}

/** 清掉快取與全部歷史（關閉「保存紀錄」或按「全部清除」時） */
export async function clearAllStored(): Promise<void> {
  try {
    const db = await openDb();
    const tx = db.transaction([CACHE, HISTORY, BODY], "readwrite");
    tx.objectStore(CACHE).clear();
    tx.objectStore(HISTORY).clear();
    tx.objectStore(BODY).clear();
    await committed(tx);
  } catch {
    /* 忽略 */
  }
}

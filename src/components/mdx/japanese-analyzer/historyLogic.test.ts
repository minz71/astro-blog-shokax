// @vitest-environment node
// 純邏輯不需要 DOM；hashKey 用的 crypto.subtle 在 node 環境原生就有
import { describe, expect, it } from "vitest";
import {
  detailCacheKey,
  formatWhen,
  hashKey,
  historyIdentity,
  historyTitle,
  parseCacheKey,
  pickEvictions,
} from "./historyLogic";

const parseBase = {
  baseUrl: "https://api.example.com/v1",
  model: "m1",
  targetLang: "zh-TW",
  prompt: "standard|",
  context: "",
  chunk: "今日はいい天気ですね。",
};

describe("parseCacheKey", () => {
  it("同樣條件得到同一個 key，端點與模型前後空白不影響", () => {
    expect(parseCacheKey(parseBase)).toBe(
      parseCacheKey({ ...parseBase, baseUrl: ` ${parseBase.baseUrl} `, model: "m1 " }),
    );
  });

  it("任何會改變輸出的條件不同，key 就不同", () => {
    const base = parseCacheKey(parseBase);
    for (const patch of [
      { baseUrl: "https://other.example.com/v1" },
      { model: "m2" },
      { targetLang: "en" },
      { prompt: "advanced|" },
      { context: "遊戲台詞" },
      { chunk: "今日はいい天気だね。" },
    ]) {
      expect(parseCacheKey({ ...parseBase, ...patch })).not.toBe(base);
    }
  });

  it("欄位邊界不會因為內容含分隔字元而撞 key", () => {
    const a = parseCacheKey({ ...parseBase, context: "a|b", chunk: "c" });
    const b = parseCacheKey({ ...parseBase, context: "a", chunk: "b|c" });
    expect(a).not.toBe(b);
  });

  it("解析與詳解的 key 不會互撞", () => {
    const detail = detailCacheKey({
      baseUrl: parseBase.baseUrl,
      model: parseBase.model,
      targetLang: parseBase.targetLang,
      prompt: parseBase.prompt,
      context: parseBase.context,
      sentence: parseBase.chunk,
      word: "",
    });
    expect(detail).not.toBe(parseCacheKey(parseBase));
  });
});

describe("historyIdentity", () => {
  it("忽略前後空白，但程度或上下文不同就是不同筆", () => {
    const id = historyIdentity("今日は。", "", "standard");
    expect(historyIdentity("  今日は。\n", " ", "standard")).toBe(id);
    expect(historyIdentity("今日は。", "", "beginner")).not.toBe(id);
    expect(historyIdentity("今日は。", "歌詞", "standard")).not.toBe(id);
  });
});

describe("historyTitle", () => {
  it("取第一個非空行", () => {
    expect(historyTitle("\n\n  一行目\n二行目")).toBe("一行目");
  });

  it("過長截斷並加刪節號，以字元而非 UTF-16 單位計算", () => {
    expect(historyTitle("あいうえお", 3)).toBe("あいう…");
    expect(historyTitle("𠮷𠮷𠮷𠮷", 2)).toBe("𠮷𠮷…");
    expect(historyTitle("あいう", 3)).toBe("あいう");
  });

  it("全空白回傳空字串", () => {
    expect(historyTitle("  \n \n")).toBe("");
  });
});

describe("pickEvictions", () => {
  it("沒超過上限不刪", () => {
    expect(pickEvictions([{ id: "a", lastUsed: 1 }], 1)).toEqual([]);
  });

  it("保留最新的 limit 筆，回傳其餘的 id", () => {
    const items = [
      { id: "old", lastUsed: 1 },
      { id: "new", lastUsed: 3 },
      { id: "mid", lastUsed: 2 },
    ];
    expect(pickEvictions(items, 2)).toEqual(["old"]);
    expect(pickEvictions(items, 0).toSorted()).toEqual(["mid", "new", "old"]);
  });

  it("不改動傳入的陣列", () => {
    const items = [
      { id: "b", lastUsed: 1 },
      { id: "a", lastUsed: 2 },
    ];
    pickEvictions(items, 1);
    expect(items.map((x) => x.id)).toEqual(["b", "a"]);
  });
});

describe("formatWhen", () => {
  const now = new Date(2026, 11, 11, 15, 30).getTime();

  it("一分鐘內是剛剛，一小時內以分鐘計", () => {
    expect(formatWhen(now - 10_000, now)).toBe("剛剛");
    expect(formatWhen(now - 5 * 60_000, now)).toBe("5 分鐘前");
  });

  it("同一天以小時計，前一天是昨天", () => {
    expect(formatWhen(new Date(2026, 11, 11, 9, 0).getTime(), now)).toBe("6 小時前");
    expect(formatWhen(new Date(2026, 11, 10, 23, 0).getTime(), now)).toBe("昨天");
  });

  it("更早的顯示日期，跨年才帶年份", () => {
    expect(formatWhen(new Date(2026, 1, 3).getTime(), now)).toBe("02/03");
    expect(formatWhen(new Date(2025, 11, 31).getTime(), now)).toBe("2025/12/31");
  });

  it("未來時間（時鐘誤差）當成剛剛", () => {
    expect(formatWhen(now + 60_000, now)).toBe("剛剛");
  });
});

describe("hashKey", () => {
  it("固定長度的十六進位，相同輸入相同輸出", async () => {
    const a = await hashKey("今日は");
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(await hashKey("今日は")).toBe(a);
    expect(await hashKey("今日わ")).not.toBe(a);
  });
});

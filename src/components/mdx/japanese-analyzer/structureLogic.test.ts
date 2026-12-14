// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  bracketSpans,
  bracketTree,
  findTokenSpan,
  fullwidthWave,
  nestBrackets,
} from "./structureLogic";

const b = (text: string) => ({ text, role: "r" });

describe("nestBrackets", () => {
  it("被包住的子句排在父句下面並加一層深度", () => {
    const out = nestBrackets([
      b("花占いで花弁をむしる"),
      b("乙女が花占いで花弁をむしる"),
      b("恋をダイスで決める"),
    ]);
    expect(out.map((o) => [o.bracket.text, o.depth])).toEqual([
      ["乙女が花占いで花弁をむしる", 0],
      ["花占いで花弁をむしる", 1],
      ["恋をダイスで決める", 0],
    ]);
  });

  it("多層包含時取最小的包含者當父節點", () => {
    const out = nestBrackets([b("まともな"), b("まともなヤツは"), b("まともなヤツはバイト先で")]);
    expect(out.map((o) => [o.bracket.text, o.depth])).toEqual([
      ["まともなヤツはバイト先で", 0],
      ["まともなヤツは", 1],
      ["まともな", 2],
    ]);
  });

  it("互不包含時維持原順序、全部在第 0 層", () => {
    const out = nestBrackets([b("A"), b("B"), b("C")]);
    expect(out.map((o) => o.depth)).toEqual([0, 0, 0]);
    expect(out.map((o) => o.bracket.text)).toEqual(["A", "B", "C"]);
  });

  it("文字相同的重複片段當兄弟，不會互為父子或遺漏", () => {
    const out = nestBrackets([b("同じ"), b("同じ")]);
    expect(out).toHaveLength(2);
    expect(out.map((o) => o.depth)).toEqual([0, 0]);
  });

  it("空字串不會被當成任何片段的子句", () => {
    const out = nestBrackets([b(""), b("文")]);
    expect(out.map((o) => o.depth)).toEqual([0, 0]);
  });
});

describe("fullwidthWave", () => {
  it("半形與全角波浪號都換成「〜」", () => {
    expect(fullwidthWave("~が如く")).toBe("〜が如く");
    expect(fullwidthWave("～のだ")).toBe("〜のだ");
    expect(fullwidthWave("〜ずに")).toBe("〜ずに");
  });
});

describe("findTokenSpan", () => {
  const words = ["君", "が", "僕", "に", "見せてくれた", "\n", "世界", "は", "綺麗", "だった"];

  it("找出片段涵蓋的詞，忽略換行與空白差異", () => {
    expect(findTokenSpan(words, "君が僕に見せてくれた")).toEqual({ start: 0, end: 5 });
    expect(findTokenSpan(words, "見せてくれた 世界")).toEqual({ start: 4, end: 7 });
  });

  it("片段只蓋到詞的一部分時，整個詞都算進去", () => {
    expect(findTokenSpan(words, "せてくれた世")).toEqual({ start: 4, end: 7 });
  });

  it("從指定的詞之後開始找", () => {
    const repeated = ["花", "が", "咲く", "花"];
    expect(findTokenSpan(repeated, "花", 1)).toEqual({ start: 3, end: 4 });
  });

  it("找不到或片段為空回 null", () => {
    expect(findTokenSpan(words, "存在しない")).toBeNull();
    expect(findTokenSpan(words, "  ")).toBeNull();
    expect(findTokenSpan(words, "君", 99)).toBeNull();
  });
});

describe("bracketSpans", () => {
  const words = ["世界", "を", "見せた", "君", "の", "世界"];

  it("修飾對象優先找子句之後的那一個", () => {
    expect(bracketSpans(words, { text: "世界を見せた", modifies: "君" })).toEqual({
      span: { start: 0, end: 3 },
      target: { start: 3, end: 4 },
    });
    expect(bracketSpans(words, { text: "君の", modifies: "世界" }).target).toEqual({
      start: 5,
      end: 6,
    });
  });

  it("子句之後找不到時退回整句搜尋；沒有修飾對象則 target 為 null", () => {
    expect(bracketSpans(words, { text: "君の世界", modifies: "世界" }).target).toEqual({
      start: 0,
      end: 1,
    });
    expect(bracketSpans(words, { text: "君の" }).target).toBeNull();
  });
});

const shape = (nodes: ReturnType<typeof bracketTree>): unknown =>
  nodes.map((n) => [n.bracket.text, shape(n.children)]);

describe("bracketTree", () => {
  it("依深度序列還原成樹", () => {
    const tree = bracketTree(
      nestBrackets([b("見せてくれた"), b("君が見せてくれた世界"), b("君が見せてくれた"), b("別")]),
    );
    expect(shape(tree)).toEqual([
      ["君が見せてくれた世界", [["君が見せてくれた", [["見せてくれた", []]]]]],
      ["別", []],
    ]);
  });
});

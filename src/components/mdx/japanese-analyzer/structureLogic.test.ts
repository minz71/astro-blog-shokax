// @vitest-environment node
import { describe, expect, it } from "vitest";
import { fullwidthWave, nestBrackets } from "./structureLogic";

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

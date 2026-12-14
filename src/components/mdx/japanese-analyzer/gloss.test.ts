// @vitest-environment node
import { describe, expect, it } from "vitest";
import { cardGloss } from "./gloss";

describe("cardGloss", () => {
  it("有 gloss 就直接用", () => {
    expect(cardGloss({ gloss: " 展示 ", meaning: "為我展示，給我看" })).toBe("展示");
  });

  it("舊資料沒有 gloss：取 meaning 第一個分隔符前的那段", () => {
    expect(cardGloss({ gloss: "", meaning: "為我展示，給我看" })).toBe("為我展示");
    expect(cardGloss({ gloss: "", meaning: "主題（提示話題）" })).toBe("主題");
    expect(cardGloss({ gloss: "", meaning: "世界" })).toBe("世界");
  });

  it("括號補充整段拿掉，開頭就是括號也一樣", () => {
    expect(cardGloss({ gloss: "", meaning: "（口語）不得不" })).toBe("不得不");
  });

  it("整段都在括號裡時退回原文，不印空白", () => {
    expect(cardGloss({ gloss: "", meaning: "（語氣）" })).toBe("（語氣）");
  });

  it("兩者皆空回空字串", () => {
    expect(cardGloss({ gloss: "", meaning: "" })).toBe("");
  });
});

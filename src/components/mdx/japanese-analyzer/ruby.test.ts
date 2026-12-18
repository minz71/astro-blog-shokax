// @vitest-environment node
import { describe, expect, it } from "vitest";
import { alignRuby } from "./ruby";

describe("alignRuby", () => {
  it("送假名當錨點，假名只標在漢字上", () => {
    expect(alignRuby("仄かに", "ほのかに")).toEqual([{ text: "仄", rt: "ほの" }, { text: "かに" }]);
    expect(alignRuby("温かい", "あたたかい")).toEqual([
      { text: "温", rt: "あたた" },
      { text: "かい" },
    ]);
  });

  it("漢字夾在假名之間也能拆開", () => {
    expect(alignRuby("行き来", "いきき")).toEqual([
      { text: "行", rt: "い" },
      { text: "き" },
      { text: "来", rt: "き" },
    ]);
    expect(alignRuby("お茶", "おちゃ")).toEqual([{ text: "お" }, { text: "茶", rt: "ちゃ" }]);
    expect(alignRuby("取り入れている", "とりいれている")).toEqual([
      { text: "取", rt: "と" },
      { text: "り" },
      { text: "入", rt: "い" },
      { text: "れている" },
    ]);
  });

  it("整詞都是漢字（含々）時讀音整段標上", () => {
    expect(alignRuby("胸", "むね")).toEqual([{ text: "胸", rt: "むね" }]);
    expect(alignRuby("人々", "ひとびと")).toEqual([{ text: "人々", rt: "ひとびと" }]);
  });

  it("片假名段與平假名讀音也比對得上", () => {
    expect(alignRuby("ガス代", "がすだい")).toEqual([{ text: "ガス" }, { text: "代", rt: "だい" }]);
  });

  it("沒有漢字或沒有讀音時不標", () => {
    expect(alignRuby("ほのかに", "ほのかに")).toEqual([{ text: "ほのかに" }]);
    expect(alignRuby("胸", "")).toEqual([{ text: "胸" }]);
  });

  it("讀音與送假名對不上時退回整詞一段", () => {
    expect(alignRuby("仄かに", "ほのかな")).toEqual([{ text: "仄かに", rt: "ほのかな" }]);
  });
});

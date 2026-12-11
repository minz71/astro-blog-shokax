// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  CHUNK_CHARS_DEFAULT,
  CHUNK_CHARS_MAX,
  CHUNK_CHARS_MIN,
  clampChunkChars,
  splitChunks,
} from "./segment";

/** 產生 n 個「長度約 len 字」的句子 */
const sentences = (n: number, len = 20) =>
  Array.from({ length: n }, (_, i) => `${"あ".repeat(len - 3)}${String(i).padStart(2, "0")}。`);

describe("splitChunks", () => {
  it("空白輸入回空陣列", () => {
    expect(splitChunks("  \n ")).toEqual([]);
  });

  it("不超過上限時只有一塊", () => {
    const text = sentences(10).join("");
    expect(splitChunks(text, 400)).toEqual([text]);
  });

  it("每塊不超過上限、不限塊數，且接起來等於原文", () => {
    const text = sentences(100).join(""); // 2,000 字
    const chunks = splitChunks(text, 200);
    expect(chunks.length).toBe(10);
    for (const c of chunks) expect(c.length).toBeLessThanOrEqual(200);
    expect(chunks.join("")).toBe(text);
  });

  it("只在句末標點切，不會切在句子中間", () => {
    const chunks = splitChunks(sentences(30).join(""), 100);
    for (const c of chunks) expect(c.endsWith("。")).toBe(true);
  });

  it("括號裡的句號不算句末", () => {
    const quoted = `彼は「もう帰る。明日また来る。」と言った。`;
    const filler = "い".repeat(95) + "。";
    const chunks = splitChunks(filler + quoted, 100);
    expect(chunks).toEqual([filler, quoted]);
  });

  it("改中間一句時，前面的塊不變（快取可沿用）", () => {
    const base = sentences(60);
    const edited = [...base];
    edited[45] = edited[45].replace("あ", "い");
    const a = splitChunks(base.join(""), 200);
    const b = splitChunks(edited.join(""), 200);
    expect(b.slice(0, 4)).toEqual(a.slice(0, 4));
    expect(b[4]).not.toBe(a[4]);
  });

  it("沒有標點的長段落先依換行拆", () => {
    const line = "う".repeat(60);
    const text = Array.from({ length: 5 }, () => line).join("\n");
    const chunks = splitChunks(text, 130);
    for (const c of chunks) expect(c.length).toBeLessThanOrEqual(130);
    expect(chunks.join("\n").replace(/\n+/g, "")).toBe(text.replace(/\n/g, ""));
  });

  it("連換行都沒有時依逗號、最後才硬切", () => {
    const commas = Array.from({ length: 8 }, () => "え".repeat(29) + "、").join("");
    for (const c of splitChunks(commas, 100)) expect(c.length).toBeLessThanOrEqual(100);

    const solid = "お".repeat(250);
    expect(splitChunks(solid, 100).map((c) => c.length)).toEqual([100, 100, 50]);
  });

  it("硬切不會把擴充區漢字（代理對）切成兩半", () => {
    const text = "𠮷".repeat(150);
    const chunks = splitChunks(text, 100);
    expect(chunks.map((c) => Array.from(c).length)).toEqual([100, 50]);
    expect(chunks.join("")).toBe(text);
  });
});

describe("clampChunkChars", () => {
  it("非數字回預設值", () => {
    expect(clampChunkChars(undefined)).toBe(CHUNK_CHARS_DEFAULT);
    expect(clampChunkChars("abc")).toBe(CHUNK_CHARS_DEFAULT);
    expect(clampChunkChars(Number.NaN)).toBe(CHUNK_CHARS_DEFAULT);
  });

  it("夾在允許範圍內並取整", () => {
    expect(clampChunkChars(10)).toBe(CHUNK_CHARS_MIN);
    expect(clampChunkChars(999_999)).toBe(CHUNK_CHARS_MAX);
    expect(clampChunkChars("650.6")).toBe(651);
  });
});

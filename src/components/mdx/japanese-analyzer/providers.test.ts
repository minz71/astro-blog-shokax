// @vitest-environment node
import { describe, expect, it } from "vitest";
import { credsReady, matchPreset, resolveOcrCreds } from "./providers";

const llm = { baseUrl: "https://a.example/v1", apiKey: "key-a", model: "text-model" };
const empty = { baseUrl: "", apiKey: "", model: "" };

describe("resolveOcrCreds", () => {
  it("圖片設定全空時整組沿用文字設定", () => {
    expect(resolveOcrCreds(llm, empty)).toEqual(llm);
  });

  it("只填圖片模型：沿用文字的端點與金鑰，換模型", () => {
    expect(resolveOcrCreds(llm, { ...empty, model: "vision" })).toEqual({
      ...llm,
      model: "vision",
    });
  });

  it("填了圖片端點就連金鑰一起用圖片的，不混用文字的金鑰", () => {
    const ocr = { baseUrl: "https://b.example/v1", apiKey: "", model: "" };
    expect(resolveOcrCreds(llm, ocr)).toEqual({
      baseUrl: "https://b.example/v1",
      apiKey: "",
      model: "text-model",
    });
  });
});

describe("matchPreset", () => {
  it("忽略結尾斜線與大小寫", () => {
    expect(matchPreset("https://OpenRouter.ai/api/v1/")?.id).toBe("openrouter");
  });

  it("空字串或不認得的端點回 undefined", () => {
    expect(matchPreset("")).toBeUndefined();
    expect(matchPreset("https://self-hosted.example/v1")).toBeUndefined();
  });
});

describe("credsReady", () => {
  it("三欄都要有非空白值", () => {
    expect(credsReady(llm)).toBe(true);
    expect(credsReady({ ...llm, apiKey: "  " })).toBe(false);
  });
});

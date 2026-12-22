import { describe, expect, it } from "vitest";

import { createDefaultCollage } from "./collageLayout";
import { createDefaultEdit } from "./geometry";
import { batchResultKey, collageResultKey } from "./resultKey";
import type { OutputSettings } from "./resultKey";
import { createDefaultWatermark } from "./watermarkLayout";

const settings = (patch: Partial<OutputSettings> = {}): OutputSettings => ({
  format: "webp",
  options: { quality: 80, lossless: 0 },
  watermark: createDefaultWatermark(),
  watermarkImageId: 0,
  ...patch,
});
const original = { mode: "original" } as const;

describe("batchResultKey", () => {
  const base = batchResultKey(settings(), original, createDefaultEdit());

  it("设定相同时指纹相同", () => {
    expect(batchResultKey(settings(), original, createDefaultEdit())).toBe(base);
  });

  it("格式、画质、缩放、裁切、旋转任一改变都会不同", () => {
    const edit = createDefaultEdit();
    const changed = [
      batchResultKey(settings({ format: "jpeg" }), original, edit),
      batchResultKey(settings({ options: { quality: 70, lossless: 0 } }), original, edit),
      batchResultKey(settings(), { mode: "percent", percent: 50 }, edit),
      batchResultKey(settings(), original, {
        ...edit,
        crop: { x: 0, y: 0, width: 10, height: 10 },
      }),
      batchResultKey(settings(), original, { ...edit, rotate: 90 }),
    ];
    expect(new Set([base, ...changed]).size).toBe(changed.length + 1);
  });

  it("多一笔马赛克会不同，复原后恢复；没有笔画时格子大小不算改变", () => {
    const edit = createDefaultEdit();
    const stroke = { id: 7, radius: 5, points: [1, 2] };
    const painted = { ...edit, mosaic: { block: 2, strokes: [stroke] } };
    expect(batchResultKey(settings(), original, painted)).not.toBe(base);
    const resized = { ...edit, mosaic: { block: 5, strokes: [] } };
    expect(batchResultKey(settings(), original, resized)).toBe(base);
  });

  it("没有实际效果的浮水印设定不算改变", () => {
    const watermark = createDefaultWatermark();
    watermark.mode = "text";
    expect(batchResultKey(settings({ watermark }), original, createDefaultEdit())).toBe(base);
    watermark.mode = "image";
    expect(batchResultKey(settings({ watermark }), original, createDefaultEdit())).toBe(base);
  });

  it("浮水印文字改变会不同", () => {
    const watermark = createDefaultWatermark();
    watermark.mode = "text";
    watermark.text.text = "minz";
    expect(batchResultKey(settings({ watermark }), original, createDefaultEdit())).not.toBe(base);
  });
});

describe("collageResultKey", () => {
  const a = { id: 1, edit: createDefaultEdit() };
  const b = { id: 2, edit: createDefaultEdit() };

  it("顺序、张数、版面改变都会不同", () => {
    const spec = createDefaultCollage();
    const keys = [
      collageResultKey(settings(), spec, [a, b]),
      collageResultKey(settings(), spec, [b, a]),
      collageResultKey(settings(), spec, [a]),
      collageResultKey(settings(), { ...spec, gap: 20 }, [a, b]),
    ];
    expect(new Set(keys).size).toBe(keys.length);
  });
});

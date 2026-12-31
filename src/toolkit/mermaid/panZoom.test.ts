import { describe, expect, it } from "vitest";
import {
  IDENTITY_VIEWPORT,
  MAX_SCALE,
  MIN_SCALE,
  clampPan,
  clampScale,
  fullscreenDiagramWidth,
  hiddenEdges,
  inlineDiagramWidth,
  isIdentity,
  panBy,
  toTransform,
  zoomAt,
  zoomByStep,
} from "./panZoom";

describe("clampScale", () => {
  it("限制在上下限之间", () => {
    expect(clampScale(0.01)).toBe(MIN_SCALE);
    expect(clampScale(100)).toBe(MAX_SCALE);
    expect(clampScale(1.5)).toBe(1.5);
  });

  it("非法数值回退为 1", () => {
    expect(clampScale(Number.NaN)).toBe(1);
    expect(clampScale(Number.POSITIVE_INFINITY)).toBe(MAX_SCALE);
  });
});

describe("zoomAt", () => {
  it("锚点下的内容位置保持不变", () => {
    const pointerX = 120;
    const pointerY = 80;
    const before = { scale: 1, x: 10, y: -5 };
    const after = zoomAt(before, 2, pointerX, pointerY);

    const contentBefore = {
      x: (pointerX - before.x) / before.scale,
      y: (pointerY - before.y) / before.scale,
    };
    const contentAfter = {
      x: (pointerX - after.x) / after.scale,
      y: (pointerY - after.y) / after.scale,
    };

    expect(contentAfter.x).toBeCloseTo(contentBefore.x, 10);
    expect(contentAfter.y).toBeCloseTo(contentBefore.y, 10);
  });

  it("已达上限时原样返回，不产生位移", () => {
    const atMax = { scale: MAX_SCALE, x: 3, y: 4 };
    expect(zoomAt(atMax, 2, 50, 50)).toBe(atMax);
  });

  it("按容器中心缩放", () => {
    const result = zoomByStep(IDENTITY_VIEWPORT, 2, 200, 100);
    expect(result.scale).toBe(2);
    expect(result.x).toBe(-100);
    expect(result.y).toBe(-50);
  });
});

describe("panBy 与 toTransform", () => {
  it("平移只改变位移量", () => {
    expect(panBy({ scale: 2, x: 1, y: 2 }, 10, -3)).toEqual({ scale: 2, x: 11, y: -1 });
  });

  it("输出 CSS transform 字符串", () => {
    expect(toTransform({ scale: 1.5, x: 10, y: -4 })).toBe("translate(10px, -4px) scale(1.5)");
  });

  it("识别初始视口", () => {
    expect(isIdentity(IDENTITY_VIEWPORT)).toBe(true);
    expect(isIdentity({ scale: 1, x: 1, y: 0 })).toBe(false);
  });
});

describe("inlineDiagramWidth", () => {
  const sequence = { width: 980, height: 829 };

  it("窄卡片放不下时改用可读比例", () => {
    expect(inlineDiagramWidth(sequence, 300, 332)).toBe(735);
  });

  it("宽卡片维持整图缩放", () => {
    expect(inlineDiagramWidth(sequence, 650, 682)).toBeNull();
    expect(inlineDiagramWidth(sequence, 448, 480)).toBeNull();
  });

  it("整图缩放后仍看得清楚时不改", () => {
    expect(inlineDiagramWidth({ width: 425, height: 600 }, 300, 332)).toBeNull();
    expect(inlineDiagramWidth({ width: 200, height: 100 }, 300, 332)).toBeNull();
  });

  it("尺寸未知时不改", () => {
    expect(inlineDiagramWidth({ width: 0, height: 0 }, 300, 332)).toBeNull();
    expect(inlineDiagramWidth(sequence, 0, 0)).toBeNull();
  });
});

describe("fullscreenDiagramWidth", () => {
  it("桌面上宽高都放得进画面", () => {
    const width = fullscreenDiagramWidth({ width: 980, height: 829 }, { width: 1344, height: 750 });
    expect(width).toBeCloseTo((980 * 750) / 829, 5);
  });

  it("手机上不小于可读比例", () => {
    expect(fullscreenDiagramWidth({ width: 980, height: 829 }, { width: 343, height: 725 })).toBe(
      735,
    );
  });

  it("小图放大有上限", () => {
    expect(fullscreenDiagramWidth({ width: 200, height: 100 }, { width: 1344, height: 750 })).toBe(
      300,
    );
  });

  it("尺寸未知时不改", () => {
    expect(fullscreenDiagramWidth({ width: 0, height: 0 }, { width: 100, height: 100 })).toBeNull();
    expect(fullscreenDiagramWidth({ width: 10, height: 10 }, { width: 0, height: 0 })).toBeNull();
  });
});

describe("clampPan", () => {
  const container = { width: 300, height: 600 };
  const wide = { width: 735, height: 600 };

  it("比容器宽的图只能拖到两端", () => {
    expect(clampPan({ scale: 1, x: 50, y: 0 }, wide, container).x).toBe(0);
    expect(clampPan({ scale: 1, x: -900, y: 0 }, wide, container).x).toBe(-435);
  });

  it("范围内原样返回", () => {
    const inside = { scale: 1, x: -200, y: 0 };
    expect(clampPan(inside, wide, container)).toBe(inside);
    expect(clampPan(IDENTITY_VIEWPORT, wide, container)).toBe(IDENTITY_VIEWPORT);
  });

  it("居中的小图留在容器内", () => {
    const small = { width: 100, height: 50 };
    expect(clampPan(IDENTITY_VIEWPORT, small, container)).toBe(IDENTITY_VIEWPORT);
    // 静止位置是 left = 100，左右各能移动 100
    expect(clampPan({ scale: 1, x: -500, y: -20 }, small, container)).toEqual({
      scale: 1,
      x: -100,
      y: 0,
    });
    expect(clampPan({ scale: 1, x: 500, y: 900 }, small, container)).toEqual({
      scale: 1,
      x: 100,
      y: 550,
    });
  });

  it("放大后按放大后的尺寸计算边界", () => {
    const result = clampPan({ scale: 2, x: -9999, y: -9999 }, wide, container);
    expect(result).toEqual({ scale: 2, x: -1170, y: -600 });
  });
});

describe("hiddenEdges", () => {
  const container = { width: 300, height: 600 };
  const wide = { width: 735, height: 600 };

  it("依拖曳位置回报还有内容的一侧", () => {
    expect(hiddenEdges(IDENTITY_VIEWPORT, wide, container)).toEqual({ left: false, right: true });
    expect(hiddenEdges({ scale: 1, x: -200, y: 0 }, wide, container)).toEqual({
      left: true,
      right: true,
    });
    expect(hiddenEdges({ scale: 1, x: -435, y: 0 }, wide, container)).toEqual({
      left: true,
      right: false,
    });
  });

  it("整张都看得到时没有提示", () => {
    expect(hiddenEdges(IDENTITY_VIEWPORT, { width: 300, height: 90 }, container)).toEqual({
      left: false,
      right: false,
    });
  });
});

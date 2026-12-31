/**
 * mermaid 图表的缩放/平移视口计算（纯函数，便于单测）。
 * 组件只负责把事件转成这些调用，再把结果写成 CSS transform。
 */

export interface Viewport {
  scale: number;
  x: number;
  y: number;
}

export const MIN_SCALE = 0.4;
export const MAX_SCALE = 4;

export const IDENTITY_VIEWPORT: Viewport = { scale: 1, x: 0, y: 0 };

export function clampScale(scale: number): number {
  if (Number.isNaN(scale)) return 1;
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));
}

export function isIdentity(viewport: Viewport): boolean {
  return viewport.scale === 1 && viewport.x === 0 && viewport.y === 0;
}

/**
 * 以容器内某点为锚点缩放：缩放前后该点对应的图表位置保持不变，
 * 这样滚轮缩放时光标下的内容不会漂走。
 */
export function zoomAt(
  viewport: Viewport,
  factor: number,
  pointerX: number,
  pointerY: number,
): Viewport {
  const scale = clampScale(viewport.scale * factor);
  if (scale === viewport.scale) return viewport;

  const ratio = scale / viewport.scale;
  return {
    scale,
    x: pointerX - (pointerX - viewport.x) * ratio,
    y: pointerY - (pointerY - viewport.y) * ratio,
  };
}

/** 以容器中心为锚点缩放（按钮触发时使用） */
export function zoomByStep(
  viewport: Viewport,
  factor: number,
  width: number,
  height: number,
): Viewport {
  return zoomAt(viewport, factor, width / 2, height / 2);
}

export function panBy(viewport: Viewport, deltaX: number, deltaY: number): Viewport {
  return { scale: viewport.scale, x: viewport.x + deltaX, y: viewport.y + deltaY };
}

export function toTransform(viewport: Viewport): string {
  return `translate(${viewport.x}px, ${viewport.y}px) scale(${viewport.scale})`;
}

export interface Size {
  width: number;
  height: number;
}

/** 卡片窄于这个宽度才启用「可读尺寸」，桌面排版维持整图缩放 */
export const NARROW_CARD_WIDTH = 480;
/** 整图缩放后仍不低于这个比例，就视为看得清楚，不必改成拖曳 */
export const LEGIBLE_FIT_SCALE = 0.65;
/** 整图塞不下时采用的比例：mermaid 的 16px 文字约为 12px */
export const READABLE_SCALE = 0.75;
/** 全屏时小图最多放大到这个比例 */
export const FULLSCREEN_MAX_SCALE = 1.5;

/**
 * 文章内的图表宽度（px）。
 * 返回 null 表示沿用 CSS 的等比缩放；返回数值表示图表会比容器宽，需要左右拖曳。
 */
export function inlineDiagramWidth(
  natural: Size,
  availableWidth: number,
  cardWidth: number,
): number | null {
  if (natural.width <= 0 || availableWidth <= 0) return null;
  if (cardWidth >= NARROW_CARD_WIDTH) return null;
  if (availableWidth / natural.width >= LEGIBLE_FIT_SCALE) return null;
  return natural.width * READABLE_SCALE;
}

/** 全屏时的图表宽度（px）：整张放进画面，但不小于可读比例 */
export function fullscreenDiagramWidth(natural: Size, available: Size): number | null {
  if (natural.width <= 0 || natural.height <= 0) return null;
  if (available.width <= 0 || available.height <= 0) return null;
  const contain = Math.min(
    available.width / natural.width,
    available.height / natural.height,
    FULLSCREEN_MAX_SCALE,
  );
  return natural.width * Math.max(contain, READABLE_SCALE);
}

/** 图表在未缩放时水平居中；比容器宽时靠左对齐 */
function restingLeft(diagram: Size, container: Size): number {
  return Math.max(0, (container.width - diagram.width) / 2);
}

/** 起点 position 在容器内的合法范围：放得下就不出界，放不下就不露出空白 */
function clampPosition(position: number, size: number, available: number): number {
  const slack = available - size;
  return Math.min(Math.max(0, slack), Math.max(Math.min(0, slack), position));
}

/** 限制平移范围，避免把图表拖出画面找不回来。没有越界时原样返回 */
export function clampPan(viewport: Viewport, diagram: Size, container: Size): Viewport {
  const { scale } = viewport;
  const originLeft = restingLeft(diagram, container) * scale;
  const x =
    clampPosition(viewport.x + originLeft, diagram.width * scale, container.width) - originLeft;
  const y = clampPosition(viewport.y, diagram.height * scale, container.height);
  if (x === viewport.x && y === viewport.y) return viewport;
  return { scale, x, y };
}

/** 左右两侧是否还有画面外的内容，用来显示边缘淡出提示 */
export function hiddenEdges(
  viewport: Viewport,
  diagram: Size,
  container: Size,
): { left: boolean; right: boolean } {
  const left = viewport.x + restingLeft(diagram, container) * viewport.scale;
  const right = left + diagram.width * viewport.scale;
  // 1px 容差：避免小数误差让提示闪现
  return { left: left < -1, right: right > container.width + 1 };
}

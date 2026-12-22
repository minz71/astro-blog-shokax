/**
 * 压缩对比检视器的几何。
 *
 * 全部以「画布的装置像素」为单位，所以倍率 1 就是图片一个像素对萤幕一个像素 —— 压缩
 * 痕迹要在这个倍率才看得准，用 CSS 像素算的话在高密度萤幕上会被放大而变糊。
 */

export type CompareZoom = "fit" | 1 | 2;

export const COMPARE_ZOOMS: readonly CompareZoom[] = ["fit", 1, 2];

interface Size {
  width: number;
  height: number;
}

interface Point {
  x: number;
  y: number;
}

/** 目前倍率。小图在「适合」时最多放到一个 CSS 像素，不会被撑满而变糊。 */
export function compareScale(
  zoom: CompareZoom,
  image: Size,
  viewport: Size,
  pixelRatio = 1,
): number {
  if (zoom !== "fit") return zoom;
  if (image.width <= 0 || image.height <= 0) return 1;
  return Math.min(
    Math.max(1, pixelRatio),
    viewport.width / image.width,
    viewport.height / image.height,
  );
}

function clampAxis(center: number, imageSize: number, viewportSize: number, scale: number): number {
  const half = viewportSize / 2 / scale;
  // 整张都放得下的方向固定置中，不让使用者把图拖离画面
  if (half * 2 >= imageSize) return imageSize / 2;
  return Math.min(Math.max(center, half), imageSize - half);
}

/** 把检视中心（图片座标）限制在不会露出图外空白的范围。 */
export function clampCenter(center: Point, image: Size, viewport: Size, scale: number): Point {
  return {
    x: clampAxis(center.x, image.width, viewport.width, scale),
    y: clampAxis(center.y, image.height, viewport.height, scale),
  };
}

/** 图片左上角画在画布的哪里。取整数，1:1 时才会一格对一格不糊。 */
export function imageOrigin(center: Point, viewport: Size, scale: number): Point {
  return {
    x: Math.round(viewport.width / 2 - center.x * scale),
    y: Math.round(viewport.height / 2 - center.y * scale),
  };
}

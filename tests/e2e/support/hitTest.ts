import type { Locator } from "@playwright/test";

/**
 * 元素四角与中心是否都能被点到。
 * Playwright 的 click 只检查中心点，元素被顶栏盖住一半时仍会通过，所以要自己逐点检查。
 */
export async function isFullyUncovered(locator: Locator): Promise<boolean> {
  return locator.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    const rootNode = element.getRootNode();
    // shadow 内的按钮要用 shadowRoot 查，document 只会回传宿主元素
    const root = rootNode instanceof ShadowRoot ? rootNode : document;
    const inset = 2;
    const points = [
      [rect.left + inset, rect.top + inset],
      [rect.right - inset, rect.top + inset],
      [rect.left + inset, rect.bottom - inset],
      [rect.right - inset, rect.bottom - inset],
      [rect.left + rect.width / 2, rect.top + rect.height / 2],
    ];
    return points.every(([x, y]) => root.elementFromPoint(x, y) === element);
  });
}

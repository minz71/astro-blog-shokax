import { expect, test, type Locator, type Page } from "@playwright/test";
import { isFullyUncovered } from "../support/hitTest";
import { POSTS } from "../support/routes";

const MOBILE = { width: 375, height: 812 };
const DESKTOP = { width: 1440, height: 900 };
/** 与 src/toolkit/mermaid/panZoom.ts 的 READABLE_SCALE 一致 */
const READABLE_SCALE = 0.75;

/** 示例文里的第二张图是时序图，够宽，手机上整图缩放会看不清 */
async function openWideDiagram(page: Page): Promise<Locator> {
  const response = await page.goto(POSTS.mermaidDemo);
  test.skip(response?.status() === 404, "这个分支没有 mermaid 示例文");

  const diagram = page.locator("mermaid-diagram").nth(1);
  await diagram.scrollIntoViewIfNeeded();
  await expect(diagram.locator(".stage svg")).toBeVisible();
  return diagram;
}

/** 图表的实际显示比例（1 = 原始大小） */
function renderedScale(diagram: Locator): Promise<number> {
  return diagram.locator(".stage svg").evaluate((svg) => {
    if (!(svg instanceof SVGSVGElement)) return Number.NaN;
    return svg.getBoundingClientRect().width / svg.viewBox.baseVal.width;
  });
}

async function dragHorizontally(page: Page, diagram: Locator, distance: number): Promise<void> {
  const box = await diagram.locator(".viewport").boundingBox();
  if (!box) throw new Error("viewport 不可见");
  const y = box.y + box.height / 2;
  const x = box.x + box.width / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + distance, y, { steps: 5 });
  await page.mouse.up();
}

test.describe("手机", () => {
  test.use({ viewport: MOBILE });

  test("@regression Mermaid 宽图以可读大小显示，且不撑出页面横向滚动条", async ({ page }) => {
    const diagram = await openWideDiagram(page);

    await expect.poll(() => renderedScale(diagram)).toBeCloseTo(READABLE_SCALE, 2);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test("@regression Mermaid 宽图可拖到最右端，且不会拖出画面", async ({ page }) => {
    const diagram = await openWideDiagram(page);
    const viewport = diagram.locator(".viewport");
    await expect(viewport).toHaveClass(/more-right/);
    await expect(viewport).not.toHaveClass(/more-left/);

    // 拖曳距离远超过图表宽度，验证会停在边界
    await dragHorizontally(page, diagram, -3000);
    await expect(viewport).toHaveClass(/more-left/);
    await expect(viewport).not.toHaveClass(/more-right/);

    const gap = await diagram.evaluate((host) => {
      const vp = host.shadowRoot?.querySelector(".viewport");
      const svg = host.shadowRoot?.querySelector(".stage svg");
      if (!vp || !svg) return Number.NaN;
      const inner =
        vp.getBoundingClientRect().right - parseFloat(getComputedStyle(vp).paddingRight);
      return Math.abs(inner - svg.getBoundingClientRect().right);
    });
    expect(gap).toBeLessThanOrEqual(1);
  });

  test("@regression Mermaid 全屏铺满画面，退出按钮不被顶栏遮住", async ({ page }) => {
    const diagram = await openWideDiagram(page);
    const fullscreenButton = diagram.locator("[data-act=fullscreen]");
    await fullscreenButton.click();

    await expect(fullscreenButton).toHaveAttribute("data-on", "true");
    await expect.poll(() => isFullyUncovered(fullscreenButton)).toBe(true);
    // 进场动画会从 0.95 放大到 1，动画期间量到的比例偏小，所以要轮询
    await expect.poll(() => renderedScale(diagram)).toBeGreaterThanOrEqual(READABLE_SCALE - 0.001);

    await fullscreenButton.click();
    await expect(fullscreenButton).toHaveAttribute("data-on", "false");
    await expect(diagram.locator(".mermaid-card")).toBeVisible();
    await expect(diagram.locator(".mermaid-card")).not.toHaveAttribute("popover");
    await expect.poll(() => renderedScale(diagram)).toBeCloseTo(READABLE_SCALE, 2);
  });
});

test.describe("桌面", () => {
  test.use({ viewport: DESKTOP });

  test("@regression Mermaid 全屏时整张图都在画面内", async ({ page }) => {
    const diagram = await openWideDiagram(page);
    const fullscreenButton = diagram.locator("[data-act=fullscreen]");
    await fullscreenButton.click();
    await expect.poll(() => isFullyUncovered(fullscreenButton)).toBe(true);

    const box = await diagram.locator(".stage svg").boundingBox();
    expect(box).not.toBeNull();
    expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(DESKTOP.height);
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(DESKTOP.width);

    await page.keyboard.press("Escape");
    await expect(fullscreenButton).toHaveAttribute("data-on", "false");
  });
});

import { expect, test, type Page } from "@playwright/test";
import { ROUTES } from "../support/routes";

/**
 * 显示设置（浮动工具列齿轮按钮 → 设置对话框）里的动画开关：
 * - 没手动选过时跟随系统 prefers-reduced-motion，首屏就由 <head> 脚本写进 <html data-motion>
 * - 手动切换后记在 localStorage，重新整理仍保持，且优先于系统设定；可改回跟随系统
 */
async function openSettings(page: Page) {
  const trigger = page.locator("[data-site-settings]");
  const dialog = page.locator("[data-site-settings-dialog]");
  // 工具列是 client:idle，没水合前点击没有反应，所以重试到对话框打开为止
  await expect(async () => {
    await trigger.click();
    await expect(dialog).toBeVisible({ timeout: 500 });
  }).toPass();
  return dialog;
}

test("@regression 动画开关跟随系统，手动切换后刷新仍保持，可改回跟随系统", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(ROUTES.home);

  const html = page.locator("html");
  await expect(html).toHaveAttribute("data-motion", "reduce");

  let dialog = await openSettings(page);
  const motionSwitch = dialog.locator("[data-motion-switch]");
  await expect(motionSwitch).toHaveAttribute("aria-checked", "false");

  await motionSwitch.click();
  await expect(html).toHaveAttribute("data-motion", "no-preference");
  await expect(motionSwitch).toHaveAttribute("aria-checked", "true");

  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  await page.reload();
  // 系统仍要求减少，但使用者手动开启的选择优先
  await expect(html).toHaveAttribute("data-motion", "no-preference");

  dialog = await openSettings(page);
  await dialog.locator(".site-settings-link").click();
  await expect(html).toHaveAttribute("data-motion", "reduce");
  await expect(dialog.locator("[data-motion-switch]")).toHaveAttribute("aria-checked", "false");
});

test("@regression 减少动态时无限循环的波浪停住，标题改为纯淡入", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(ROUTES.home);

  await expect(page.locator(".parallax use").first()).toHaveCSS("animation-name", "none");
  await expect(page.locator(".pjax").first()).toHaveCSS("animation-name", "motion-fade-in");

  await page.emulateMedia({ reducedMotion: "no-preference" });
  // 没手动选过：系统设定中途改变也会跟上
  await expect(page.locator("html")).toHaveAttribute("data-motion", "no-preference");
  await expect(page.locator(".parallax use").first()).toHaveCSS("animation-name", "wave");
});

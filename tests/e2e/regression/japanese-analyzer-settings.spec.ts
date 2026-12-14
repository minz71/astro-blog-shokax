import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

import { TOOLS } from "../support/routes";

/**
 * 日文解析器的設定彈窗：分頁、測試連線、未儲存變更的關閉確認。
 *
 * 不打真的 LLM：同源的假端點用 page.route 攔下來。/mock-llm 回 200、/mock-bad 回 401。
 * 金鑰只是佔位字串，不是任何真實服務的金鑰。
 */

const OK_PATH = "/mock-llm";
const BAD_PATH = "/mock-bad";

async function setup(page: Page): Promise<Locator> {
  await page.route(`**${OK_PATH}/**`, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ choices: [{ message: { role: "assistant", content: "OK" } }] }),
    }),
  );
  await page.route(`**${BAD_PATH}/**`, (route) =>
    route.fulfill({
      status: 401,
      contentType: "application/json",
      body: JSON.stringify({ error: { message: "Incorrect API key provided" } }),
    }),
  );
  const response = await page.goto(TOOLS.japaneseAnalyzer);
  expect(response?.ok()).toBeTruthy();
  const root = page.locator("#ja-analyzer-root");
  await expect(root.locator(".ja-header")).toBeVisible();
  return root;
}

async function openSettings(root: Locator): Promise<Locator> {
  await root.getByRole("button", { name: "設定", exact: true }).click();
  const modal = root.locator(".ja-modal");
  await expect(modal).toBeVisible();
  return modal;
}

async function fillProvider(modal: Locator, baseUrl: string) {
  const url = modal.getByPlaceholder("例如 https://openrouter.ai/api/v1").first();
  await url.fill(baseUrl);
  await modal.getByPlaceholder("sk-...").first().fill("placeholder-not-a-real-key");
  await modal.getByRole("textbox", { name: "模型", exact: true }).first().fill("mock-model");
}

test.describe("日文解析器：設定彈窗", () => {
  test("@regression 尚未設定時開在「API 模型」，測試連線顯示成功與失敗", async ({ page }) => {
    const root = await setup(page);
    const modal = await openSettings(root);
    const origin = new URL(page.url()).origin;

    await expect(modal.getByRole("tab", { name: "API 模型" })).toHaveAttribute(
      "aria-selected",
      "true",
    );

    // 金鑰預設隱藏，眼睛按鈕可切換
    const key = modal.getByPlaceholder("sk-...").first();
    await expect(key).toHaveAttribute("type", "password");
    await modal.getByRole("button", { name: "顯示金鑰" }).click();
    await expect(key).toHaveAttribute("type", "text");

    await fillProvider(modal, `${origin}${BAD_PATH}`);
    await modal.getByRole("button", { name: "測試連線" }).click();
    await expect(modal.locator(".ja-test-result--fail")).toContainText("401");

    // 改了憑證，舊的測試結果就清掉
    await modal
      .getByPlaceholder("例如 https://openrouter.ai/api/v1")
      .first()
      .fill(`${origin}${OK_PATH}`);
    await expect(modal.locator(".ja-test-result")).toHaveCount(0);
    await modal.getByRole("button", { name: "測試連線" }).click();
    await expect(modal.locator(".ja-test-result--ok")).toContainText("mock-model");
  });

  test("@regression 有未儲存的變更時，關閉要先確認；放棄後不會存下來", async ({ page }) => {
    const root = await setup(page);
    const modal = await openSettings(root);
    const origin = new URL(page.url()).origin;

    await expect(modal.locator(".ja-save-status")).toContainText("所有變更都已儲存");
    await fillProvider(modal, `${origin}${OK_PATH}`);
    await expect(modal.locator(".ja-save-status")).toContainText("有未儲存的變更");

    // 第一次按 × 只出現確認列，彈窗不關
    await modal.getByRole("button", { name: "關閉", exact: true }).click();
    await expect(modal).toBeVisible();
    await expect(modal.locator(".ja-save-status")).toContainText("要放棄嗎");

    await modal.getByRole("button", { name: "放棄變更" }).click();
    await expect(modal).toHaveCount(0);

    const reopened = await openSettings(root);
    await expect(
      reopened.getByPlaceholder("例如 https://openrouter.ai/api/v1").first(),
    ).toHaveValue("");
  });

  test("@regression 儲存後狀態回到已儲存；Prompt 分頁一次編一段", async ({ page }) => {
    const root = await setup(page);
    const modal = await openSettings(root);
    const origin = new URL(page.url()).origin;

    await fillProvider(modal, `${origin}${OK_PATH}`);
    await modal.getByRole("button", { name: "儲存", exact: true }).click();
    await expect(modal).toHaveCount(0);

    // 已設定好文字模型：再開啟時停在「一般」
    const again = await openSettings(root);
    await expect(again.getByRole("tab", { name: "一般" })).toHaveAttribute("aria-selected", "true");

    await again.getByRole("tab", { name: "Prompt" }).click();
    await expect(again.getByRole("textbox", { name: "解析 prompt" })).toBeVisible();
    await again.getByRole("tab", { name: "點詞詳解" }).click();
    await expect(again.getByRole("textbox", { name: "點詞詳解 prompt" })).toBeVisible();
    await expect(again.getByRole("textbox", { name: "解析 prompt" })).toHaveCount(0);

    // 沒有修改時直接關閉，不出確認列
    await again.getByRole("button", { name: "關閉", exact: true }).first().click();
    await expect(again).toHaveCount(0);
  });
});

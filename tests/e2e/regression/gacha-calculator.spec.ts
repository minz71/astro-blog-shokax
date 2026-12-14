import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

import { TOOLS } from "../support/routes";

/**
 * 转蛋计算机（奖品表、机率总和、分布表）的端对端测试。
 * 翻牌模拟另见 gacha-simulator.spec.ts。每个测试都是全新的 context，localStorage 是空的，
 * 起点就是预设的奖品表。
 */

async function openCalculator(page: Page): Promise<Locator> {
  const response = await page.goto(TOOLS.gachaCalculator);
  expect(response?.ok()).toBeTruthy();
  const tool = page.locator(".gct");
  await expect(tool).toBeVisible();
  return tool;
}

const probabilityInputs = (tool: Locator) => tool.locator('.gct-prize [data-area="prob"] input');

test.describe("转蛋计算机", () => {
  test("@regression 价值与成本可以填负数，并照负值计算", async ({ page }) => {
    const tool = await openCalculator(page);
    const value = tool.getByRole("spinbutton", { name: "「SSR 角色」的價值" });
    const cost = tool.locator("#gct-cost");
    const stat = (label: string) =>
      tool.locator(".gct-stat").filter({ hasText: label }).locator(".gct-stat-value");

    // 键盘逐字打，负号不能被吃掉
    await value.click();
    await value.press("Control+A");
    await value.pressSequentially("-30");
    await value.blur();
    await expect(value).toHaveValue("-30");
    await expect(value).not.toHaveAttribute("aria-invalid", "true");
    await expect(tool.locator(".gct-status")).toHaveCount(0);

    await cost.click();
    await cost.press("Control+A");
    await cost.pressSequentially("-10");
    await cost.blur();
    await expect(cost).toHaveValue("-10");

    // 预设抽 100 次、SSR 0.6%：期望价值 100 × 0.006 × (−30) = −18；成本 100 × (−10)
    await expect(stat("期望獲得價值")).toHaveText("-18");
    await expect(stat("投入成本")).toHaveText("-1,000");
  });

  test("@regression 机率栏位拒收负号并提示，指数记号照收", async ({ page }) => {
    const tool = await openCalculator(page);
    const probability = tool.getByRole("spinbutton", { name: "「SSR 角色」的單抽機率，百分比" });

    await probability.click();
    await probability.press("Control+A");
    await probability.pressSequentially("-");
    await expect(probability).toHaveValue("0.6");
    await expect(probability).toHaveAttribute("aria-invalid", "true");
    await expect(tool.locator(".gct-status")).toContainText("機率不能是負數");

    // 失焦后提示退场，不会一直挂到下次汇入
    await probability.blur();
    await expect(probability).not.toHaveAttribute("aria-invalid", "true");
    await expect(tool.locator(".gct-status")).toHaveCount(0);

    // 指数记号里的负号不是正负号，不能被一起拒收
    await probability.click();
    await probability.press("Control+A");
    await probability.pressSequentially("1e-5");
    await probability.blur();
    await expect(probability).toHaveValue("0.00001");
    await expect(tool.locator(".gct-status")).toHaveCount(0);
  });

  test("@regression 填起来刚好 100% 的表显示 100%，不报超标", async ({ page }) => {
    const tool = await openCalculator(page);
    await tool.getByRole("button", { name: "＋ 新增獎品" }).click();

    // 33.3 + 33.3 + 33.4：先除以 100 再用浮点相加会停在 0.9999999999999999
    const inputs = probabilityInputs(tool);
    await expect(inputs).toHaveCount(3);
    for (const [index, percent] of ["33.3", "33.3", "33.4"].entries()) {
      // oxlint-disable-next-line no-await-in-loop -- 逐栏填写本来就是依序的
      await inputs.nth(index).fill(percent);
    }
    await inputs.last().blur();

    await expect(tool.locator(".gct-prize-total")).toHaveText("機率總和 100%，什麼都沒中 0%");
    await expect(tool.locator(".gct-warn")).toHaveCount(0);
    // 模拟区的表头也不能因为误差改成「實際機率」
    await expect(tool.locator(".gct-sim-tally thead th").nth(1)).toHaveText("公告機率");
  });

  test("@regression 分布表预设收起极低机率的尾端列，可以展开再收合", async ({ page }) => {
    const tool = await openCalculator(page);
    const rows = tool.locator(".gct-dist-row");
    const more = tool.locator(".gct-dist-more");

    await expect(more).toBeVisible();
    await expect(more).toHaveAttribute("aria-expanded", "false");
    const collapsedCount = await rows.count();
    const hidden = Number(/（(\d+) 列）/.exec((await more.textContent()) ?? "")?.[1]);
    expect(hidden).toBeGreaterThan(0);
    await expect(more).toHaveText(`展開剩餘極低機率（${hidden} 列）`);

    await more.click();
    await expect(more).toHaveAttribute("aria-expanded", "true");
    await expect(rows).toHaveCount(collapsedCount + hidden);
    await expect(more).toHaveText(`收合極低機率（${hidden} 列）`);

    await more.click();
    await expect(rows).toHaveCount(collapsedCount);
  });
});

import { expect, test } from "@playwright/test";
import type { Locator, Page, Route } from "@playwright/test";

import { TOOLS } from "../support/routes";

/**
 * 日文解析器的「歷史紀錄＋持久化快取」端對端測試。
 *
 * 不打真的 LLM：設定裡填一個同源的假端點（/mock-llm），用 page.route 攔下來回固定的解析 JSON，
 * 並計算實際送出幾次請求。page.route 跨重新整理仍有效，正好用來驗證「重新整理後不重打 API」。
 * 金鑰只是佔位字串，不是任何真實服務的金鑰。
 */

const MOCK_PATH = "/mock-llm";
const SAMPLE = "君が見せてくれた世界。";

const PARSE_RESULT = {
  sentences: [
    {
      source: SAMPLE,
      translation: "你讓我看見的世界。",
      tokens: [
        { word: "君", reading: "きみ", romaji: "kimi", base: "君", pos: "代名詞", meaning: "你" },
        { word: "が", reading: "が", romaji: "ga", base: "が", pos: "助詞", meaning: "主格" },
        {
          word: "見せてくれた",
          reading: "みせてくれた",
          romaji: "misete kureta",
          base: "見せる",
          pos: "動詞",
          meaning: "為我展示",
        },
        {
          word: "世界",
          reading: "せかい",
          romaji: "sekai",
          base: "世界",
          pos: "名詞",
          meaning: "世界",
        },
      ],
      structure: { brackets: [], grammarPoints: [], notes: [] },
    },
  ],
};

/** 依請求是否要求串流，回 SSE 或一般 JSON */
async function fulfillChat(route: Route, content: string) {
  const body: unknown = route.request().postDataJSON();
  const stream =
    typeof body === "object" && body !== null && "stream" in body && body.stream === true;
  if (stream) {
    const chunk = JSON.stringify({ choices: [{ delta: { content } }] });
    await route.fulfill({
      status: 200,
      headers: { "content-type": "text/event-stream" },
      body: `data: ${chunk}\n\ndata: [DONE]\n\n`,
    });
    return;
  }
  await route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ choices: [{ message: { role: "assistant", content } }] }),
  });
}

async function setup(page: Page): Promise<{ root: Locator; calls: () => number }> {
  let count = 0;
  await page.route(`**${MOCK_PATH}/**`, async (route) => {
    count++;
    await fulfillChat(route, JSON.stringify(PARSE_RESULT));
  });

  const response = await page.goto(TOOLS.japaneseAnalyzer);
  expect(response?.ok()).toBeTruthy();
  const root = page.locator("#ja-analyzer-root");
  await expect(root.locator(".ja-header")).toBeVisible();
  return { root, calls: () => count };
}

async function configureMockProvider(page: Page, root: Locator) {
  await root.getByRole("button", { name: "設定", exact: true }).click();
  const modal = root.locator(".ja-modal");
  await expect(modal).toBeVisible();
  const origin = new URL(page.url()).origin;
  await modal
    .getByPlaceholder("例如 https://openrouter.ai/api/v1")
    .first()
    .fill(`${origin}${MOCK_PATH}`);
  await modal.getByPlaceholder("sk-...").first().fill("placeholder-not-a-real-key");
  // 以無障礙名稱完全等於「模型」定位：其他欄位的說明文字也可能提到「模型」
  await modal.getByRole("textbox", { name: "模型", exact: true }).first().fill("mock-model");
  await modal.getByRole("button", { name: "儲存", exact: true }).click();
  await expect(modal).toBeHidden();
}

async function analyze(root: Locator, text: string) {
  await root.locator(".ja-textarea").first().fill(text);
  await root.getByRole("button", { name: "解析", exact: true }).click();
  await expect(root.locator(".ja-token")).toHaveCount(PARSE_RESULT.sentences[0].tokens.length);
  await expect(root.getByRole("button", { name: "解析", exact: true })).toBeEnabled();
}

const historyPanel = (root: Locator) => root.locator(".ja-history");
const historyItems = (root: Locator) => root.locator(".ja-history-item");

/** 歷史是彈窗：開著時會蓋住主畫面，操作主畫面前要先關掉（closeHistory） */
async function openHistory(root: Locator) {
  await root.getByRole("button", { name: "歷史", exact: true }).click();
  await expect(historyPanel(root)).toBeVisible();
}

async function closeHistory(root: Locator) {
  await root.page().keyboard.press("Escape");
  await expect(historyPanel(root)).toHaveCount(0);
}

/** 保存開關與「全部清除」收在預設摺疊的「保存設定」裡，操作前先展開 */
async function openHistorySettings(root: Locator) {
  const toggle = historyPanel(root).getByRole("button", { name: "保存設定" });
  if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
}

test.describe("日文解析器：歷史紀錄與快取", () => {
  test("@regression 解析一次後，重新整理可從歷史還原，同樣內容不再呼叫 API", async ({ page }) => {
    const { root, calls } = await setup(page);
    await configureMockProvider(page, root);

    await analyze(root, SAMPLE);
    expect(calls()).toBe(1);

    await openHistory(root);
    await expect(historyItems(root)).toHaveCount(1);
    await expect(historyItems(root).first()).toContainText(SAMPLE);
    await expect(historyItems(root).first()).toContainText("1 句");
    await closeHistory(root);

    // 重新整理：記憶體快取沒了，只剩 IndexedDB
    await page.reload();
    await expect(root.locator(".ja-header")).toBeVisible();
    await openHistory(root);
    await expect(historyItems(root)).toHaveCount(1);
    await expect(root.locator(".ja-token")).toHaveCount(0);

    // 還原後彈窗自動關閉，回到主畫面看結果
    await historyItems(root).first().locator(".ja-history-open").click();
    await expect(historyPanel(root)).toHaveCount(0);
    await expect(root.locator(".ja-token")).toHaveCount(PARSE_RESULT.sentences[0].tokens.length);
    await expect(root.locator(".ja-textarea").first()).toHaveValue(SAMPLE);
    expect(calls()).toBe(1);

    // 再按一次解析：命中持久化快取，仍然不打 API，也不會在清單多出一筆
    await analyze(root, SAMPLE);
    expect(calls()).toBe(1);
    await openHistory(root);
    await expect(historyItems(root)).toHaveCount(1);
    await closeHistory(root);

    // 內容不同才會真的送出
    await analyze(root, `${SAMPLE}\n`);
    expect(calls()).toBe(1);
    await analyze(root, "別の文。");
    expect(calls()).toBe(2);
    await openHistory(root);
    await expect(historyItems(root)).toHaveCount(2);
  });

  test("@regression 刪除單筆、關閉保存會清空紀錄與快取，重新整理後仍維持關閉", async ({ page }) => {
    const { root, calls } = await setup(page);
    await configureMockProvider(page, root);

    await analyze(root, SAMPLE);
    await analyze(root, "別の文。");
    expect(calls()).toBe(2);

    await openHistory(root);
    await expect(historyItems(root)).toHaveCount(2);

    // 刪掉一筆
    await historyItems(root)
      .first()
      .getByRole("button", { name: /^刪除/ })
      .click();
    await expect(historyItems(root)).toHaveCount(1);

    // 關閉保存：清單清空、快取也清掉
    await openHistorySettings(root);
    const toggle = historyPanel(root).getByRole("checkbox", { name: "在這個瀏覽器保存紀錄" });
    await expect(toggle).toBeChecked();
    await toggle.uncheck();
    await expect(historyItems(root)).toHaveCount(0);
    await expect(historyPanel(root)).toContainText("已關閉保存");
    await closeHistory(root);

    // 關閉後再解析同一段：記憶體快取也已清掉，所以要重打
    await analyze(root, SAMPLE);
    expect(calls()).toBe(3);

    await page.reload();
    await expect(root.locator(".ja-header")).toBeVisible();
    await openHistory(root);
    await openHistorySettings(root);
    await expect(
      historyPanel(root).getByRole("checkbox", { name: "在這個瀏覽器保存紀錄" }),
    ).not.toBeChecked();
    await expect(historyItems(root)).toHaveCount(0);
    await closeHistory(root);

    // 關閉狀態下解析不會寫入任何東西：重新整理後再解析同一段仍要重打
    await analyze(root, SAMPLE);
    expect(calls()).toBe(4);
  });

  test("@regression 全部清除要按兩次確認", async ({ page }) => {
    const { root } = await setup(page);
    await configureMockProvider(page, root);
    await analyze(root, SAMPLE);

    await openHistory(root);
    await expect(historyItems(root)).toHaveCount(1);
    await openHistorySettings(root);
    await historyPanel(root).getByRole("button", { name: "全部清除" }).click();
    await expect(historyItems(root)).toHaveCount(1);
    await historyPanel(root).getByRole("button", { name: "再按一次確認清除" }).click();
    await expect(historyItems(root)).toHaveCount(0);
    await expect(historyPanel(root)).toContainText("還沒有紀錄");
  });
});

import { expect, test } from "@playwright/test";
import { TOOLS } from "../support/routes";

/**
 * 图片编辑工具的端对端测试。
 *
 * 这里刻意跑真正的 wasm 编码（不 mock），因为最容易坏掉的地方正是「wasm 能不能在
 * 建置产物里被 Worker 载到」—— 型别检查与单元测试都盖不到这一段。所以主要案例走
 * WebP（编码器只有 275KB，最快），AVIF 那份 3.4MB 的就不在 CI 里跑。
 */

/** 产生一张有内容的 PNG：纯色图会被压到几乎没有体积，量不出压缩效果。 */
async function makePngFixture(
  page: import("@playwright/test").Page,
  width = 320,
  height = 240,
  name = "fixture.png",
): Promise<{ name: string; mimeType: string; buffer: Buffer }> {
  const dataUrl = await page.evaluate(
    ({ w, h }) => {
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("no 2d context");
      // 渐层 + 杂点，让 PNG 有足够的资讯量
      const gradient = ctx.createLinearGradient(0, 0, w, h);
      gradient.addColorStop(0, "#ff5f6d");
      gradient.addColorStop(1, "#1e90ff");
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 400; i += 1) {
        ctx.fillStyle = `hsl(${(i * 7) % 360} 80% 55%)`;
        ctx.fillRect((i * 13) % w, (i * 29) % h, 6, 6);
      }
      return canvas.toDataURL("image/png");
    },
    { w: width, h: height },
  );

  return {
    name,
    mimeType: "image/png",
    buffer: Buffer.from(dataUrl.split(",")[1], "base64"),
  };
}

/**
 * 打开面板上折叠起来的设定区块。
 *
 * 面板的设定分组是原生 <details>，除了拼贴版面以外预设都关着。关起来的区块不能直接操作：
 * Chromium 对 <details> 的收合是 content-visibility: hidden，子元素不会被画出来，但
 * getBoundingClientRect() 仍然回报收合前的尺寸 —— 於是 Playwright 认为它「可见」，click
 * 会因为点不到而等到 timeout，toBeHidden() 也会失败。所以互动前一律先把区块打开。
 */
async function openSection(page: import("@playwright/test").Page, title: string): Promise<void> {
  const fold = page.locator(".iet-fold", { has: page.locator("summary", { hasText: title }) });
  await expect(fold).toBeVisible();
  if (await fold.evaluate((el) => !(el instanceof HTMLDetailsElement) || el.open)) return;
  await fold.locator("summary").click();
  await expect(fold).toHaveAttribute("open", "");
}

/**
 * 卷到画面正中央。scrollIntoViewIfNeeded 可能让画布顶端停在固定的导览列底下，
 * 之后用座标按下的滑鼠就会按到导览列上。
 */
async function centerInView(locator: import("@playwright/test").Locator): Promise<void> {
  await locator.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
}

/** 接管下载用的 <a>，取回第一个下载按钮的档案内容，数出接近纯白的像素。 */
async function countWhiteInDownload(page: import("@playwright/test").Page): Promise<number> {
  return await page.evaluate(async () => {
    let href: string | null = null;
    // oxlint-disable-next-line typescript/unbound-method -- 只是取原型方法原样放回，呼叫一律走 el.click()
    const originalClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
      href = this.href;
    };
    document.querySelector<HTMLButtonElement>('[data-testid="iet-download"]')?.click();
    HTMLAnchorElement.prototype.click = originalClick;
    if (!href) return -1;

    const bitmap = await createImageBitmap(await (await fetch(href)).blob());
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return -1;
    ctx.drawImage(bitmap, 0, 0);
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    let count = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] > 240 && data[i + 1] > 240 && data[i + 2] > 240) count += 1;
    }
    return count;
  });
}

test.describe("图片编辑工具", () => {
  // wasm 编码在 CI 的共享 runner 上会比本机慢不少
  test.slow();

  test("@regression 载入图片后可以压缩成 WebP 并取得下载连结", async ({ page }) => {
    const response = await page.goto(TOOLS.imageEditor);
    expect(response?.ok()).toBeTruthy();

    const tool = page.locator(".iet");
    await expect(tool).toBeVisible();

    const fixture = await makePngFixture(page);
    await page.locator('[data-testid="iet-file-input"]').setInputFiles(fixture);

    // 解码完成后清单会显示原始尺寸
    const list = page.locator('[data-testid="iet-list"]');
    await expect(list).toContainText("fixture.png");
    await expect(list).toContainText("320×240");

    await page.locator('[data-testid="iet-format-webp"]').click();
    // 压缩强度只剩滑桿（原本的四段预设按钮已经拿掉）
    await page.locator('[data-testid="iet-quality"]').fill("66");
    await expect(page.locator(".iet-panel")).toContainText("畫質 66");

    const process = page.locator('[data-testid="iet-process"]');
    await expect(process).toBeEnabled();
    await process.click();

    // 第一次会真的去下载 webp_enc wasm，给它宽一点的时间
    const download = page.locator('[data-testid="iet-download"]');
    await expect(download).toBeVisible({ timeout: 60_000 });

    // 压缩比徽章必须出现，且是有号百分比
    const saving = page.locator('[data-testid="iet-saving"]');
    await expect(saving).toHaveText(/^[+-±]\d+%$/);

    // 输出尺寸没被动过（这个案例没有缩放）
    await expect(list).toContainText("320×240");
  });

  test("@regression 裁切与旋转会改变预告的输出尺寸", async ({ page }) => {
    await page.goto(TOOLS.imageEditor);

    const fixture = await makePngFixture(page, 400, 200);
    await page.locator('[data-testid="iet-file-input"]').setInputFiles(fixture);

    const panel = page.locator(".iet-panel");
    // 预告的输出尺寸在「尺寸」区块里，先展开，否则这些断言是在验使用者根本看不到的字
    await openSection(page, "尺寸");
    await expect(panel).toContainText("400×200 → 400×200");

    await openSection(page, "旋轉與裁切");

    // 旋转 90 度后长宽互换
    await panel.getByRole("button", { name: "↻ 右轉" }).click();
    await expect(panel).toContainText("400×200 → 200×400");

    // 进入裁切模式后可以在预览上拉出选取范围
    await page.locator('[data-testid="iet-crop-toggle"]').click();
    const cropper = page.locator(".iet-cropper");
    await expect(cropper).toBeVisible();

    // page.mouse.* 用的是 viewport 座标而且不会自动卷动，旋转后画布变高，裁切区
    // 很容易掉到折线以下 —— 先卷进可视范围再量 boundingBox，否则拖曳会落在别的元素上
    await centerInView(cropper);
    const box = await cropper.boundingBox();
    expect(box).not.toBeNull();
    if (!box) return;

    await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.6, {
      steps: 8,
    });
    await page.mouse.up();

    await expect(page.locator(".iet-crop-box")).toBeVisible();
    // 裁切后输出尺寸必须不再是旋转后的整张 200×400。
    // 注意：字串比对会正规化空白，正则不会 —— 模板里箭头后面有换行与缩排，所以用 \s+
    await expect(panel).not.toContainText("400×200 → 200×400");
    await expect(panel).toContainText(/400×200 →\s+\d+×\d+/);
  });

  test("@regression 畫好的裁切框可以整塊搬動與拉把手微調", async ({ page }) => {
    await page.goto(TOOLS.imageEditor);

    const fixture = await makePngFixture(page, 400, 300);
    await page.locator('[data-testid="iet-file-input"]').setInputFiles(fixture);

    await openSection(page, "旋轉與裁切");
    await page.locator('[data-testid="iet-crop-toggle"]').click();

    const cropper = page.locator(".iet-cropper");
    await centerInView(cropper);
    const stage = await cropper.boundingBox();
    expect(stage).not.toBeNull();
    if (!stage) return;

    const at = (fx: number, fy: number) => ({
      x: stage.x + stage.width * fx,
      y: stage.y + stage.height * fy,
    });

    // 先畫一個框
    const from = at(0.2, 0.2);
    const to = at(0.6, 0.6);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 8 });
    await page.mouse.up();

    const cropBox = page.locator(".iet-crop-box");
    await expect(cropBox).toBeVisible();
    const drawn = await cropBox.boundingBox();
    expect(drawn).not.toBeNull();
    if (!drawn) return;

    // 把手要看得見，不然使用者不會知道框是可以動的
    await expect(page.locator(".iet-crop-handle")).toHaveCount(8);

    // ── 框內拖曳＝整塊搬動：位置要變，尺寸一格都不能變 ──
    const inside = at(0.4, 0.4);
    const shifted = at(0.5, 0.5);
    await page.mouse.move(inside.x, inside.y);
    await page.mouse.down();
    await page.mouse.move(shifted.x, shifted.y, { steps: 8 });
    await page.mouse.up();

    const moved = await cropBox.boundingBox();
    expect(moved).not.toBeNull();
    if (!moved) return;
    // 這是回歸的重點：舊版任何一次 pointerdown 都會把框清掉，框會整個消失
    expect(moved.x).toBeGreaterThan(drawn.x + 5);
    expect(moved.y).toBeGreaterThan(drawn.y + 5);
    expect(moved.width).toBeCloseTo(drawn.width, 0);
    expect(moved.height).toBeCloseTo(drawn.height, 0);

    // ── 拉右下角把手＝改大小：對角要釘住不動 ──
    const corner = { x: moved.x + moved.width, y: moved.y + moved.height };
    await page.mouse.move(corner.x, corner.y);
    await page.mouse.down();
    await page.mouse.move(corner.x - stage.width * 0.15, corner.y - stage.height * 0.15, {
      steps: 8,
    });
    await page.mouse.up();

    const resized = await cropBox.boundingBox();
    expect(resized).not.toBeNull();
    if (!resized) return;
    expect(resized.width).toBeLessThan(moved.width - 5);
    expect(resized.height).toBeLessThan(moved.height - 5);
    expect(resized.x).toBeCloseTo(moved.x, 0);
    expect(resized.y).toBeCloseTo(moved.y, 0);

    // ── 方向鍵微調：按一次只走 1 個畫面像素，框不會消失 ──
    await cropper.focus();
    await page.keyboard.press("ArrowRight");
    await expect(cropBox).toBeVisible();
    const nudged = await cropBox.boundingBox();
    expect(nudged).not.toBeNull();
    if (!nudged) return;
    expect(nudged.x).toBeGreaterThan(resized.x);
    expect(nudged.width).toBeCloseTo(resized.width, 0);

    // ── 框外單純點一下（沒拖）不該把框刪掉 ──
    const outside = at(0.03, 0.03);
    await page.mouse.click(outside.x, outside.y);
    await expect(cropBox).toBeVisible();
    const survived = await cropBox.boundingBox();
    expect(survived).not.toBeNull();
    if (!survived) return;
    expect(survived.width).toBeCloseTo(nudged.width, 0);
  });

  test("@regression 鎖 1:1 時拉到畫面邊界仍然是正方形", async ({ page }) => {
    await page.goto(TOOLS.imageEditor);

    const fixture = await makePngFixture(page, 400, 300);
    await page.locator('[data-testid="iet-file-input"]').setInputFiles(fixture);

    await openSection(page, "旋轉與裁切");
    await page.locator('[data-testid="iet-crop-toggle"]').click();
    await page.locator(".iet-panel").getByRole("button", { name: "1:1" }).click();

    const cropper = page.locator(".iet-cropper");
    await centerInView(cropper);
    const stage = await cropper.boundingBox();
    expect(stage).not.toBeNull();
    if (!stage) return;

    // 往角落拉到超出畫面：兩邊各自夾的話，比例就死在這裡
    await page.mouse.move(stage.x + stage.width * 0.05, stage.y + stage.height * 0.05);
    await page.mouse.down();
    await page.mouse.move(stage.x + stage.width * 0.99, stage.y + stage.height * 0.99, {
      steps: 8,
    });
    await page.mouse.up();

    const box = await page.locator(".iet-crop-box").boundingBox();
    expect(box).not.toBeNull();
    if (!box) return;
    expect(box.width).toBeCloseTo(box.height, 0);
  });

  test("@regression 缩放设定会套用到输出", async ({ page }) => {
    await page.goto(TOOLS.imageEditor);

    const fixture = await makePngFixture(page, 400, 300);
    await page.locator('[data-testid="iet-file-input"]').setInputFiles(fixture);

    const panel = page.locator(".iet-panel");
    await openSection(page, "尺寸");
    // 缩放方式跟面板上其他设定一样是 segmented 按钮，不是下拉选单
    await page.locator('[data-testid="iet-resize-percent"]').click();
    await panel.getByLabel("縮放百分比").fill("50");
    await expect(panel).toContainText("400×300 → 200×150");

    await page.locator('[data-testid="iet-format-jpeg"]').click();
    await page.locator('[data-testid="iet-process"]').click();

    const list = page.locator('[data-testid="iet-list"]');
    await expect(list).toContainText("200×150", { timeout: 60_000 });
  });

  test("@regression 切换浮水印模式会显示对应的设定面板", async ({ page }) => {
    await page.goto(TOOLS.imageEditor);
    const fixture = await makePngFixture(page);
    await page.locator('[data-testid="iet-file-input"]').setInputFiles(fixture);

    await openSection(page, "浮水印");
    await page.locator('[data-testid="iet-watermark-mode-text"]').click();
    await expect(page.locator('[data-testid="iet-watermark-text-input"]')).toBeVisible();
    await expect(page.locator('[data-testid="iet-watermark-image-input"]')).toBeHidden();

    await page.locator('[data-testid="iet-watermark-mode-image"]').click();
    await expect(page.locator('[data-testid="iet-watermark-image-input"]')).toBeVisible();
    await expect(page.locator('[data-testid="iet-watermark-text-input"]')).toBeHidden();

    await page.locator('[data-testid="iet-watermark-mode-tiledText"]').click();
    await expect(page.locator('[data-testid="iet-watermark-tiled-text-input"]')).toBeVisible();
    await expect(page.locator('[data-testid="iet-watermark-image-input"]')).toBeHidden();

    await page.locator('[data-testid="iet-watermark-mode-none"]').click();
    await expect(page.locator('[data-testid="iet-watermark-tiled-text-input"]')).toBeHidden();
  });

  test("@regression 文字浮水印会画在预览上，且跟处理后的档案一致", async ({ page }) => {
    await page.goto(TOOLS.imageEditor);
    const fixture = await makePngFixture(page);
    await page.locator('[data-testid="iet-file-input"]').setInputFiles(fixture);
    await expect(page.locator('[data-testid="iet-list"]')).toContainText("320×240");

    await openSection(page, "浮水印");
    await page.locator('[data-testid="iet-watermark-mode-text"]').click();
    await page.locator('[data-testid="iet-watermark-text-input"]').fill("TEST");
    await page.locator('input[aria-label="不透明度"]').fill("100");
    await page.locator("#iet-watermark-text-size").fill("18");

    // 给 canvas 重画一次的时间，再读像素确认浮水印真的画上去了（近白色像素）
    const countWhitePixels = () =>
      page.evaluate(() => {
        const canvas = document.querySelector<HTMLCanvasElement>(".iet-canvas");
        const ctx = canvas?.getContext("2d", { willReadFrequently: true });
        if (!canvas || !ctx) return 0;
        const { width, height } = canvas;
        const data = ctx.getImageData(0, 0, width, height).data;
        let count = 0;
        for (let i = 0; i < data.length; i += 4) {
          if (data[i] > 240 && data[i + 1] > 240 && data[i + 2] > 240) count += 1;
        }
        return count;
      });

    await expect
      .poll(countWhitePixels, { message: "预览画布上应该出现浮水印的白色像素" })
      .toBeGreaterThan(0);

    await page.locator('[data-testid="iet-format-png"]').click();
    await page.locator('[data-testid="iet-process"]').click();
    const download = page.locator('[data-testid="iet-download"]');
    await expect(download).toBeVisible({ timeout: 60_000 });

    // 下载按钮是 <button>，点击时才在内存里现造一个 <a> 触发下载，DOM 上没有 href
    // 可读——暂时接管 HTMLAnchorElement.prototype.click 来偷看那个 blob URL。
    // 下载出的档案要跟预览画面一样含有浮水印像素——两者共用同一段绘制管线（drawFrame）
    const whitePixelsInOutput = await page.evaluate(async () => {
      let capturedHref: string | null = null;
      // 拿原型方法只是为了原样放回去，不会解绑呼叫；点击时一律走 el.click()，this 正确
      // oxlint-disable-next-line typescript/unbound-method -- 见上一行说明
      const originalClick = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
        capturedHref = this.href;
      };
      document.querySelector<HTMLButtonElement>('[data-testid="iet-download"]')?.click();
      HTMLAnchorElement.prototype.click = originalClick;

      if (!capturedHref) return -1;
      const response = await fetch(capturedHref);
      const blob = await response.blob();
      const bitmap = await createImageBitmap(blob);
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) return -1;
      ctx.drawImage(bitmap, 0, 0);
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      let count = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i] > 240 && data[i + 1] > 240 && data[i + 2] > 240) count += 1;
      }
      return count;
    });

    expect(whitePixelsInOutput).toBeGreaterThan(0);
  });

  /**
   * WebP 的无损模式。
   *
   * 这一条测的是 libwebp 的 `lossless: 1` 有没有真的被传下去 —— 光看档案大小分不出来
   * （无损档案通常比有损大，但「有损画质拉到 100」也会变大），所以直接把输出解码回来
   * 逐像素比对。会失败的情况正是把无损实作成「quality = 100」：那样仍然走有损的 YUV
   * 转换，色度会被抽掉一半，比对必定对不上。
   */
  test("@regression WebP 無損模式輸出的像素跟來源完全一致", async ({ page }) => {
    await page.goto(TOOLS.imageEditor);

    const fixture = await makePngFixture(page, 64, 48, "lossless.png");
    await page.locator('[data-testid="iet-file-input"]').setInputFiles(fixture);
    await expect(page.locator('[data-testid="iet-list"]')).toContainText("64×48");

    await page.locator('[data-testid="iet-format-webp"]').click();
    await page.locator('[data-testid="iet-webp-lossless"]').click();
    // 无损模式下滑桿调的是压缩力气，标签要跟着换掉，别再说「畫質」
    await expect(page.locator(".iet-panel")).toContainText("壓縮力氣");

    await page.locator('[data-testid="iet-process"]').click();
    const download = page.locator('[data-testid="iet-download"]');
    await expect(download).toBeVisible({ timeout: 60_000 });

    const diff = await page.evaluate(
      async ({ w, h }) => {
        let href: string | null = null;
        // oxlint-disable-next-line typescript/unbound-method -- 只是取原型方法原样放回，呼叫一律走 el.click()
        const originalClick = HTMLAnchorElement.prototype.click;
        HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
          href = this.href;
        };
        document.querySelector<HTMLButtonElement>('[data-testid="iet-download"]')?.click();
        HTMLAnchorElement.prototype.click = originalClick;
        if (!href) return null;

        const blob = await (await fetch(href)).blob();
        const bitmap = await createImageBitmap(blob);

        // 基准不拿预览画布（那张有 devicePixelRatio 与 PREVIEW_MAX 掺在里面），
        // 而是用跟 makePngFixture 一样的画法在页面里重画一次 —— canvas 2D 在同一个
        // 浏览器里是决定性的，所以这张就是解码后应该长的样子
        const reference = document.createElement("canvas");
        reference.width = w;
        reference.height = h;
        const refCtx = reference.getContext("2d", { willReadFrequently: true });
        if (!refCtx) return null;
        const gradient = refCtx.createLinearGradient(0, 0, w, h);
        gradient.addColorStop(0, "#ff5f6d");
        gradient.addColorStop(1, "#1e90ff");
        refCtx.fillStyle = gradient;
        refCtx.fillRect(0, 0, w, h);
        for (let i = 0; i < 400; i += 1) {
          refCtx.fillStyle = `hsl(${(i * 7) % 360} 80% 55%)`;
          refCtx.fillRect((i * 13) % w, (i * 29) % h, 6, 6);
        }

        if (bitmap.width !== w || bitmap.height !== h) {
          return { type: blob.type, sameSize: false, maxDelta: -1 };
        }

        const decoded = document.createElement("canvas");
        decoded.width = w;
        decoded.height = h;
        const outCtx = decoded.getContext("2d", { willReadFrequently: true });
        if (!outCtx) return null;
        outCtx.drawImage(bitmap, 0, 0);

        const expected = refCtx.getImageData(0, 0, w, h).data;
        const actual = outCtx.getImageData(0, 0, w, h).data;
        let maxDelta = 0;
        for (let i = 0; i < expected.length; i += 1) {
          const delta = Math.abs(expected[i] - actual[i]);
          if (delta > maxDelta) maxDelta = delta;
        }
        return { type: blob.type, sameSize: true, maxDelta };
      },
      { w: 64, h: 48 },
    );

    expect(diff).not.toBeNull();
    expect(diff?.type).toBe("image/webp");
    expect(diff?.sameSize).toBe(true);
    expect(diff?.maxDelta).toBe(0);
  });

  test("@regression 裁掉右下角之後，右下角的浮水印仍然在成品裡", async ({ page }) => {
    await page.goto(TOOLS.imageEditor);
    await page
      .locator('[data-testid="iet-file-input"]')
      .setInputFiles(await makePngFixture(page, 400, 300));
    await expect(page.locator('[data-testid="iet-list"]')).toContainText("400×300");

    await openSection(page, "浮水印");
    await page.locator('[data-testid="iet-watermark-mode-text"]').click();
    await page.locator('[data-testid="iet-watermark-text-input"]').fill("TEST");
    await page.locator('input[aria-label="不透明度"]').fill("100");
    await page.locator("#iet-watermark-text-size").fill("20");

    await openSection(page, "旋轉與裁切");
    await page.locator('[data-testid="iet-crop-toggle"]').click();
    const cropper = page.locator(".iet-cropper");
    await centerInView(cropper);
    const stage = await cropper.boundingBox();
    expect(stage).not.toBeNull();
    if (!stage) return;
    await page.mouse.move(stage.x + stage.width * 0.05, stage.y + stage.height * 0.05);
    await page.mouse.down();
    await page.mouse.move(stage.x + stage.width * 0.5, stage.y + stage.height * 0.5, { steps: 8 });
    await page.mouse.up();

    await page.locator('[data-testid="iet-format-png"]').click();
    await page.locator('[data-testid="iet-process"]').click();
    await expect(page.locator('[data-testid="iet-download"]')).toBeVisible({ timeout: 60_000 });
    expect(await countWhiteInDownload(page)).toBeGreaterThan(20);
  });

  test("@regression 處理途中改格式不會混進同一批，結果會標示設定已變更", async ({ page }) => {
    await page.goto(TOOLS.imageEditor);
    await page
      .locator('[data-testid="iet-file-input"]')
      .setInputFiles([
        await makePngFixture(page, 800, 600, "a.png"),
        await makePngFixture(page, 800, 600, "b.png"),
        await makePngFixture(page, 800, 600, "c.png"),
      ]);
    const process = page.locator('[data-testid="iet-process"]');
    await expect(process).toContainText("3 張");
    await page.locator('[data-testid="iet-format-jpeg"]').click();

    // 两次点击要在同一个任务里完成，不然小图可能在改格式之前就全部做完了
    await page.evaluate(() => {
      document.querySelector<HTMLButtonElement>('[data-testid="iet-process"]')?.click();
      document.querySelector<HTMLButtonElement>('[data-testid="iet-format-webp"]')?.click();
    });

    const downloads = page.locator('[data-testid="iet-download"]');
    await expect(downloads).toHaveCount(3, { timeout: 60_000 });
    await expect(process).toContainText("開始處理");
    for (const index of [0, 1, 2]) {
      const [download] = await Promise.all([
        page.waitForEvent("download"),
        downloads.nth(index).click(),
      ]);
      expect(download.suggestedFilename()).toMatch(/\.jpg$/);
    }

    // 结果是 JPEG、目前设定是 WebP：要标出来，而且不能被「全部下載」带走
    const stale = page.locator('[data-testid="iet-stale"]');
    await expect(stale).toHaveCount(3);
    await expect(page.getByRole("button", { name: "全部下載" })).toBeDisabled();
    // 设定改回去，结果就恢复有效
    await page.locator('[data-testid="iet-format-jpeg"]').click();
    await expect(stale).toHaveCount(0);
    await expect(page.getByRole("button", { name: "全部下載" })).toBeEnabled();
  });

  test("@regression 處理途中可以取消或清空，之後仍能繼續使用", async ({ page }) => {
    await page.goto(TOOLS.imageEditor);
    const input = page.locator('[data-testid="iet-file-input"]');
    const process = page.locator('[data-testid="iet-process"]');
    const slow = await makePngFixture(page, 2400, 1800, "slow.png");
    await input.setInputFiles([slow, { ...slow, name: "slow2.png" }]);
    await expect(process).toContainText("2 張");
    // PNG 最高强度最慢，才来得及在途中按下按钮
    await page.locator('[data-testid="iet-format-png"]').click();
    await page.locator('[data-testid="iet-png-level"]').fill("6");

    await process.click();
    await page.locator('[data-testid="iet-cancel"]').click();
    await expect(process).toBeEnabled();
    await expect(process).toContainText("開始處理（2 張）");
    await expect(page.locator('[data-testid="iet-cancel"]')).toHaveCount(0);

    await process.click();
    await expect(process).toContainText("處理中");
    await page.getByRole("button", { name: "清空" }).click();
    await expect(page.locator(".iet-item")).toHaveCount(0);

    // 旧版会永远停在「處理中」，按钮再也按不下去
    await input.setInputFiles(await makePngFixture(page));
    await expect(process).toBeEnabled();
    await page.locator('[data-testid="iet-format-webp"]').click();
    await process.click();
    await expect(page.locator('[data-testid="iet-download"]')).toBeVisible({ timeout: 60_000 });
  });

  test("@regression 壓縮對比會顯示實際大小，改設定後自動更新", async ({ page }) => {
    await page.goto(TOOLS.imageEditor);
    await page
      .locator('[data-testid="iet-file-input"]')
      .setInputFiles(await makePngFixture(page, 1600, 1200));
    await page.locator('[data-testid="iet-compare-toggle"]').click();

    const size = page.locator('[data-testid="iet-compare-size"]');
    await expect(size).toContainText("WebP／畫質 80", { timeout: 60_000 });
    const before = await size.innerText();

    await page.locator('[data-testid="iet-quality"]').fill("20");
    await expect(size).toContainText("WebP／畫質 20", { timeout: 60_000 });
    expect(await size.innerText()).not.toBe(before);

    // 试压显示的大小必须就是正式输出的大小，不是估计值
    const shown = /→\s*([\d.]+ [KM]?B)/.exec(await size.innerText())?.[1];
    expect(shown).toBeTruthy();
    await page.locator('[data-testid="iet-process"]').click();
    await expect(page.locator('[data-testid="iet-download"]')).toBeVisible({ timeout: 60_000 });
    await expect(page.locator('[data-testid="iet-list"]')).toContainText(`→ ${shown}`);
  });

  test("@regression 壓縮對比可以拖分隔線、放大後移動畫面，並與裁切互斥", async ({ page }) => {
    await page.goto(TOOLS.imageEditor);
    await page
      .locator('[data-testid="iet-file-input"]')
      .setInputFiles(await makePngFixture(page, 1600, 1200));
    await page.locator('[data-testid="iet-compare-toggle"]').click();

    const handle = page.locator('[data-testid="iet-compare-handle"]');
    await expect(handle).toBeVisible({ timeout: 60_000 });
    await expect(handle).toHaveAttribute("aria-valuenow", "50");

    const view = page.locator(".iet-compare-view");
    await centerInView(view);
    const box = await view.boundingBox();
    expect(box).not.toBeNull();
    if (!box) return;
    const middle = box.y + box.height / 2;
    const dragTo = async (from: number, to: number) => {
      await page.mouse.move(box.x + box.width * from, middle);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width * to, middle, { steps: 6 });
      await page.mouse.up();
    };

    await dragTo(0.5, 0.25);
    await expect(handle).toHaveAttribute("aria-valuenow", "25");
    await handle.press("ArrowRight");
    await expect(handle).toHaveAttribute("aria-valuenow", "27");

    // 放大后拖分隔线以外的地方是移动画面：分隔线不动，画面内容要变
    const snapshot = () =>
      view
        .locator("canvas")
        .evaluate((el) => (el instanceof HTMLCanvasElement ? el.toDataURL() : ""));
    await page.locator('[data-testid="iet-compare-zoom-2"]').click();
    const fitted = await snapshot();
    await expect.poll(snapshot).not.toBe("");
    await dragTo(0.8, 0.5);
    await expect.poll(snapshot).not.toBe(fitted);
    await expect(handle).toHaveAttribute("aria-valuenow", "27");

    // 裁切需要完整画面，打开裁切就离开对比
    await openSection(page, "旋轉與裁切");
    await page.locator('[data-testid="iet-crop-toggle"]').click();
    await expect(page.locator('[data-testid="iet-compare"]')).toHaveCount(0);
    await expect(page.locator(".iet-cropper")).toBeVisible();
  });

  test("@regression 馬賽克塗過的地方在輸出檔裡真的被遮住，旋轉後仍蓋在同一處", async ({ page }) => {
    await page.goto(TOOLS.imageEditor);
    const fixture = await makePngFixture(page, 400, 300);
    await page.locator('[data-testid="iet-file-input"]').setInputFiles(fixture);

    await openSection(page, "馬賽克");
    const fold = page.locator(".iet-fold", { hasText: "馬賽克" });
    await page.locator('[data-testid="iet-mosaic-toggle"]').click();
    const painter = page.locator('[data-testid="iet-painter"]');
    await expect(page.locator('[data-testid="iet-list"]')).toContainText("400×300");
    await centerInView(painter);
    const box = await painter.boundingBox();
    expect(box).not.toBeNull();
    if (!box) return;

    // 在左半边横画一笔：原图座标大约是 x 40-120、y 150
    await page.mouse.move(box.x + box.width * 0.1, box.y + box.height * 0.5);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.5, { steps: 6 });
    await page.mouse.up();
    await expect(fold.locator("summary")).toContainText("1 筆");

    // 预览正下方要有工具列，手机上才不用卷到面板去复原
    await expect(page.locator('[data-testid="iet-paint-bar"]')).toBeVisible();

    // 先涂再转：左边的内容会转到上面，马赛克必须跟着过去
    await openSection(page, "旋轉與裁切");
    await page.locator(".iet-panel").getByRole("button", { name: "↻ 右轉" }).click();
    await page.locator('[data-testid="iet-format-png"]').click();
    await page.locator('[data-testid="iet-process"]').click();
    await expect(page.locator('[data-testid="iet-download"]')).toBeVisible({ timeout: 60_000 });

    const changed = await page.evaluate(
      async (sourceUrl) => {
        let href: string | null = null;
        // oxlint-disable-next-line typescript/unbound-method -- 只是取原型方法原样放回，呼叫一律走 el.click()
        const originalClick = HTMLAnchorElement.prototype.click;
        HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
          href = this.href;
        };
        document.querySelector<HTMLButtonElement>('[data-testid="iet-download"]')?.click();
        HTMLAnchorElement.prototype.click = originalClick;
        if (!href) return null;

        // 这两个函式会跟着 evaluate 序列化送进页面执行，没办法移到外层
        // oxlint-disable-next-line unicorn/consistent-function-scoping -- 见上一行说明
        const load = async (url: string) => createImageBitmap(await (await fetch(url)).blob());
        // oxlint-disable-next-line unicorn/consistent-function-scoping -- 同上
        const read = (draw: (ctx: CanvasRenderingContext2D) => void) => {
          const canvas = document.createElement("canvas");
          canvas.width = 300;
          canvas.height = 400;
          const ctx = canvas.getContext("2d", { willReadFrequently: true });
          if (!ctx) throw new Error("no 2d context");
          draw(ctx);
          return ctx.getImageData(0, 0, 300, 400).data;
        };
        const output = await load(href);
        const source = await load(sourceUrl);
        const actual = read((ctx) => ctx.drawImage(output, 0, 0));
        const expected = read((ctx) => {
          ctx.translate(150, 200);
          ctx.rotate(Math.PI / 2);
          ctx.drawImage(source, -200, -150);
        });

        const area = { left: 300, top: 400, right: 0, bottom: 0, count: 0 };
        for (let y = 0; y < 400; y += 1) {
          for (let x = 0; x < 300; x += 1) {
            const at = (y * 300 + x) * 4;
            const delta = Math.max(
              Math.abs(actual[at] - expected[at]),
              Math.abs(actual[at + 1] - expected[at + 1]),
              Math.abs(actual[at + 2] - expected[at + 2]),
            );
            if (delta <= 2) continue;
            area.left = Math.min(area.left, x);
            area.right = Math.max(area.right, x);
            area.top = Math.min(area.top, y);
            area.bottom = Math.max(area.bottom, y);
            area.count += 1;
          }
        }
        // 沿着涂过的方向取一条线：每格 8px 一个颜色，80px 里不该超过十来种
        const colors = new Set<string>();
        for (let y = 40; y < 120; y += 1) {
          const at = (y * 300 + 148) * 4;
          colors.add(`${actual[at]},${actual[at + 1]},${actual[at + 2]}`);
        }
        return { ...area, colors: colors.size };
      },
      `data:image/png;base64,${fixture.buffer.toString("base64")}`,
    );

    expect(changed).not.toBeNull();
    if (!changed) return;
    expect(changed.count).toBeGreaterThan(500);
    expect(changed.colors).toBeLessThanOrEqual(12);
    // 只有涂过的那一块变了，其他地方一个像素都不能动
    expect(changed.left).toBeGreaterThanOrEqual(125);
    expect(changed.right).toBeLessThanOrEqual(175);
    expect(changed.top).toBeGreaterThanOrEqual(15);
    expect(changed.bottom).toBeLessThanOrEqual(145);

    // 复原之后结果就过期了
    await page.locator('[data-testid="iet-mosaic-undo"]').click();
    await expect(fold.locator("summary")).not.toContainText("筆");
    await expect(page.locator('[data-testid="iet-stale"]')).toHaveCount(1);
  });

  test("@regression 手機上開始塗抹會捲回預覽，工具列也在畫面內", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(TOOLS.imageEditor);
    await page
      .locator('[data-testid="iet-file-input"]')
      .setInputFiles(await makePngFixture(page, 300, 400));
    await expect(page.locator('[data-testid="iet-list"]')).toContainText("300×400");

    await openSection(page, "馬賽克");
    const toggle = page.locator('[data-testid="iet-mosaic-toggle"]');
    // 把按钮推到画面顶端附近，预览这时已经卷出去了
    await toggle.evaluate((el) => {
      window.scrollTo({
        top: el.getBoundingClientRect().top + window.scrollY - 200,
        behavior: "instant",
      });
    });
    await expect(page.locator(".iet-stage")).not.toBeInViewport({ ratio: 0.5 });
    await toggle.click();

    await expect(page.locator('[data-testid="iet-painter"]')).toBeInViewport({ ratio: 0.9 });
    const bar = page.locator('[data-testid="iet-paint-bar"]');
    await expect(bar).toBeInViewport({ ratio: 1 });

    await bar.getByRole("button", { name: "完成" }).click();
    await expect(page.locator('[data-testid="iet-painter"]')).toHaveCount(0);
    await expect(toggle).toHaveText("開始塗抹");
  });

  /** 三张比例各不相同的图，版面差异才量得出来。 */
  async function loadThreeShapes(page: import("@playwright/test").Page) {
    await page.goto(TOOLS.imageEditor);
    await page
      .locator('[data-testid="iet-file-input"]')
      .setInputFiles([
        await makePngFixture(page, 400, 200, "wide.png"),
        await makePngFixture(page, 200, 400, "tall.png"),
        await makePngFixture(page, 300, 300, "square.png"),
      ]);
    await expect(page.locator(".iet-item")).toHaveCount(3);
    await page.locator('[data-testid="iet-mode-collage"]').click();
  }

  test("@regression 切換拼貼版面會改變輸出尺寸", async ({ page }) => {
    await loadThreeShapes(page);

    const outputSize = page.locator('[data-testid="iet-collage-output-size"]');
    await expect(outputSize).toBeVisible();

    // 网格是等大方格，三张图排成 2x2 → 正方形输出
    await page.locator('[data-testid="iet-collage-layout-grid"]').click();
    await expect(outputSize).toHaveText("1600×1600");

    // 等宽往下接：宽度维持 1600，高度是三张按比例缩放后的总和
    await page.locator('[data-testid="iet-collage-layout-vertical"]').click();
    await expect(outputSize).toHaveText("1600×5616");

    // 等高并排：高度维持 1600，宽度是总和
    await page.locator('[data-testid="iet-collage-layout-horizontal"]').click();
    await expect(outputSize).toHaveText("5616×1600");

    // 自动排版保留比例，收尾那一列刻意不拉满，所以高度跟网格不一样
    await page.locator('[data-testid="iet-collage-layout-justified"]').click();
    await expect(outputSize).toHaveText("1600×1441");
  });

  test("@regression 拼貼把多張圖合成單一輸出", async ({ page }) => {
    await loadThreeShapes(page);
    await page.locator('[data-testid="iet-collage-layout-grid"]').click();

    // 预览画布要画出合成结果
    await expect(page.locator(".iet-canvas")).toBeVisible();
    // 拼贴模式没有单张的座标系可以拉框，裁切必须停用
    await expect(page.locator('[data-testid="iet-crop-toggle"]')).toBeDisabled();

    await page.locator('[data-testid="iet-format-webp"]').click();
    await page.locator('[data-testid="iet-process"]').click();

    const collageDownload = page.locator('[data-testid="iet-collage-download"]');
    await expect(collageDownload).toHaveCount(1, { timeout: 60_000 });
    // 关键差异：拼贴只产出一个档案，不是每张一个
    await expect(page.locator('[data-testid="iet-download"]')).toHaveCount(0);

    // 下载出来的档案尺寸要跟面板上预告的一致
    const decoded = await page.evaluate(async () => {
      let href: string | null = null;
      // oxlint-disable-next-line typescript/unbound-method -- 只是取原型方法原样放回，呼叫一律走 el.click()
      const originalClick = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
        href = this.href;
      };
      document.querySelector<HTMLButtonElement>('[data-testid="iet-collage-download"]')?.click();
      HTMLAnchorElement.prototype.click = originalClick;
      if (!href) return null;

      const blob = await (await fetch(href)).blob();
      const bitmap = await createImageBitmap(blob);
      return { width: bitmap.width, height: bitmap.height, type: blob.type };
    });

    expect(decoded).not.toBeNull();
    expect(decoded?.type).toBe("image/webp");
    expect(`${decoded?.width}×${decoded?.height}`).toBe(
      await page.locator('[data-testid="iet-collage-output-size"]').innerText(),
    );
  });
});

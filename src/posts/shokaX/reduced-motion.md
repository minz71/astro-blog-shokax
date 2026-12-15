---
title: "為什麼網頁動畫不見了？聊聊 prefers-reduced-motion"
date: 2026-12-14
description: "部落格輪播突然不動，原來是使用者的系統開了「減少動態效果」。整理 prefers-reduced-motion 的原理、CSS／JS 寫法、設計取捨與測試方式。"
tags:
  - "ShokaX"
  - "無障礙"
  - "CSS"
  - "prefers-reduced-motion"
  - "瀏覽器"
categories:
  - "ShokaX"
---

[我的部落格](https://blog.minz.li)放了一些動畫特效。前陣子有人看我的網站時，圖片輪播卻停住不動。

當下第一個反應是：慘了，是不是打包壞掉、JS 報錯，還是 CSS 沒載入？

馬上打開 DevTools 一看，Console 沒有任何紅字錯誤，在我自己電腦上也是正常顯示。找了一下，才發現問題根本不在我的網頁，而是對方的系統開了「減少動態效果」（Reduce Motion），而這個部落格主題 Astro shokaX 內建的圖片輪播有支援這個設定，直接幫使用者把特效關掉了。

## 系統開了「減少動態效果」，網頁會發生什麼事？

「減少動態效果」是 **作業系統層級** 的無障礙設定。打開之後，作業系統本身會先收斂動畫（視窗開關不再縮放、切換桌面改為淡入淡出、桌布視差停止），並將這個偏好參數傳給瀏覽器。**作業系統只負責「發訊號」，並不會強制幫網頁關掉所有動畫**，動畫要不要顯示，取決於網頁開發者有沒有處理。

| 作業系統 | 設定路徑 |
| :--- | :--- |
| Windows 11 <sup>[1](#ref-1)</sup> | 設定 → 協助工具 → 視覺效果 → 關閉「動畫效果」 |
| macOS <sup>[2](#ref-2)</sup> | 系統設定 → 輔助使用 → 動態效果 → 開啟「減少動態效果」 |
| iOS / iPadOS <sup>[3](#ref-3)</sup> | 設定 → 輔助使用 → 動態效果 → 開啟「減少動態效果」 |
| Android | 設定 → 無障礙設定 → 色彩和動態 → 開啟「移除動畫」 |

在無障礙規範 WCAG 裡：

- **2.3.3 互動觸發的動畫（AAA 級）**<sup>[4](#ref-4)</sup>：使用者操作觸發的非必要動畫（例如捲動視差、點擊後的縮放轉場）要能被關閉。
- **2.2.2 暫停、停止、隱藏（A 級）**<sup>[5](#ref-5)</sup>：自動開始、持續超過 5 秒且與其他內容同時出現的動態內容（例如自動播放的輪播），需要提供暫停、停止或隱藏的方式。

## 瀏覽器怎麼抓到這個設定：prefers-reduced-motion

主流瀏覽器都已經支援 `prefers-reduced-motion`<sup>[6](#ref-6)</sup>，它只有兩個值：`no-preference`（未設定，預設）和 `reduce`（使用者要求減少動態）。

### CSS：預設靜態，確認後再加動畫

```css
/* 預設不做動畫，元素直接以最終狀態顯示 */
@media (prefers-reduced-motion: no-preference) {
  html {
    scroll-behavior: smooth;
  }

  .card {
    /* both：開始前套用 from、結束後停在 to，不會閃回原狀 */
    animation: slide-up 400ms ease-out both;
  }
}

@keyframes slide-up {
  from { opacity: 0; transform: translateY(16px); }
  to   { opacity: 1; transform: none; }
}

```


### JavaScript：啟動特效前先問一下系統

```js
// JS 端用 window.matchMedia 讀取，順便也能監聽使用者在逛網站中途切換設定的狀態
const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
let reduceMotion = mq.matches;

mq.addEventListener('change', (e) => {
  reduceMotion = e.matches;
  // 中途切換時，已經在跑的特效也要跟著停 / 開
  reduceMotion ? stopParallax() : startParallax();
});

// 捲動與自訂特效都跟著這個狀態走
element.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth' });

if (!reduceMotion) {
  startParallax();
}

```

## 在瀏覽器的開發者模式下測試

| 瀏覽器 | 測試方式 |
| :--- | :--- |
| Chrome / Edge <sup>[7](#ref-7)</sup> | 開啟 DevTools 後按下 `Ctrl+Shift+P`（macOS 為 `Cmd+Shift+P`），輸入 `Rendering` 並選擇「Show Rendering」，在 Emulate CSS media feature prefers-reduced-motion 下拉選單選擇 `prefers-reduced-motion: reduce` |
| Firefox <sup>[6](#ref-6)</sup> | 在網址列輸入 `about:config`，新增「數值」（Number）型別的 `ui.prefersReducedMotion` 並將值設為 `1` |
| Safari 16.4+ <sup>[8](#ref-8)</sup> | 開啟 Web Inspector，在「元素」（Elements）分頁點選覆寫使用者偏好（User Preference Overrides）的圖示，將 Reduce Motion 設為 On |

## 「減少動態」不等於「完全沒動畫」

網站中的動態效果有一部分是視覺裝飾，但另一大部分其實是用來傳遞介面狀態（例如送出表單、開關選單、載入中）。如果直接全部關閉，使用者反而無法確認剛才到底有沒有點擊成功。

比較合理的取捨方式如下：

* 區分動態類型，只移除高干擾效果：容易讓人暈眩的主要是大範圍位移、視差、縮放與旋轉這類動態；相較之下，單純的淡入淡出（opacity）或顏色變化通常不會造成負擔，可以保留。
* 用替代效果取代直接刪除：將側邊欄的滑入改為淡入，或是把頁面縮放轉場改為交叉淡化，可以在降低動態幅度的同時，避免畫面切換過於突兀，維持基本的操作流暢感。
* 保留原有的狀態回饋：旋轉的 loading spinner 在停用旋轉後，不代表要把載入提示一併拿掉，可以改用靜態圖示、進度文字，或節奏較慢的微幅明暗呼吸效果來替代。


## 參考資料
1. <a id="ref-1"></a>[Microsoft 支援：讓您更容易專注於工作（Windows 動畫效果）](https://support.microsoft.com/zh-tw/accessibility/windows/make-it-easier-to-focus-on-tasks)
2. <a id="ref-2"></a>[Apple 支援：自訂 Mac 螢幕上的動態效果](https://support.apple.com/zh-tw/guide/mac-help/mchlc03f57a1/mac)
3. <a id="ref-3"></a>[Apple Support: Reduce screen motion on your iPhone, iPad, or iPod touch](https://support.apple.com/en-us/111781)
4. <a id="ref-4"></a>[W3C: Understanding SC 2.3.3 Animation from Interactions](https://www.w3.org/TR/WCAG22/#animation-from-interactions)
5. <a id="ref-5"></a>[W3C: Understanding SC 2.2.2 Pause, Stop, Hide](https://www.w3.org/TR/WCAG22/#pause-stop-hide)
6. <a id="ref-6"></a>[MDN: prefers-reduced-motion](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/At-rules/@media/prefers-reduced-motion)
7. <a id="ref-7"></a>[Chrome for Developers: Emulate CSS media features](https://developer.chrome.com/docs/devtools/rendering/emulate-css?hl=en#emulate_css_media_feature_prefers-reduced-motion)
8. <a id="ref-8"></a>[WebKit Blog: WebKit Features in Safari 16.4](https://webkit.org/blog/13966/webkit-features-in-safari-16-4/)
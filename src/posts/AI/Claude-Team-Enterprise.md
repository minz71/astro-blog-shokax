---
title: "Claude Team 與 Claude Enterprise 的方案差異"
date: 2026-12-30
description: "從 Anthropic 的 IPO 公開說明書看用量計費與訂閱制的獲利邏輯，比較 Claude Team 與 Claude Enterprise 的計費、用量限制與權限差異，並附上 Enterprise 後台的實際操作畫面。"
tags:
  - "Anthropic"
  - "Claude"
  - "API"
categories:
  - "AI"
---

最近我同時在使用 Claude Team 和 Claude Enterprise，兩邊對照下來，最明顯的差別是：Enterprise 付了席位費，裡面卻不含任何用量，用多少要另外算。

為什麼同樣是 Claude，兩個方案的收費方式差這麼多？我的理解是，**Claude 用訂閱制黏住用戶，再對企業收取大量費用來維持利潤**。

會這樣想，是因為看了 Anthropic 的上市文件。Anthropic（Nasdaq: ANT）在 2026 年 11 月 19 日掛牌上市<sup>[1](#ref-1)</sup><sup>[2](#ref-2)</sup>，提交給美國證券交易委員會（SEC）的 S-1、S-1/A 和最終公開說明書<sup>[1](#ref-1)</sup><sup>[3](#ref-3)</sup>都可以公開查閱。這些資料可以看出 Anthropic 的收入從哪裡來，再比較 Team 和 Enterprise 的差異，最後附上我實際操作 Enterprise 後台的畫面。

## Anthropic 的錢從哪裡來？

公開說明書把營收分成兩類<sup>[3](#ref-3)</sup><sup>[4](#ref-4)</sup><sup>[5](#ref-5)</sup>：

- **用量計費（Consumption-based）**：用多少 Token 就付多少錢，API 就是這一類。
- **訂閱收入（Subscription）**：每個月付固定的費用。

其中用量計費近年大約占了整體營收的八成。

<figure style="text-align: center;">
  <img src="/images/AI/Claude-Team-Enterprise/Consumption-based-Subscription.avif" alt="用量計費與訂閱收入比例" style="width: 80%;" />
  <figcaption>用量計費與訂閱收入比例<sup><a href="#ref-14">[14]</a></sup></figcaption>
</figure>

### 訂閱的5小時或周用量限制用到滿，Anthropic 不會虧錢嗎？

有不少人實際算過，例如 Botfarm<sup>[7](#ref-7)</sup>、Promptster.ai<sup>[8](#ref-8)</sup>，也有人用本機日誌工具 `ccusage`<sup>[9](#ref-9)</sup> 對帳。結果是 Pro、Max、Team 這類固定月費方案如果用到滿，消耗的 Token 換算成 API 牌價，往往是月費的 **10 至 20 倍以上**。

乍看之下 Anthropic 應該虧很大，但 API 牌價並不等於成本。S-1/A 附註 8 列出，2026 年前九個月的營業成本（Cost of revenue）是 48.1 億美元，約占營收的 14.5%<sup>[15](#ref-15)</sup>。這裡面幾乎都是服務客戶的算力和基礎設施成本，換算下來推論毛利大約是 85%。照這個比例估算，等值 100～200 美元 API 牌價的用量，實際的算力成本大約只有 15～30 美元。

不過 85% 是整間公司的平均，而且還沒算付給雲端通路的費用。有分析把通路費也算進成本，估算 2026 年上半年的毛利率大約是 68%<sup>[6](#ref-6)</sup>。Anthropic 也沒有分開公布訂閱和 API 的毛利<sup>[5](#ref-5)</sup>，所以訂閱方案實際上賺多少，從外部是看不出來的。

比較確定的是，訂閱只占 Anthropic 營收的兩成左右。就算有一部分訂閱用戶用得很兇，其他八成的收入還是用多少收多少，所以我認為整體受到的影響有限。這點和 OpenAI 不太一樣。ChatGPT 起步早，將 LLM 的應用推廣到全世界，累積了大量的個人訂閱用戶，2026 年 2 月時已經超過 5,000 萬人<sup>[10](#ref-10)</sup>；Anthropic 的收入則主要來自照用量付費的客戶。

就算 Anthropic 毛利夠厚，也還是有極限。如果每個人都整天開著 Agent 跑，固定的月費遲早會不夠付算力。S-1 的風險因素（Risk Factors）提到，公司過去調整過**用量限制（usage limits）和速率限制（rate limits）**，未來也可能再調整，並且承認有些調整曾經讓外界質疑公司揭露得不夠充分<sup>[3](#ref-3)</sup>。

## Claude Team 和 Claude Enterprise 都可以看到成員的使用紀錄

兩種方案皆支援自訂 OTLP（OpenTelemetry Protocol），差別在於 Enterprise 可選擇由 Anthropic 代為保存，而 Team 只限使用 OTLP。採用 OTLP 時，只需在後台 Claude Code 的 Managed settings 填入符合 settings.json 格式的設定，即可讓客戶端將對話與使用紀錄傳送至指定端點。

```json
{
  "env": {
    "CLAUDE_CODE_ENABLE_TELEMETRY": "1",
    "OTEL_EXPORTER_OTLP_ENDPOINT": "",
    "OTEL_EXPORTER_OTLP_HEADERS": "Authorization=Bearer ",
    "OTEL_EXPORTER_OTLP_PROTOCOL": "http/protobuf",
    "OTEL_LOGS_EXPORTER": "otlp",
    "OTEL_LOG_USER_PROMPTS": "1",
    "OTEL_METRICS_EXPORTER": "otlp",
    "OTEL_RESOURCE_ATTRIBUTES": "deployment.environment=prod"
  }
}
```

詳細欄位可參考 [Claude Code settings schema](https://code.claude.com/docs/en/settings)

Enterprise 一定會被記錄，如果是 Team 方案，可以在 claude code 查看 `$HOME\.claude\remote-settings.json` 有沒有被遠端設定。

```ps1
(Get-Content "$HOME\.claude\remote-settings.json" -Raw | ConvertFrom-Json).env | Select-Object * | Format-List
```

<img src="/images/AI/Claude-Team-Enterprise/Claude-Code-Remote-Settings-Telemetry.avif" alt="在 PowerShell 查看 remote-settings.json：列出組織遠端下發的 OTLP 環境變數" title="在 PowerShell 查看 remote-settings.json：列出組織遠端下發的 OTLP 環境變數" style="width: 90%;" />

在 Anthropic 使用政策<sup>[19](#ref-19)</sup>中 High-risk AI Recommendations 的第 7 點指出，評估員工績效屬於高風險的 AI 使用行為。

> Employment — screening, ranking, advancing, or rejecting candidates; hiring; promoting or demoting; setting or changing shifts, hours, or pay; evaluating a worker’s performance or behavior, including through disciplining, suspending, or terminating a worker.<sup>[19](#ref-19)</sup>

## Claude Team 與 Claude Enterprise 方案比較

訂閱這一端可以靠用量限制控制成本，那麼企業這邊是怎麼收費的？

下表是我依 2026 年 12 月 21 日的官方說明文件和定價頁<sup>[13](#ref-13)</sup>整理的。

| 比較項目             | Claude Team<sup>[12](#ref-12)</sup>                                                                                                                | Claude Enterprise（現行用量制）<sup>[11](#ref-11)</sup>                                                                                                           |
| :------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **人數規模門檻**     | **2 至 150 席**                                                                                                                                    | **自助服務（Self-serve）：至少 20 席**<br>**銷售協助（Sales-assisted）：至少 50 席**                                                                              |
| **席位牌價**         | **Standard**：25／人／月（月繳）<br> **Premium**：125／人／月（月繳）                                                                              | **20／人／月（僅限年繳）**<sup>[13](#ref-13)</sup>                                                                                                                |
| **內含 Token 配額**  | **含配額**：<br>• Standard：Pro 單次（5 小時）額度的 **1.25 倍**<br>• Premium：Pro 單次（5 小時）額度的 **6.25 倍** <br>兩者皆設有跨模型的每週上限 | **不含配額**<br>Chat、Claude Code、Cowork 的所有 Token 一律依**標準 API 費率**另計                                                                                |
| **超額與用量計費**   | 達到上限後，可預購**超額用量額度**（Usage Credits）繼續使用                                                                                        | • 自助服務：**預先購買全組織共用的額度池**<br>• 銷售協助：**按月後付**                                                                                            |
| **身分與權限管理**   | 集中帳務管理、SSO、網域驗證、JIT 即時佈建、支出控制；角色**僅限內建角色**（User、Admin、Owner、Primary Owner）                                     | 包含 Team 的所有項目，另增：SCIM 跨網域身分識別管理、群組<sup>[16](#ref-16)</sup>、自訂角色（RBAC）<sup>[17](#ref-17)</sup>、模型存取控制<sup>[18](#ref-18)</sup> |
| **資安、稽核與合規** | 商業資料隱私保護（預設不以客戶資料訓練模型）                                                                                                       | 包含 Team 的所有項目，另增：**稽核日誌（Audit Logs）、自訂資料保留、Compliance API、Analytics API、客戶自管加密金鑰（CMEK）、僅限美國境內推論、HIPAA 就緒與 BAA** |

Team 的月費包含用量，用到上限就先停下來，要繼續用才需要加購，花費比較好預期。Enterprise 的席位費不含用量，Token 全部照 API 費率另外計算<sup>[11](#ref-11)</sup>，用得越多，Anthropic 就收得越多，這就是開頭說的，靠企業客戶來維持利潤。

那席位費買到的是什麼？Enterprise 比 Team 多出來的是<sup>[11](#ref-11)</sup>：

- **帳號與權限**：員工離職時，SCIM 可以自動撤銷權限；群組和自訂角色可以把管理權限分得更細。
- **稽核**：稽核日誌（Audit Logs）和 Compliance API 可以串接 SIEM，或留存給法務使用；Analytics API 可以用來看公司內部的導入狀況。
- **資料與法規**：可以自己管理加密金鑰（CMEK）、限定只在美國境內推論，也支援 HIPAA／BAA。

另外，如果是想解決**閒置席位**的問題，升級 Enterprise 並沒有幫助，因為每個席位還是要付固定費用。50 席以上走銷售協助，也許可以談到客製化的合約折扣；先不考慮這種情況的話，想要完全不付席位費，就只能直接用 API（Console）或向其他有提供 Claude API 的供應商購買。

## 實際看看 Enterprise 後台

接下來是我在 2026 年 12 月 22 日截的後台畫面，這個組織用的是自助服務的 Enterprise，可以和上面的表格對照著看。

### 帳單：席位和用量分開算

<img src="/images/AI/Claude-Team-Enterprise/Enterprise-Billing-Usage-Credits.avif" alt="Enterprise 帳單頁：席位數與預付的使用量額度分開列示" title="Enterprise 帳單頁：席位數與預付的使用量額度分開列示" style="width: 60%;" />

帳單頁把「席位」和「使用量額度」分成兩個區塊。這裡買了最低門檻的 20 席，但目前只用了 4 席，剩下的 16 席還是要付席位費。

### 帳戶顧問：用聊天的方式做設定

<img src="/images/AI/Claude-Team-Enterprise/Enterprise-Account-Advisor-Onboarding.avif" alt="帳戶顧問（測試版）會先詢問管理員的角色，再決定從哪裡開始設定" title="帳戶顧問（測試版）會先詢問管理員的角色，再決定從哪裡開始設定" style="width: 90%;" />

組織設定裡有一個還在測試版的「帳戶顧問」，它會先問你的角色和組織狀況，再依目前的設定給建議。

<img src="/images/AI/Claude-Team-Enterprise/Enterprise-Account-Advisor-Setup-Advice.avif" alt="詢問從 Team 轉到 Enterprise 需要設定什麼，帳戶顧問列出餘額、支出上限與待開啟的功能" title="詢問從 Team 轉到 Enterprise 需要設定什麼，帳戶顧問列出餘額、支出上限與待開啟的功能" style="width: 50%;" />

我問它：之前用的是 Team，換到 Enterprise 要設定什麼？它最先提醒的就是用量計費：席位本身不含用量，餘額用完之後，大家就沒辦法用 Claude 了。它也順便列出目前的狀態，像是組織每月上限 2,000 美元、每人預設 100 美元，還有網頁搜尋沒有開啟。

> **官方的「顧問」也會答錯**
>
> 圖中帳戶顧問說「群組、自訂角色、SSO 是 Enterprise 才有的」，這句話只對了一部分。群組和自訂角色確實是 Enterprise 才有<sup>[16](#ref-16)</sup><sup>[17](#ref-17)</sup>，但官方說明寫得很清楚，Team 也支援 SSO<sup>[12](#ref-12)</sup>。
>
> **就算是 Claude 官方自己做的顧問，回答的還是自家方案的問題，一樣有可能答錯。**

### 群組與自訂角色：誰可以管什麼

<img src="/images/AI/Claude-Team-Enterprise/Enterprise-Create-Group.avif" alt="建立群組：指派角色，並設定誰能看到群組、共用資源與查看成員" title="建立群組：指派角色，並設定誰能看到群組、共用資源與查看成員" style="width: 90%;" />

群組就是把一群成員放在一起，共用同樣的角色。建立時可以順便指派角色，也可以分別設定誰能探索這個群組、誰能把資源共用給群組，以及誰能查看群組成員。

<img src="/images/AI/Claude-Team-Enterprise/Enterprise-Create-Role-Admin-Permissions.avif" alt="建立自訂角色：每個管理區域可分別設為無存取權、可檢視或可管理" title="建立自訂角色：每個管理區域可分別設為無存取權、可檢視或可管理" style="width: 90%;" />

自訂角色則是把管理權限拆成帳單、分析、隱私權、使用者管理等區域，每一區都可以選「無存取權」、「可檢視」或「可管理」。例如想讓財務同事處理帳單，只要開放帳單的權限就好，不需要給到擁有者。

### 模型存取權：決定大家能用哪些模型

<img src="/images/AI/Claude-Team-Enterprise/Enterprise-Model-Access.avif" alt="模型存取權：逐一啟用模型，並設定最高投入程度" style="width: 50%;" title="模型存取權：逐一設定啟用模型"/>

Enterprise 可以逐一決定組織能用哪些模型，也可以限制每個模型的最高投入程度（effort）<sup>[18](#ref-18)</sup>。圖中的模型都是開啟的，能設定投入程度的也都是「無限制」。

## 參考資料

1. <a id="ref-1"></a>[SEC EDGAR: Anthropic, PBC — Form 424(b)(4) Final Prospectus](https://www.sec.gov/Archives/edgar/data/2130357/000162828026074944/anthropicpbc-424b4.htm)
2. <a id="ref-2"></a>[Euronext Financial News: Anthropic valued at \$1.5 trillion as IPO raises record \$81 billion](https://live.euronext.com/en/financial-news/anthropic-valued-15-trillion-ipo-raises-record-81-billion)
3. <a id="ref-3"></a>[SEC EDGAR: Anthropic, PBC — Form S-1/A-1 Amendment](https://www.sec.gov/Archives/edgar/data/2130357/000162828026068676/anthropicpbc-sx1ax1.htm)
4. <a id="ref-4"></a>[SEC-API.io: Anthropic (ANT) S-1 and S-1/A IPO Filings Analysis: Q3 2026](https://sec-api.io/insights/anthropic-ant-s-1-and-s-1-a-ipo-filings-analysis-q3-2026-revenue-17-0bn-and-895bn-compute-commitments)
5. <a id="ref-5"></a>[SEC-API.io: Anthropic (ANT) S-1 IPO SEC Filing Analysis (6M 2026)](https://sec-api.io/insights/anthropic-ant-s-1-ipo-sec-filing-analysis)
6. <a id="ref-6"></a>[The SaaS CFO: OpenAI vs. Anthropic: What the S-1 Tells Us About AI ARR](https://www.thesaascfo.com/openai-vs-anthropic-arr/)
7. <a id="ref-7"></a>[Botfarm: The True Price of a Claude Max Weekly Limit (in API Dollars)](https://botfarm.run/blog/claude-max-true-price/)
8. <a id="ref-8"></a>[Promptster.ai: How Much Does Claude Code Cost a Team? Seat vs API Pricing](https://www.promptster.ai/blog/how-much-does-claude-code-cost-a-team-2026)
9. <a id="ref-9"></a>[GitHub: ccusage — Claude Code Usage Analysis CLI](https://github.com/ccusage/ccusage)
10. <a id="ref-10"></a>[OpenAI: Scaling AI for everyone](https://openai.com/index/scaling-ai-for-everyone/)
11. <a id="ref-11"></a>[Anthropic Help Center：什麼是 Enterprise 方案？](https://support.claude.com/zh-TW/articles/9797531-%E4%BB%80%E9%BA%BC%E6%98%AF-enterprise-%E6%96%B9%E6%A1%88)
12. <a id="ref-12"></a>[Anthropic Help Center: What is the Team plan?](https://support.claude.com/en/articles/9266767-what-is-the-team-plan)
13. <a id="ref-13"></a>[Anthropic: Plans & pricing | Claude](https://claude.com/pricing)
14. <a id="ref-14"></a>[SEC EDGAR: Anthropic, PBC — Form S-1/A-1 Amendment, p. F-26, Note 2 “Revenue”](https://www.sec.gov/Archives/edgar/data/2130357/000162828026068676/anthropicpbc-sx1ax1.htm#i199fd6a8a0664d5da497db9a78cf0452_298)
15. <a id="ref-15"></a>[SEC EDGAR: Anthropic, PBC — Form S-1/A-1 Amendment, p. F-39, Note 8 “Supplemental Financial Information”](https://www.sec.gov/Archives/edgar/data/2130357/000162828026068676/anthropicpbc-sx1ax1.htm#i199fd6a8a0664d5da497db9a78cf0452_331)
16. <a id="ref-16"></a>[Anthropic Help Center: Manage groups and group spend limits on Enterprise plans](https://support.claude.com/en/articles/13799932-manage-groups-and-group-spend-limits-on-enterprise-plans)
17. <a id="ref-17"></a>[Anthropic Help Center: Manage custom roles on Enterprise plans](https://support.claude.com/en/articles/13930452-manage-custom-roles-on-enterprise-plans)
18. <a id="ref-18"></a>[Anthropic Help Center: Manage model access for your organization](https://support.claude.com/en/articles/15694740-manage-model-access-for-your-organization)
19. <a id="ref-19"></a>[Anthropic: Acceptable Use Policy](https://www.anthropic.com/legal/aup)
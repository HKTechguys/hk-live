# hk-live 搬去 Cloudflare Pages — 可能搬遷流程（Runbook）

> 狀態：**備用方案，未執行**。建立日期 2026-12-26。
> 用途：一旦決定要搬，照本文一步步做，中途任何一步失敗都可以完整退回 GitHub Pages。
> 決策人：安哥（HKTechguys）。執行：可交 AGENT 或工程負責人。

---

## 0. 先講清楚：幾時才值得搬

**唔好為「免費額度」而搬。** 現時用量離上限極遠（見下表），搬遷會令現有用家斷三樣嘢（見 §2）。真正值得搬的觸發條件只有以下任何一項：

- [ ] 要綁自己的域名（例如 `cafe.hktechguys.com`），唔想再用 `hktechguys.github.io/hk-live/`
- [ ] 月流量真係接近 GitHub 的 100 GB 軟上限，或已被回 429／被限速
- [ ] OSM 圖磚被封，需要自己 Worker 做圖磚代理（同一域名下較順）
- [ ] 要放需要伺服器端邏輯的功能（Pages Functions），唔想全部塞入現有 Worker

**現時實測基準（2026-12-26）**

| 項目 | 現值 | 限制 |
|---|---|---|
| Repo 可見性 | 公開 | 免費 Pages 要求公開（或用 Pro 私有） |
| Repo 大細 | 9.2 MB / 42 個追蹤檔 | Pages 發佈站上限 1 GB |
| 發佈流量 | 每次開頁約 0.4–0.6 MB（OSM 圖磚唔經本站） | 軟上限 100 GB／月 |
| GitHub Actions | 過去 24h 18 次 run | 公開 repo 唔計分鐘 |
| Cloudflare Worker `hk-live-push` | `hklive.workers.dev` HTTP 200 | 10 萬 request／日 |

---

## 1. 搬完之後「唔會變」的東西（可以先安心）

- Cloudflare **Worker `hk-live-push` 完全唔使改**：CORS 已係 `Access-Control-Allow-Origin: *`，`/meters` 等端點照用；KV（`PUSH_KV`）、D1（`hk-live-fees`）、cron `*/2` 全部留在原帳號
- 網頁功能、455 間 Cafe 資料、下架通道、咪錶面板、山徑圖層，全部照舊
- 資料更新流程照舊（GitHub Actions 每日寫 `data/*.json`），只係「邊個負責發佈」由 GitHub Pages 換成 Pages
- OSM 圖磚來源照舊（唔搬都同樣有 429 風險）

---

## 2. 會斷的東西（對 End user 的實際影響，必讀）

| 影響 | 原因 | 用家感受 | 必須做的補救 |
|---|---|---|---|
| **PWA 已安裝圖示失效** | 安裝 scope 綁 origin | 點舊圖示白畫面 | 過渡頁提示「重新加到主畫面」 |
| **Web Push 訂閱靜默失效** | 訂閱綁 origin + VAPID | 以為有咪錶通知，實際永遠收唔到 | 進站時偵測 `pushManager.getSubscription()` 為空 → 重新彈提示 |
| **localStorage 偏好清空** | origin 隔離，7 個 key（提醒清單、最愛、篩選、省流…） | 一開就全部重置 | 進站時偵測並提示重設；如需要，做一次性「舊站匯出 → 新站匯入」小工具 |
| 舊連結／書籤 | 網址由 `hktechguys.github.io/hk-live/` 變成 `hk-live.pages.dev` | 舊 link 開到舊站 | 舊站放跳轉頁，保留 ≥30 日 |
| SEO／分享預覽 | 新域名要重新收錄 | 搜尋結果一時亂 | 舊站跳轉 + `sitemap` 更新 |

> **判斷**：如果唔係綁自訂域名，這五項全部係純損失，換來的只有「萬一流量爆」的保險。所以 §0 的門檻要嚴格。

---

## 3. 前置檢查（做之前逐項打勾）

- [ ] 本機冇 wrangler（已確認）：要用 `npx wrangler`，Node ≥ 18
- [ ] 現有 API token **冇 Pages 權限**（實測 `/pages/projects` 回 403 `Authentication error`）→ 需要新 token 或 `wrangler login` OAuth
- [ ] 帳號 ID 從 `C:\AI\.secrets\cloudflare_account.txt` 讀，**唔可以寫入公開 repo**
- [ ] 新 token 權限只需：`Account → Cloudflare Pages → Edit`（如用 GitHub Actions 部署，加 `Workers Scripts → Read` 都夠）
- [ ] 在 Cloudflare Dashboard 確認免費層現行數字（Pages 免費層約 500 builds／月、單檔 25 MiB、20,000 檔；以 Dashboard 為準）
- [ ] 決定域名：`hk-live.pages.dev` 先用，抑或直接綁自訂域名

---

## 4. 執行步驟

### 4.1 建 Pages 專案（唔影響現站）

```powershell
cd C:\AI\apps\hk-live-stage
npx wrangler --version
$env:CLOUDFLARE_API_TOKEN = (Get-Content C:\AI\.secrets\cloudflare.txt -Raw).Trim()
npx wrangler pages project create hk-live --production-branch main
```

### 4.2 產生只含「要發佈」的 `dist\`

發佈清單（照 `git ls-files` 篩）：`index.html`、`manifest.json`、`sw.js`、`favicon-32.png`、`icon-180.png`、`icon-192.png`、`icon-512.png`、`data\*.json`。
**唔好發佈**：`tools\`、`parts\`、`worker\`、`base_hk_live.html`、`build_site.py`、`.github\`、`data\_backup\`。

```powershell
$p = "C:\AI\apps\hk-live-stage"
python "$p\build_site.py"
Remove-Item "$p\dist" -Recurse -Force -ErrorAction SilentlyContinue
New-Item -ItemType Directory "$p\dist" | Out-Null
Copy-Item "$p\index.html","$p\manifest.json","$p\sw.js","$p\favicon-32.png","$p\icon-180.png","$p\icon-192.png","$p\icon-512.png" "$p\dist"
Copy-Item "$p\data" "$p\dist\data" -Recurse
Remove-Item "$p\dist\data\_backup" -Recurse -Force -ErrorAction SilentlyContinue
```

### 4.3 首次部署（preview，唔動 production 域名）

```powershell
npx wrangler pages deploy "$p\dist" --project-name hk-live --branch preview
```

記下輸出的 `*.pages.dev` preview URL。

### 4.4 驗收（見 §6 清單）

一定要在 preview URL 上做完整驗收，全部通過才進 §4.5。

### 4.5 自動部署（二選一）

**A. Cloudflare 後台 Connect to Git（較簡單）**
Pages → 專案 → Connect to Git → 揀 `HKTechguys/hk-live`、branch `main`
- Build command：留空（`index.html` 已在 repo）
- Build output directory：`.`（如要排除 `tools/` 就要改成先跑自訂腳本產生 `dist/`）
- 缺點：會連 `tools/`、`parts/` 一齊發佈；可接受就先做，之後再收窄

**B. GitHub Actions + `cloudflare/wrangler-action`（較可控，建議）**

在 repo 加 `.github/workflows/pages-cf.yml`，內容：checkout → `python build_site.py` → 依 §4.2 組 `dist/` → `cloudflare/wrangler-action@v3` 部署 `dist/`。
Secrets 需在 repo 設定：`CLOUDFLARE_API_TOKEN`、`CLOUDFLARE_ACCOUNT_ID`（私有，唔會公開）。

同時要處理：**現有 `pages.yml`（部署 GitHub Pages）在過渡期仍然保留**，直至 §4.6 完成。

### 4.6 舊站過渡（關鍵，唔好跳）

1. 保留原 `index.html` 於 git 歷史（`git show <上一個 commit>:index.html`）
2. 將 GitHub Pages 的來源改成一個只有跳轉頁的分支（例如 `redirect`），頁面內容：
   ```html
   <meta http-equiv="refresh" content="0; url=https://hk-live.pages.dev/">
   <script>location.replace("https://hk-live.pages.dev/");</script>
   ```
   再加一句人話：「本頁已搬去新網址；如曾加到主畫面，請重新加入並重新開啟通知」
3. **保留 ≥30 日**，之後才停用 GitHub Pages
4. 更新所有對外連結：Worker VAPID 之外的分享文、`NOW.md`、README

### 4.7 （可選）Worker 加圖磚代理

若日後 OSM 回 429：在 `worker\index.js` 加 `/tiles/{z}/{x}/{y}.png` → 轉去 OSM，加 `Cache-Control` 長快取，前端底圖 URL 改成本站域名。屬獨立工程，可搬完再做。

---

## 5. 回滾（任何一步都可以退）

| 情況 | 做法 |
|---|---|
| 驗收未過，未切換域名 | 直接停手；`dist\` 同 Pages 專案可以留著或刪除，現站零影響 |
| 已綁自訂域名但出問題 | Dashboard 移除 custom domain，把 `redirect` 分支指回原 `index.html`（或 revert 該 commit），GitHub Pages 立即復原 |
| 已停用 GitHub Pages 之後出事 | 在 repo Settings → Pages 重新啟用、來源指回 `main`，重新觸發 `pages.yml` |
| 要完全放棄 Cloudflare | 刪 Pages 專案；Worker、KV、D1 唔受影響，可繼續用 |

**鐵律**：在 §4.6 未完成、跳轉頁未上線之前，**唔好刪 GitHub Pages 專案**。

---

## 6. 驗收清單（全部要在新域名上實測）

- [ ] 首頁開到、地圖底圖正常、無 console 錯誤
- [ ] 咖啡面板顯示 **455 間**、卡片有事實行（價位＋設施）、**冇簡介原文**
- [ ] `data/cafes.json` 欄位 14 個、無 `x`、`generated` 為當日
- [ ] 咪錶面板有數據（`hk-live-push.hklive.workers.dev/meters` → 200）
- [ ] 「加到主畫面」可安裝、離線開得到（`sw.js` 正常註冊）
- [ ] 通知：新域名下重新訂閱成功，Worker 收到註冊
- [ ] 手機 Chrome／Safari 各測一次（iPhone 的 PWA／推送限制最多）
- [ ] 分享卡預覽（OG）正常
- [ ] 舊站跳轉頁正常、無白白淨淨的頁面停留
- [ ] 換 origin 後 localStorage 7 個 key 的行為符合預期（提示或重設）

---

## 7. 風險登記

| 風險 | 機會 | 影響 | 緩解 |
|---|---|---|---|
| 用家以為通知仍在，實際失效 | 高 | 中（投訴） | 進站偵測未訂閱 → 提示；舊站跳轉頁寫明 |
| 已安裝 PWA 圖示變白 | 高 | 中 | 跳轉頁指示重新安裝 |
| 忘記保留舊站，舊連結全死 | 中 | 高 | §4.6 保留 30 日為硬性步驟 |
| Pages 免費層 build 次數 500／月 | 低（推送約 6–8 次／日） | 低 | 減少每次資料更新都觸發重建，改為資料更新只 commit、部署每日一次 |
| 新 token 權限過大 | 中 | 中 | 只開 Pages Edit（+ Workers Read） |
| 帳號 ID／token 誤入公開 repo | 低 | 高 | 一律用 GitHub Secrets，禁止寫入檔案 |

---

## 8. 工作任務分派（可直接貼入任務表）

| # | 任務 | 前置 | 預估 | 負責 | 狀態 |
|---|---|---|---|---|---|
| 1 | 開新 Cloudflare API token（Pages Edit） | — | 5 分 | | 待做 |
| 2 | `wrangler pages project create hk-live` | 1 | 10 分 | | 待做 |
| 3 | 寫 `dist` 產生腳本並首次 preview 部署 | 2 | 30 分 | | 待做 |
| 4 | §6 驗收（含手機） | 3 | 60 分 | | 待做 |
| 5 | 加 `.github/workflows/pages-cf.yml` 自動部署 | 4 | 30 分 | | 待做 |
| 6 | 建 `redirect` 分支跳轉頁 | 4 | 20 分 | | 待做 |
| 7 | 舊站觀察 30 日後停用 | 6 | — | | 未開始 |
| 8 | （可選）Worker 圖磚代理 | 5 | 2 小時 | | 未開始 |

**總計**：正式搬遷約 2.5 小時人手；觀察期 30 日。

---

## 9. 決策記錄

| 日期 | 決定 | 備註 |
|---|---|---|
| 2026-12-26 | **暫緩搬遷**，先保留本文作備用方案 | 現時流量離 GitHub 上限極遠，搬遷只會令用家斷 PWA／通知／偏好三樣 |
| 2026-12-26 | Cloudflare Worker `hk-live-push` 唔搬、唔改 | CORS 已 `*`，跨域名照用 |

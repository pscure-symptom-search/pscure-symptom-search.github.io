# 屏山商品症狀查詢

這是一個可直接放在 GitHub Pages 的靜態查詢網站，用來搜尋 [pscure.co](https://www.pscure.co) 公開商品目錄中的 **屏山校正區** 與 **百花齊放區**（不含自編自用區與萬用產品）。屏山校正區包含屏山校正本身，以及免金幣區、特殊任務區、週週特惠區、求錦囊、問是否、指迷路、指點迷津、量子脈診、量子舌診、辨證論治、萬用通道等公開分類。

- 正式網址：<https://pscure-symptom-search.github.io/>
- 資料來源：公開商品名稱與說明，僅供查找參考

## 網站功能

- 手機優先的繁體中文介面
- 從靜態檔 `data/products.json` 載入商品（含總筆數與台北更新時間）
- 純前端智慧搜尋，不需 API 金鑰：
  - 繁簡互通
  - 症狀、中醫辨證、穴位同義詞擴展（例如「流鼻水」會一併查找鼻涕、風寒感冒、過敏性鼻炎、鼻竇、三叉三穴等）
  - 搜尋結果會標示直接關鍵字與同義詞命中，說明預覽會對準第一個命中位置
  - 排序：完全符合編號 > 品名完全／部分符合 > 症狀同義詞 > 說明全文
- 分區篩選：全部 / 屏山校正區 / 百花齊放區
- 每筆結果可展開說明、開啟原商品頁，並一鍵複製「編號 + 品名」

查詢結果只根據商品名稱與說明比對，不能取代專業醫療診斷或治療建議。

## 每日自動更新

GitHub Actions 會在每天 **台北時間 03:00** 執行 `.github/workflows/sync-products.yml`（UTC 19:00）：

1. 以唯讀 HTTP GET 讀取 pscure.co 公開列表
2. 只對**新增商品**或**品名變更**的商品抓取明細頁
3. 移除已下架編號
4. 只有在新增、下架或品名變更時，才更新 `data/products.json`、`data/products.csv` 與更新時間
5. 若資料有變，自動提交回 `main` 並重新部署 GitHub Pages
6. 若沒有變更，工作流程會直接結束，不會產生空白 commit

也可在 GitHub 的 Actions 頁面手動執行 **Sync pscure products**。

## 本機預覽

```bash
python3 -m http.server 8080
```

然後開啟 <http://127.0.0.1:8080/>。

個人版 AI 選品在 `/ai/`，不會出現在首頁連結中。本機可開啟 <http://127.0.0.1:8080/ai/>。它會讀取同一份 `data/products.json` 與 `js/zh.js`、`js/synonyms.js`、`js/search.js`。Gemini API Key 只存在使用者瀏覽器的 `localStorage`。

搜尋邏輯測試：

```bash
node tests/search.test.mjs
node tests/ai-search.test.mjs
```

## 手動同步

```bash
pip install -r requirements.txt
python3 scripts/sync_pscure.py --dry-run --max-pages 2 --limit 2
python3 scripts/sync_pscure.py
```

常用參數：

- `--dry-run`：只比對，不寫入資料檔
- `--limit N`：最多抓取 N 筆商品明細
- `--max-pages N`：每個分區最多讀 N 頁列表（開發測試用）
- `--force`：強制重抓並更新時間戳

同步腳本只會對 `https://www.pscure.co` 發出 GET 請求，不會登入、加入購物車或送出表單。

## GitHub Pages 設定

若網站尚未改由 GitHub Actions 部署，請到 repository **Settings → Pages**，將 Source 設為 **GitHub Actions**。之後推送到 `main` 或手動執行 **Deploy GitHub Pages** 即可更新 <https://pscure-symptom-search.github.io/>。

# 大篇筆記的效能

公式多的筆記打開很慢，這裡記下怎麼找到原因、怎麼修，以及要留意的副作用。

## 先量，再改

筆記從按下到看見，依序經過：後端查詢 → 傳輸 → Markdown 轉 HTML → 瀏覽器排版。逐段量才知道該改哪裡：

| 階段 | 量法 | 修改前 | 結論 |
| --- | --- | --- | --- |
| 後端 | `curl -w "%{time_total} %{size_download}"` | 最慢約 0.1 秒 | 不是主因 |
| 傳輸 | 同上，看大小 | 筆記清單 1.1 MB，沒有壓縮 | 手機上有影響 |
| Markdown 與 KaTeX | 在 Node 直接呼叫 `renderMarkdown` | 約 30 ms（266 個公式） | 不是主因 |
| 瀏覽器排版 | Chrome Profiler，CPU 放慢 4 倍 | 0.7–0.8 秒 | **主因** |

原因是一個公式會變成幾十到上百個元素。266 個公式的筆記有 1.3 萬個元素，瀏覽器打開時要一次算完全部的位置，即使畫面上只看得到幾段。

## 改了什麼

**1. 畫面外的公式先不排版**（`frontend/src/index.css`）

```css
.editorial-prose > :is(p, ul, ol, blockquote, .mdv-table, .mdv-math):has(.katex) {
  content-visibility: auto;
  contain-intrinsic-size: auto 9em;
}
```

- `content-visibility: auto`：快捲到時才排版。內容仍在頁面裡，搜尋、選取和螢幕閱讀器照常可用。
- `contain-intrinsic-size`：還沒排版時先假設的高度；排過一次後，`auto` 會記住真正的高度。
- 只用在有公式的段落，因為慢的是公式，其他段落用估計的高度沒有好處。

**2. 不替畫面外的公式量寬度**（`markdown-viewer/viewer.ts`）

Viewer 會量每個公式是否太寬。量一個還沒排版的元素，會逼瀏覽器立刻排版，第 1 項就白做了。所以先用 `checkVisibility({ contentVisibilityAuto: true })` 跳過，等 `contentvisibilityautostatechange` 通知快看到了再量。

**3. 壓縮回應**（`backend/app/main.py` 的 `GZipMiddleware`）

筆記清單從 1.1 MB 變成 0.46 MB。

## 結果

從按下到下一個畫面，桌面寬度，CPU 放慢 4 倍，各量一次：

| 筆記 | 修改前 | 修改後 |
| --- | --- | --- |
| 266 個公式 | 795 ms | 439 ms |
| 192 個公式 | 678 ms | 247 ms |
| 6 個公式，但文字最長 | 287 ms | 311 ms（沒有變快） |

沒有在真的手機上量過。

## 副作用與處理

- **跳到標題會偏掉**：平滑捲動途中，段落的高度從估計值變成真正的值，停下來時差了幾百像素。改成直接跳過去，再於接下來幾個畫面重新對準（`outline.ts` 的 `jumpTo`）。跳到筆記標題一律用它。
- **清單編號會被切掉**：這種區塊會裁掉超出邊界的內容，而編號在邊界外。用負的左邊界加上相同的內距，把編號包進來。
- **量測元素大小前先想一下**：讀取畫面外元素的 `getBoundingClientRect()` 會強制排版，在迴圈裡會抵消全部效果。

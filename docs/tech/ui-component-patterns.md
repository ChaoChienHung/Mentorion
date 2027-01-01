# 前端 UI 元件設計模式（UI Component Patterns）

> 紀錄 Mentorion 前端共用顯示與擴充邊界的模式選擇；整體設計理由見 [design/frontend-design.md](../design/frontend-design.md)。

## 共用題目與解析檢視器：`QuestionContentViewer`

### 問題與動機（Causal Chain）

- **過去問題**：同一份 `QuizQuestion` 的唯讀與預覽渲染原本分散實作在多個元件中（題庫管理彈窗 `QuestionBankManagerModal`、AI 出題預覽 `AiQuestionPanel`、AI 筆記整理預覽 `AiNoteComposerPanel`、手動出題即時預覽 `ManualQuestionComposer`）。
- **結構缺口**：每處各自手寫 JSX 渲染 `prompt`、`options`、`blanks`、`answer`、`reference_points` / `rubric` 與 `explanation` -> 只修正其中一處補上 `<MathText />` 時，其他頁面或欄位仍會繼續漏包 -> 使用者會在非選擇題參考要點、填空答案、或預覽清單反覆看到未渲染的原始 `$...$` LaTeX 字串。
- **核心原則**：同一個資料實體（`QuizQuestion`）的唯讀呈現應收斂為**單一共用顯示元件**，讓「所有文字欄位經 `<MathText />`（KaTeX ＋ 行內 Markdown）渲染」成為結構層不變量，不再依賴開發者逐頁記得包元件。

### 設計模式對應

把「固定的骨架／共用渲染流程」抽出，只把「各情境可客製的區段」留給外層調整，在軟體設計中對應兩層經典概念：

1. **經典 GoF：Template Method Pattern（模板方法模式）**
   - 定義固定骨架流程：`題幹（prompt）→ 題型答案區塊（選項 / 填空 / 是非 / 參考答案）→ 參考要點（reference_points / rubric）→ 解析（explanation）`，並規定每個欄位皆統一通過 `<MathText />` 渲染。
   - 只將局部呈現差異（如精簡預覽 `compact` vs. 完整題庫卡片樣式）留作參數化擴充點，避免骨架本身分叉。
2. **React 實務對應：Composition Pattern（組合模式）＋ Presentational / Container 分離**
   - 在 React 很少以類別繼承實作 Template Method，而是把純顯示核心抽成獨立的 **Presentational Component**（`frontend/src/components/QuestionContentViewer.tsx`）。
   - 外層 **Container Component**（題庫管理、AI 出題預覽、筆記結構化預覽、未來其他清單）透過 `props`（例如 `compact`、`lang`）與外圍插槽／children（Slot / Compound Component 思路）自行組合所需的篩選列、標籤與編輯／連結操作按鈕。

### 目前套用範圍與擴充原則

- **涵蓋題型（全部 8 種）**：`mcq`、`multi_select`、`fill_in_blank`（自動拆分 `|` 多答案別名）、`true_false`、`short_answer`、`open`、`short_essay`、`essay`。
- **現有呼叫點**：
  - `frontend/src/components/QuestionBankManagerModal.tsx`（完整卡片模式 `compact=false`）
  - `frontend/src/components/AiQuestionPanel.tsx`（AI 出題預覽 `compact=true`）
  - `frontend/src/components/AiNoteComposerPanel.tsx`（筆記隨附題目預覽 `compact=true`）
  - *備註*：測驗互動答題介面 `QuizPanel.tsx` 因需承載選答、輸入框、即時批改、Prompt Bridge 抽屜等狀態，保留互動外殼並確保其解答／回饋欄位同樣全數包裹 `<MathText />`。
- **開發原則**：往後任何新增的題目清單、匯入預覽或唯讀卡片，**一律直接複用 `QuestionContentViewer`**（外層僅負責容器邊框與操作列），不得再複製欄位渲染 JSX。

## 因人／領域而異的參數：預設值 ＋ 設定頁可自訂原則

### 背景與問題

- 許多學習輔助演算需要用到經驗參數，例如每種題型的參考作答時間（是非 `15s`、單選 `20s`、簡答 `60s`、申論 `180s`）、未寫完計分門檻（預期時間 `85%`）、或節奏加權門檻。
- 不同使用者的作答習慣、縝密度，以及不同學科領域（例如單字快問快答 vs. 機器學習數學推導／系統架構申論）之間差異極大；若將這些數字寫死成不可調的常數，反而會在認真思考的題組誤判「偏慢」或錯扣建議熟練度。

### 設計原則

1. **永遠附帶合理的開箱預設值（Sensible Defaults）**：所有計算模組（如 `quizSelection.ts` 的 `DEFAULT_EXPECTED_SECONDS_BY_TYPE`）必須有即用預設值與安全上下界，確保零設定即可正常運作。
2. **凡取決於個人習慣或學科領域的參數，皆收斂至「設定（`SettingsModal`）」開放覆寫與一鍵重設**：
   - 使用者可透過設定介面調整並儲存至本機（`localStorage` + `PACE_TARGETS_CHANGED_EVENT` 即時廣播，支援一鍵 `恢復預設`）。
   - `QuizSetupPanel` 與 `QuizPanel` 透過共用 hook（`usePaceTargets`）讀取同一份設定，確保出題預估時長、一鍵「套用建議 X 分」與交卷建議評分的節奏判定始終一致。

## 防閃爍彈窗與延遲載入：`ModalShell` ＋ `useDelayedLoading`

### 問題與動機

- **Portal 遺漏導致的定位跳動**：部分主畫面外層套用 `.mentorion-view-enter`（內含 CSS `transform`），未透過 `createPortal(..., document.body)` 掛載的 `fixed inset-0` 彈窗在進場動畫期間會被侷限於該容器，動畫結束才突然彈回視窗基準。
- **本機快回應的 Spinner 閃爍**：本機 FastAPI 請求通常在 20–40ms 完成；若每次切換（如 `InterleavedPracticeView` 勾選筆記、`QuestionBankManagerModal` / `QuizPanel` 開啟）就立刻切到 spinner，畫面會先閃一下又跳回內容。

### 設計原則

1. **所有彈窗一律使用 `ModalShell`（`frontend/src/components/ModalShell.tsx`）**：
   - 統一以 `createPortal(..., document.body)` 掛載並收斂三層 `z-index`（`base: z-[60]`、`nested: z-[65]`、`confirm: z-[70]`），搭配統一的遮罩、捲動模式（`scrollBackdrop`）與 `Escape` 關閉語意。
   - 支援開啟前已預載資料（如 `initialQuestions`）直接於第一幀渲染，並搭配固定容器高度避免「先矮後高」的版面跳動。
2. **延遲顯示 Spinner ＋ Stale-While-Revalidate**：
   - 載入指示器一律透過 `useDelayedLoading(loading, 150)` 延遲 150ms 才顯示，避免本機快速 API 造成閃爍。
   - 篩選／重抓清單時（如 `InterleavedPracticeView`），在背景更新期間保留上一批有效資料，不清空既有畫面。

## 統一操作通知：`useActionNotify` ＋ `ToastProvider`

### 背景與設計原則

- 過去各元件需自行匯入 `useToast()` 並手動記憶傳入 `"error"` 或成功提示，導致部分「存入／建立／更新／刪除／排程／匯入」按鈕只改了局部文字或靜默完成。
- 所有會改變資料或複製 Prompt 的使用者操作，皆應透過共用 hook **`useActionNotify`**（`frontend/src/hooks/useActionNotify.ts`）統一觸發全域 Toast：
  - `notifySuccess(msg)` / `notifyError(msg)` / `notifyInfo(msg)`：統一對齊 `ToastTone`（`"default" | "success" | "error"`）。
  - `runWithToast(action, { success, error })`：將非同步 API 呼叫與成功／失敗通知綁在同一條執行路徑上，確保關鍵操作回饋一致且不遺漏。
- **文字要短**：Toast 只說結果（「已新增題目」「已複製 Prompt」「時間到」），不放操作說明或括號補充；需要說明的內容放在畫面上，不放在 Toast。
- **樣式**：`ToastBanner`（`FeedbackOverlay.tsx`）是底部置中的圓角膠囊（`rounded-[1.75rem]`、半透明深色＋模糊、柔和陰影），14–15px 字、32px 圓形狀態圖示，進出場 300ms 淡入＋微幅位移縮放。

## Markdown 一律經過共用 Viewer

- `frontend/src/markdown-viewer/` 是從 Ludwigia `blueprints/markdown-viewer/` 原樣複製的 Viewer，負責解析、顯示、安全檢查與放大檢視。要修正時先改藍圖並跑案例，再複製過來，不在這裡單獨修改。
- Mentorion 專屬的部分只放在 `utils/markdown.ts`：公式填空、筆記連結、中文標籤（`utils/viewerLabels.ts`）、把隔著空行的引用接成一塊（`joinQuotes`），以及把筆記的相對圖檔路徑轉成 `/api/library/notes/{id}/files/`。
- `main.tsx` 對整個頁面呼叫一次 `attachViewer`，新出現的內容會自動有複製、放大與捲動功能，元件不用各自處理。
- **題目文字**：`MathText` 用同一份 Viewer。圖片從題目連結的第一篇筆記讀（`QuestionNoteContext`），所以新的題目畫面外層要有它；`QuestionContentViewer` 已內建。答案按鈕裡用 `as="choice"`（點圖是選答案，角落的按鈕才放大），收合的列表用 `as="summary"`（圖與表格變成文字）。
- **HTML 要存成同一個物件**：傳給 `dangerouslySetInnerHTML` 的物件每次都是新的，React 就會重寫整段；測驗每秒更新時，圖片會跟著重新載入。用 `useMemo` 保留整個 `{ __html }`。
- 顏色由 `index.css` 的 `--mdv-*` 變數決定；標題大小也在 `index.css`，每一級要一眼看得出差別。
- **並排圖**：同一段裡相鄰的圖（中間不空行）排成一列，窄螢幕自動改成上下排。
- **目錄**：閱讀頁用 `attachOutline` 在右側放一個把手，滑鼠移上去、點一下或用鍵盤按下會展開成整頁高度的右側欄。
- **標題編號**：只有筆記會自動顯示 1.、1.1.，用 CSS 畫上去，不在文字裡，所以複製、標記與 `[[筆記#標題]]` 只看得到原文。同一層已有手寫編號時，不替其他標題加。
- **縮排**：段落或換行前有兩個以上的空格時，顯示成往右一層；清單裡屬於該項目的文字不會重複縮排。
- **螢光標記**：選取文字後選顏色（黃、綠、藍、粉紅）或按 **B** 變粗體，點標記可以更改或刪除。閱讀頁、複習卡和測驗旁的筆記都用 `NoteProse` 顯示內文，標記由 `useNoteHighlights` 讀寫，同一篇同時出現在兩處時會一起更新。內文改到找不到標記時不自動刪除，列在文末由使用者決定。
- **不要直接寫 `dangerouslySetInnerHTML={{ __html }}`**：React 19 每次重畫都會重設整段 HTML，標記等後來加上的內容會消失；要像 `NoteProse` 一樣用 `useMemo` 沿用同一個物件。
- **筆記連結**：`[[標題]]`、`[[id]]`、`[[id|顯示文字]]` 由 `utils/noteLinks.ts` 對到筆記；找不到就顯示成一般文字。閱讀頁底部列出連到這篇的筆記，跟著連結走之後可以返回上一篇。

## 標籤輸入：`TagPicker`

- 選好的標籤是輸入框裡可用 × 移除的小標籤，第一個標示「主要」。點輸入框才列出其他標籤，輸入文字會篩選；`Enter`、方向鍵或點選加入，頓號與逗號可一次加多個，空白時按 `Backspace` 刪掉最後一個。
- 有固定清單（`GET /api/tags` 的 `fixed`）時只能選清單內的，查不到會說明；沒有清單時可以自己新增。
- 筆記的標籤放在標題正下方，閱讀與編輯都一樣。

## 編輯器加圖：`NoteTextarea` ＋ `usePendingImages`

- 貼上、拖曳與選檔都走 `NoteTextarea`；圖片先留在 `usePendingImages`，儲存筆記時才上傳，所以取消編輯不會留下檔案，尚未建立的新筆記也能加圖。
- 只上傳內文還有引用的圖；後端若因撞名改了檔名，內文的路徑會跟著換。
- 剪貼簿同時有文字與圖片時（例如從試算表複製）以文字為準。

## 測驗與筆記並存：`useQuizLayout`

- 切換測驗與筆記時兩邊都不卸載，只隱藏，所以答案、計時與各自的捲動位置都會保留。新增類似畫面時照這個做法。
- 全螢幕記在 `localStorage`（`mentorion-quiz-fullscreen`）；並排需要寬度，會自動進全螢幕，只在 `lg` 以上提供。
- `Esc` 先離開全螢幕，不會關掉進行中的測驗。
- 全螢幕是蓋滿 App 視窗，不使用瀏覽器的 Fullscreen API（iPhone 不支援一般元素）。
- 綜合練習與題庫練習的題目來自多篇筆記，只有全螢幕，沒有筆記分頁。

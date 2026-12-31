# Frontend Design

前端技術選型的理由（原 `frontend/DevNotes.md`）。

1. **Framework or Vanilla JS**:
    - Frameworks like React, Vue, and Angular help manage state, DOM updates, and component reusability for medium to large apps.
    - Vanilla JS works best for **small, static apps** or when learning core web fundamentals.

    **Comparisons**:
    1. Vanilla JS (Plain HTML + JS)
    Vanilla JS is just **HTML, CSS, and JS without extra libraries**.
        - **Pros**: 
          - Lightweight, no dependencies  
          - Total control  
          - Teaches core web fundamentals  

        - **Cons**: 
          - Hard to scale  
          - Repetitive code  
          - Less productive for dynamic apps  

        - **Use case**: Small apps, prototypes, learning fundamentals  

    2. React
    React is a **library for building component-based UIs** using JSX.

        - **Pros**: 
          - Reusable components  
          - Virtual DOM for efficient UI updates  
          - Huge ecosystem  
          - Widely adopted  

        - **Cons**: 
          - Learning curve for JSX, hooks, state  
          - Needs additional libraries for routing/state  
          - Requires build tools  

        - **Use case**: Single-page applications (SPAs), medium to large dynamic apps  

    3. Vue
    Vue is a **progressive framework** with reactive data binding and template-based UI.

        - **Pros**: 
          - Easy to learn  
          - Reactive and flexible  
          - Lightweight  

        - **Cons**: 
          - Smaller ecosystem than React  
          - Less corporate adoption  
         - Can be overkill for very simple apps  

        - **Use case**: Medium-sized apps or teams wanting easy-to-learn reactive frameworks  

    4. Angular
    Angular is a **full-featured framework** with built-in routing, state management, HTTP handling, and TypeScript support.

        - **Pros**: 
          - Complete solution out-of-the-box  
          - Strong TypeScript integration  
          - Enterprise-ready  
          - Powerful CLI tooling  

        - **Cons**: 
          - Steep learning curve  
          - Verbose  
          - Larger bundle sizes  

        - **Use case**: Large-scale enterprise applications  

    5. Bootstrap
    Bootstrap is a **CSS/JS framework for styling and UI components**.

        - **Purpose**: Handles layout, design, and pre-styled UI components  
        - **Does it replace frameworks?** ❌ No. It complements them. Frameworks handle logic; Bootstrap handles style  
        - **Integration**: Works with Vanilla JS, React, Vue, Angular (via libraries like BootstrapVue/ng-bootstrap)  
        - **Analogy**: Framework = car engine; Bootstrap = paint, seats, and dashboard

    I choose a frontend framework or Vanilla JS based on **app complexity, scalability, and team familiarity**. 

## 2026-12 UI/UX 與效能架構取捨（Tradeoffs）

- **自研 Monochrome Portal 元件（`CustomDatePicker` / `CustomSelect` / `TagFilterDropdown`）vs. 原生控制項／重型 UI 庫**：
  - **取捨**：原生 `<input type="date">` 與 `<select>` 在 macOS / Chrome 會呈現難以統一的系統藍高亮且與 Studio Minimal 視覺衝突；引入完整 UI 框架又會增加打包體積與樣式覆蓋成本。因此自研輕量 monochrome React Portal 元件並做視窗邊界防裁切定位，同時徹底卸載未使用的 `bootstrap` 依賴，並將全局介面微調為 Soft Studio Minimal（`rounded-2xl`、柔和 `zinc-200/75` 邊框與極細陰影）。
- **`App.tsx` 視圖拆解與 Code Splitting（`React.lazy` + 動態 `firebase` import）**：
  - **取捨**：原 `App.tsx` 高達 2,482 行且靜態綁定 `recharts` 與 `firebase`，導致首屏主 bundle 達 `1,229.27 kB`（gzip `350.88 kB`）。拆出 `OverviewView`、`CalendarScheduleView`、`NewTaskView`、`StatsView` 並將 8 個頁籤視圖與 `RevisionCardModal` 改為 `React.lazy()` + `<Suspense>`；因 Google Calendar OAuth 仍需 `firebase/auth`，決定保留 `firebase` 依賴但於使用者點擊連接時才動態 `import()`。此舉換得主 JS chunk 降至 **`264.36 kB`（gzip `81.57 kB`，-78.5%）**，代價僅為首次切換懶加載分頁時顯示短暫 spinner。
- **375px 手機版月曆響應式分流**：
  - **取捨**：桌面版 7 欄月曆格子可容納兩筆任務標題膠囊，但 375px 窄螢幕加上內距後單格寬度不足，曾導致兩位數日期（如 `15`、`28`、`31`）被水平裁切。最終決定在保留「7 欄全月視角」的前提下，於 `sm` 以下改渲染緊湊狀態圓點（`flex sm:hidden`）與 `tabular-nums` 等寬數字，桌面端維持任務膠囊（`hidden sm:block`），不以橫向捲動破壞單頁總覽體驗。
- **手機版不是縮小的桌面版（2026-12-31，參考 Noema）**：
  - **原則**：打開後先看到要用的內容，次要功能收起來但一定找得到。768px 以下整頁白底、不加外框，桌面版面不變。
  - **做法**：首頁換成 `TodayView`（到期清單）；清單頁上方只有標題、搜尋與「篩選」、數量三行（`PhoneListHeader`）；其餘選單進 `PhoneSheet`；閱讀與複習用 `PhoneTopBar` 加「⋯」。複習與測驗固定全螢幕，筆記不再放進內層捲動框。「開始測驗」固定在畫面底部，設定可以不看直接開始。
  - **和 Noema 不同**：評分按鈕放在筆記最後，不固定在底部，因為筆記是長文，要先讀完才評分。
  - **代價**：改排程日期、題庫、刪除要多點一下。版面順序不同的地方用 `usePhone()` 分開畫，改這些頁面時手機與桌面都要看。
  - **返回鍵**：`useBackLayer` 讓每一層視窗各佔一筆瀏覽紀錄，Android 返回鍵因此先關視窗，不會直接離開 App。編輯到一半時返回不會丟掉內容。
  - **資料讀不到時**：首頁顯示讀取失敗，不能顯示「今天沒有到期的複習」。
- **手機的分頁與「更多」（2026-12-31）**：
  - 底部是今天、筆記庫、題庫、練習、更多。月曆併進「今天」（本週日期可點），因為兩者都在回答什麼時候要複習什麼；代價是看完整月曆多點一下。總覽只留在桌面，它的入口在手機底部都有了。
  - 「更多」是獨立的頁面（`PhoneMorePage`），不沿用桌面側欄，也不重複底部分頁：四個學習工具用卡片，其餘用一份短清單。從那裡打開的頁面會返回「更多」。
  - 快速筆記是右下角的浮動按鈕（`QuickNotesButton`），打開後從底部彈出，後面的畫面保留。不放進底部分頁，因為它不是一個頁面，放進去會擠掉題庫；全螢幕的測驗與複習卡也放得下同一顆。代價是會遮到一點內容，所以往下捲時收起。位置每頁相同，只有畫面底部有固定按鈕時才往上讓（`index.css` 的 `.quick-notes-*`）。
  - 快速筆記在手機打開就能打字：iPhone 只有在點擊當下聚焦才會跳出鍵盤，所以元件先掛好，點擊時同步顯示輸入框，不等筆記列表載入。返回列表與儲存都併在最上面一列，鍵盤出來時才有空間寫。
  - 手機的筆記目錄放在上方列（`PhoneOutline`）。原本右側邊緣的把手在手機上不容易注意到；桌面仍用它。
- **開始測驗與結束測驗**：
  - 「開始測驗」在筆記最上方的列，捲到哪裡都按得到。同一個入口先選「既有題庫」或「外部 AI」（`QuizSetupPanel`、`ExternalQuizSetup`），複習卡也一樣；兩邊都能選題型、難度、題數，只有題庫能限時，因為外部 AI 的作答時間我們量不到。
  - 測驗時頂部的「測驗／筆記」只切換畫面，不影響作答。X 與手機返回鍵都是結束，不再退回筆記，否則看起來像離開了、測驗其實還開著。已作答但沒交卷時先問一次（`LeaveQuizDialog`）。
  - 桌面與手機行為相同；手機省略測驗標題列，因為頂部已經有切換與 X。
- **筆記的題庫在手機是全螢幕頁面**：和「題庫」分頁共用 `QuestionRow`、搜尋與篩選，AI 出題與匯出收在「⋯」。原本沿用桌面視窗，按鈕擠成兩行、篩選佔滿一頁。
- **手機的題目設定**：
  - 每個屬性一行（`PhoneOptionRow`）：左邊小標題同寬，右邊選項左右滑動，邊緣切到一半的選項表示還有更多。單篇測驗、綜合練習與題庫練習共用。
  - 代價：沒有題數與時間的滑桿，只能選列出的數字。桌面保留滑桿。
- **月曆的任務顏色**：
  - 深綠是已完成、深紅是逾期、黑色是還沒到期或今天要做。待辦不全部用紅色，否則未來排好的任務也像出了問題，真正逾期的反而不明顯。選中那天的清單另有「已完成／逾期」文字，不只靠顏色。
- **TS ESLint 覆蓋與共用工具抽離**：
  - **取捨**：舊版 ESLint 僅檢查 `.js`/`.jsx`，使 TypeScript 專案長期累積 22+ 死碼卻零警告。現已引入 `typescript-eslint` 檢查 `**/*.{ts,tsx}` 並強制 `@typescript-eslint/no-unused-vars` error；為避免中斷既有開發流程，將跨元件已存在的 3 處 `react-hooks/set-state-in-effect` 暫設為 `warn` 留待後續清理。同時抽離 `src/utils/apiError.ts` 與 `src/utils/questionMeta.ts` 消除跨面板重複邏輯。
- **雙重捲動容器同步歸零與建立筆記原子化切換（`resetWorkspaceScroll` + `await onNoteCreated()`）**：
  - **取捨**：桌機版主工作區實際捲動於 `<main>` 內層 `div#app-workspace-scroll`（`overflow-y-auto`），手機版捲動於 `window` 且全域 `html` 設有 `scroll-behavior: smooth`。建立完長篇筆記（尤其是含多題測驗預覽的 AI Composer）時，舊版未等 `fetchData()` 完成就切換 `selectedId`，加上未重設內層容器捲動軸與 `scroll-behavior: smooth`／瀏覽器 scroll anchoring 的延遲拉扯，會造成頁面先閃回列表頁並卡在舊捲動位置的體感卡頓。因此採三層修正：① `EditorialReaderView` 改用 `await onNoteCreated()` 等 `notes` 更新後再原子化切換到新筆記；② 在 `useLayoutEffect` 透過 `frontend/src/utils/scroll.ts` 繪製前同步歸零桌機容器 `scrollTop` 並以 `window.scrollTo({ behavior: "instant" })` 繞過平滑捲動動畫；③ 在工作區容器加上 `[overflow-anchor:none]` 並為解析題目清單加入 `max-h-[360px] overflow-y-auto`。
- **標籤選擇器（`TagPicker`）取代可自由輸入的分類欄**：
  - **取捨**：自由輸入的分類路徑會累積同義與大小寫不同的寫法，統計因此分散。改成從固定清單點選 1–3 個（`GET /api/tags`，前端共用 `utils/tags.ts` 的一份快取），代價是新主題要先到來源（Nexus）的標籤清單新增。沒有清單的使用者仍可輸入新標籤。
- **Prompt Bridge 預設收合素材欄**：
  - **取捨**：外部 LLM 流程預設只露出「單一貼上框」，需要開新對話整理草稿時才展開共用同一份 `sourceMaterial` 的素材欄。

- **測驗文字共用 `MathText` 行內 KaTeX 與作答回饋綠紅語意色**：
  - **取捨**：題目、選項、解析原本以純文字輸出，題庫中的 `C_1 = U_1 × I_1` 等公式無法排版。改由 `frontend/src/components/MathText.tsx` 共用 `utils/markdown.ts` 的 `renderInlineMarkdown`（行內 `$...$` → KaTeX），不另起渲染管線；出題規則（`quiz_engine._question_rules` 的 `math`）同步要求 LLM 以 `$...$` 撰寫公式。作答回饋是 Studio Minimal 黑白灰色系的刻意例外：只有「答對＝emerald、答錯＝rose」兩種語意色（`QuizPanel` 的 `RESULT_CORRECT`／`RESULT_WRONG`，與熟練度圓點一致），並附 ✓／✗ 圖示，不靠顏色單獨傳達；題庫中是非題正解顯示為在地化的「正確／錯誤」。`QuestionBankManagerModal` 改以 Portal 掛到 `<body>`，避免從 `RevisionCardModal` 開啟時被外層容器裁切。
- **題庫雙維度篩選（題型 × 難度）與不固定選項數**：
  - **取捨**：題庫原本只有單選的題型 chip，題目一多就得逐題捲動。改為 `QuestionBankManagerModal` 內共用的 `FilterRow`：「題型」與「難度（★1–5，無標記歸為「未標」）」兩列各自可複選、附題數，空集合即「全部」，兩列之間取交集，並與文字搜尋疊加；全選自動回到「全部」以免狀態分叉。選項數不再固定 4 個：出題規則與 Prompt Bridge 範例改為「至少 2 個、依題目需要決定」，解析器本就接受任意長度的 `options`（`test_parser_keeps_any_number_of_options` 鎖定），手動出題上限放寬為 12 個（`MAX_OPTIONS`）以維持編輯器可用性。
- **可自訂學習節奏參數（預設值 ＋ Settings 調整）與共用唯讀檢視器**：
  - **取捨**：測驗預期作答秒數與交卷建議評分的節奏判定因人與學科而異，提供合理預設並於 `SettingsModal` 開放各題型自訂秒數與一鍵重設；題目與解析顯示則抽為共用 `QuestionContentViewer`，相關設計模式紀錄見 [ui-component-patterns.md](../tech/ui-component-patterns.md)。

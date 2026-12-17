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

- **自研 Monochrome Portal 元件（`CustomDatePicker` / `CustomSelect` / `GenreFilterDropdown`）vs. 原生控制項／重型 UI 庫**：
  - **取捨**：原生 `<input type="date">` 與 `<select>` 在 macOS / Chrome 會呈現難以統一的系統藍高亮且與 Studio Minimal 視覺衝突；引入完整 UI 框架又會增加打包體積與樣式覆蓋成本。因此自研輕量 monochrome React Portal 元件並做視窗邊界防裁切定位，同時徹底卸載未使用的 `bootstrap` 依賴，並將全局介面微調為 Soft Studio Minimal（`rounded-2xl`、柔和 `zinc-200/75` 邊框與極細陰影）。
- **`App.tsx` 視圖拆解與 Code Splitting（`React.lazy` + 動態 `firebase` import）**：
  - **取捨**：原 `App.tsx` 高達 2,482 行且靜態綁定 `recharts` 與 `firebase`，導致首屏主 bundle 達 `1,229.27 kB`（gzip `350.88 kB`）。拆出 `OverviewView`、`CalendarScheduleView`、`NewTaskView`、`StatsView` 並將 8 個頁籤視圖與 `RevisionCardModal` 改為 `React.lazy()` + `<Suspense>`；因 Google Calendar OAuth 仍需 `firebase/auth`，決定保留 `firebase` 依賴但於使用者點擊連接時才動態 `import()`。此舉換得主 JS chunk 降至 **`264.36 kB`（gzip `81.57 kB`，-78.5%）**，代價僅為首次切換懶加載分頁時顯示短暫 spinner。
- **375px 手機版月曆響應式分流**：
  - **取捨**：桌面版 7 欄月曆格子可容納兩筆任務標題膠囊，但 375px 窄螢幕加上內距後單格寬度不足，曾導致兩位數日期（如 `15`、`28`、`31`）被水平裁切。最終決定在保留「7 欄全月視角」的前提下，於 `sm` 以下改渲染緊湊狀態圓點（`flex sm:hidden`）與 `tabular-nums` 等寬數字，桌面端維持任務膠囊（`hidden sm:block`），不以橫向捲動破壞單頁總覽體驗。
- **TS ESLint 覆蓋與共用工具抽離**：
  - **取捨**：舊版 ESLint 僅檢查 `.js`/`.jsx`，使 TypeScript 專案長期累積 22+ 死碼卻零警告。現已引入 `typescript-eslint` 檢查 `**/*.{ts,tsx}` 並強制 `@typescript-eslint/no-unused-vars` error；為避免中斷既有開發流程，將跨元件已存在的 3 處 `react-hooks/set-state-in-effect` 暫設為 `warn` 留待後續清理。同時抽離 `src/utils/apiError.ts` 與 `src/utils/questionMeta.ts` 消除跨面板重複邏輯。
- **雙重捲動容器同步歸零與建立筆記原子化切換（`resetWorkspaceScroll` + `await onNoteCreated()`）**：
  - **取捨**：桌機版主工作區實際捲動於 `<main>` 內層 `div#app-workspace-scroll`（`overflow-y-auto`），手機版捲動於 `window` 且全域 `html` 設有 `scroll-behavior: smooth`。建立完長篇筆記（尤其是含多題測驗預覽的 AI Composer）時，舊版未等 `fetchData()` 完成就切換 `selectedId`，加上未重設內層容器捲動軸與 `scroll-behavior: smooth`／瀏覽器 scroll anchoring 的延遲拉扯，會造成頁面先閃回列表頁並卡在舊捲動位置的體感卡頓。因此採三層修正：① `EditorialReaderView` 改用 `await onNoteCreated()` 等 `notes` 更新後再原子化切換到新筆記；② 在 `useLayoutEffect` 透過 `frontend/src/utils/scroll.ts` 繪製前同步歸零桌機容器 `scrollTop` 並以 `window.scrollTo({ behavior: "instant" })` 繞過平滑捲動動畫；③ 在工作區容器加上 `[overflow-anchor:none]` 並為解析題目清單加入 `max-h-[360px] overflow-y-auto`。
- **既有分類智慧推薦（`CategoryCombobox`）與 Prompt Bridge 預設收合素材欄**：
  - **取捨**：手寫分類或 AI 生成筆記若缺乏既有分類上下文，容易出現同義或大小寫差異造成統計分散；但若改用封閉式 `<select>` 又會失去新增子分類的彈性。因此打造 Portal `CategoryCombobox`：聚焦即列出依筆數排序的既有分類供一鍵沿用，輸入時同時比對完整路徑與 `getCategorySuffix` 葉節點並顯示「使用新分類」列，並保持自由輸入。另一方面，外部 LLM（Prompt Bridge）維持預設收合原始素材欄以保留「單一貼上框」簡潔流程，僅於需要開啟全新外部對話整理草稿時才點擊展開共用同一份 `sourceMaterial`。

- **測驗文字共用 `MathText` 行內 KaTeX 與作答回饋綠紅語意色**：
  - **取捨**：題目、選項、解析原本以純文字輸出，題庫中的 `C_1 = U_1 × I_1` 等公式無法排版。改由 `frontend/src/components/MathText.tsx` 共用 `utils/markdown.ts` 的 `renderInlineMarkdown`（行內 `$...$` → KaTeX），不另起渲染管線；出題規則（`quiz_engine._question_rules` 的 `math`）同步要求 LLM 以 `$...$` 撰寫公式。作答回饋是 Studio Minimal 黑白灰色系的刻意例外：只有「答對＝emerald、答錯＝rose」兩種語意色（`QuizPanel` 的 `RESULT_CORRECT`／`RESULT_WRONG`，與熟練度圓點一致），並附 ✓／✗ 圖示，不靠顏色單獨傳達；題庫中是非題正解顯示為在地化的「正確／錯誤」。`QuestionBankManagerModal` 改以 Portal 掛到 `<body>`，避免從 `RevisionCardModal` 開啟時被外層容器裁切。
- **題庫雙維度篩選（題型 × 難度）與不固定選項數**：
  - **取捨**：題庫原本只有單選的題型 chip，題目一多就得逐題捲動。改為 `QuestionBankManagerModal` 內共用的 `FilterRow`：「題型」與「難度（★1–5，無標記歸為「未標」）」兩列各自可複選、附題數，空集合即「全部」，兩列之間取交集，並與文字搜尋疊加；全選自動回到「全部」以免狀態分叉。選項數不再固定 4 個：出題規則與 Prompt Bridge 範例改為「至少 2 個、依題目需要決定」，解析器本就接受任意長度的 `options`（`test_parser_keeps_any_number_of_options` 鎖定），手動出題上限放寬為 12 個（`MAX_OPTIONS`）以維持編輯器可用性。
- **可自訂學習節奏參數（預設值 ＋ Settings 調整）與共用唯讀檢視器**：
  - **取捨**：測驗預期作答秒數與交卷建議評分的節奏判定因人與學科而異，提供合理預設並於 `SettingsModal` 開放各題型自訂秒數與一鍵重設；題目與解析顯示則抽為共用 `QuestionContentViewer`，相關設計模式紀錄見 [ui-component-patterns.md](../tech/ui-component-patterns.md)。

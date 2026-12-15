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
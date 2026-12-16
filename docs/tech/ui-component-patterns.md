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
   - `QuizSetupPanel` 與 `QuizPanel` 透過共用 hook（`usePaceTargets`）讀取同一份設定，確保出題預估時長、一鍵「套用建議 X 分」與交卷 SM-2 節奏判定始終一致。

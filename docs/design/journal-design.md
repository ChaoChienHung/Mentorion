# Design Journal

已完成、已驗收的里程碑摘要（原 `TODO.md`「已完成核心里程碑（歸檔摘要）」）。未完成工作留在根目錄 `TODO.md`。

## 已完成核心里程碑（Completed milestones）

- **Studio Minimal 介面與免登入工作區**：黑白灰設計、繁中／英文切換、Library 閱讀模式、Popup 測驗與手動出題、月曆與每日統計
- **只讀外部知識庫（Read-Only）與 Schema 驅動匯入**：`schemas/*.json`（`nexus`、`obsidian`、`plain-markdown`）、`schema_sources` 與 `notes.source_doc_id` 橋接
- **集中式題庫與 6 種題型**：`questions.json` + SQLite `notes.question_ids` 雙向同步、去重 AI 出題、申論題 0–5 SM-2 自動批改與蘇格拉底提示
- **多 LLM 統一介面與能力鎖定**：`GeminiProvider`、`OpenAIProvider`、`AnthropicProvider`、`GET /api/llm/status`、`POST /api/llm/key`（設定頁直接輸入並即時解鎖）、無 Key 全鎖定與非 Gemini 鎖定外部資源探索
- **AI 導師（AI Mentor）與 NotebookLM 風格研究**：外部資源探索（Google Search Grounding）、SQLite `note_resources` 收藏、網頁抓取摘要、跨來源進階出題
- **公開引擎 + 私有資料倉分離**：`MENTORION_VAULT_DIR` 指向獨立私有 `Mentorion-Vault`（`app.db`、`questions.json`、`library/`），設定頁即時顯示 Vault 路徑與 Git 備份狀態
- **工程品質基礎**：`pytest` 獨立暫存 Vault 測試隔離、GitHub Actions CI（後端 `pytest` + 前端 `tsc` & `vite build`）、移除過期 Streamlit 原型
- **AI 結構化整理與雙向 Prompt 橋接**：筆記庫新增「AI 結構化整理」（支援直接 LLM API 呼叫或 4-backtick Prompt Bridge 供外部 LLM 生成後回填解析），可整理 `->` 因果邏輯鏈、獨立選擇筆記語言與題目語言並可選是否隨筆記產生／追加題目
- **Soft Studio Minimal 介面元件庫與 375px 響應式修正**：自研 monochrome portal `CustomDatePicker`、`CustomSelect`、`GenreFilterDropdown`，統一柔和圓角與陰影層次，並重構 375px 手機版行事曆格線避免兩位數日期遭裁切
- **前後端架構模組化與 Code Splitting**：後端 `routes.py` 拆分為 7 個領域路由 + Pydantic Schema SSOT，前端 `App.tsx` 拆分 4 大視圖並導入 `React.lazy()` 與動態 Firebase 載入（主 JS chunk 縮減約 78.5%）及 TypeScript ESLint 實質檢查
- **安全隔離與工作流完善**：確立 `mentorion.*` 原生 ID 命名空間與外部 Vault 同步防撞守衛，開放僅限本機自建筆記的閱讀器就地編輯（外部 Vault 絕對唯讀），並統一由後端 `study_completions` 計算「今日學習量（Study Load：`New +2` / `Revision +1` / `Practice +1`）」取代寫死 `5.0 pt`

## 筆記、題庫與複習更新

- **閱讀與來源（T-025、T-044）**：獨立閱讀器支援四色標記。外部文件沿用來源對映與 `source_doc_id`，可接入 Nexus、Obsidian 或一般 Markdown。
- **排程（T-038）**：筆記與題目改用 FSRS-5，支援複習中與封存狀態。
- **題庫（T-040、T-042、T-043）**：題目改存 SQLite，可獨立於筆記管理，支援參數化數字、多選題與考卷匯出。早期的 `questions.json` 雙向同步已停用。

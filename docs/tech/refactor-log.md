# Refactor Log

過去重構整理的實作紀錄（原 `docs/dev-notes.md`「最近整理」）。開發流程見 [workflows/development-workflow.md](../workflows/development-workflow.md)。

## 最近整理（Refactor 記錄）

- 後端路由與 service 的介面已對齊：`/notes/scrape`、`/notes/generate-questions` 不再傳入未使用的 `db`。
- `Note` schema 統一使用 `qa`（List[ShortAnswer]），移除舊的 `questions/answers` 用法。
- `create_gemini_client()` 未設定 `GEMINI_API_KEY` 時不再直接 raise，方便在沒有金鑰的情況下跑測試與啟動服務。
- `requrest_throttler.py` 更名為 `request_throttler.py`，並修正 TypeError 訊息。
- Scraper 移除對 `crawl4ai` 的強耦合，改成 `requests + bs4`，避免在較舊 Python 版本被第三方套件型別語法卡住。
- 移除重複且過期的根目錄 `tests/` 與 `main.py`，新增可執行範例 `examples/demo_scrape_and_qa.py`（目前 repo 已無 `examples/` 目錄）。
- Python 依賴改為以 `setup.cfg` 為單一真相來源（SSOT），用 extras 管理 dev：
  - `pip install -e '.[dev]'`
- 已移除早期 Streamlit 原型（改由 `frontend/` React 介面統一承接）。

## 2026-12 架構重構與技術債清理

> 本輪前後端架構設計取捨與安全邊界說明見 [design/backend-design.md](../design/backend-design.md) 與 [design/frontend-design.md](../design/frontend-design.md)。

- **後端路由模組化與 Schema SSOT**：
  - 將原本 3,601 行的單體 `backend/app/api/v1/routes.py` 拆分為 7 個領域路由模組（`auth.py`、`scrape.py`、`tasks.py`、`library.py`、`quiz.py`、`coach.py`、`resources.py`）與共用輔助模組 `helpers.py`（位於 `backend/app/api/v1/routers/`）；`routes.py` 縮減為 19 行的匯總器（re-export `router`、`_sync_study_completions_for_user`、`note_service` 以維持相容性）。
  - 將散落於路由檔案內的 Pydantic 請求模型抽離至 `backend/app/schemas/` 作為單一真相來源（新增 `backend/app/schemas/library.py`，並擴充 `backend/app/schemas/quiz.py`），維持 `API -> Service -> Domain / DB` 單向分層與 OpenAPI 契約一致性。
  - 清理 Python 3.12 / Pydantic v2 / FastAPI 棄用 API：`user.py` 改用 `ConfigDict(from_attributes=True)`、`main.py` 改用 `lifespan` 上下文管理器、`security.py` 與 `dependencies.py` 改用 `datetime.now(timezone.utc)`、`setup.cfg` 明確設定 `asyncio_default_fixture_loop_scope = function`。
- **前端 `App.tsx` 拆解與 Code Splitting**：
  - 將 `frontend/src/App.tsx` 由 2,482 行拆分為 1,191 行（縮減約 52%），抽出 4 個獨立視圖元件：`OverviewView.tsx`、`CalendarScheduleView.tsx`、`NewTaskView.tsx`、`StatsView.tsx`（將 `recharts` 隔離於 `StatsView`）。
  - 於 `App.tsx` 對 8 個頁籤視圖與 `RevisionCardModal` 導入 `React.lazy()` + `<Suspense>` 懶加載；`handleConnectGoogle` 改為使用者觸發時才動態 `import("firebase/app")`、`import("firebase/auth")` 與設定檔，同時移除 22+ 項過時未使用匯入／狀態／舊處理函式，並以 `useCallback` 穩定 `authFetch` 與 `fetchData`。
  - 主入口 JS chunk（`dist/assets/index-*.js`）由 `1,229.27 kB`（gzip `350.88 kB`）降至 `264.36 kB`（gzip `81.57 kB`）。
- **前端依賴清理、ESLint 與共用工具**：
  - 移除未使用的 `bootstrap` 套件（避免不必要體積與樣式污染風險），導入 `typescript-eslint` 並更新 `frontend/eslint.config.js` 以實質檢查 `**/*.{js,jsx,ts,tsx}`（含 `react-hooks` 與 `react-refresh` 規則），消除主程式庫中靜默未偵測的 TS/Hook 警告。
  - 抽取共用前端輔助工具 `frontend/src/utils/apiError.ts` 與 `frontend/src/utils/questionMeta.ts`，統一錯誤解析與題型／難度詮釋資料，消除跨面板重複邏輯。
- **UI/UX 元件一致化與 AI 結構化整理**：
  - 實作 monochrome portal 元件 `CustomDatePicker.tsx`、`CustomSelect.tsx` 與 `GenreFilterDropdown.tsx`，統一採用 Soft Studio Minimal 圓角、邊框與輕柔陰影，取代系統原生彈窗控制項。
  - 修正 375px 手機版行事曆視圖（`CalendarScheduleView.tsx`）：於 `sm` 以下改用精簡狀態圓點指標（`sm:hidden`）與雙位數等寬排版（`tabular-nums`），桌面端保留任務標題標籤（`hidden sm:block`），解決窄螢幕日期數字被裁切問題。
  - 新增「AI 結構化整理」流程（`backend/app/schemas/note_ai.py`、`backend/app/domain/note_synthesizer.py`、`AiNoteComposerPanel.tsx`）：同時支援直接呼叫 LLM API 與 4-backtick Prompt Bridge（貼往外部瀏覽器端 LLM 後回填解析），支援 `->` 因果推導鏈整理、可選含題目／不含題目輸出及獨立 `question_language` 設定；原有出題流程亦同步支援直接 append 新題目與自訂 Prompt 橋接選項。
- **明確技術與安全邊界決策**：
  - **保留 `firebase` 並採動態載入**：因 Google Calendar OAuth（`signInWithPopup` + `GoogleAuthProvider`）仰賴 Firebase Auth 整合，決議保留 `firebase` 依賴但透過動態 `import()` 延後載入，兼顧首屏啟動速度與既有同步功能。
  - **`npm run dev:lan` 邊界定位**：Vite `dev:lan`（`--host 0.0.0.0`）僅定位於受信任的區域網路／單人本機開發測試用途，不作為對外公開部署或免驗證暴露介面。

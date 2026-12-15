# 實驗與踩坑紀錄（Provenance & Failure Log）

持續追加的紀錄檔：每次調整 Agent 工作流、Prompt 或架構護欄時，把「試過什麼、哪裡翻車、最後改成什麼護欄」簡要記下，避免後續切換不同工具或新對話時重複踩坑。

| 日期 | 工作流／改動 | 發生過的問題或漂移 | 解法／確立的護欄 |
| --- | --- | --- | --- |
| 2026-12-15 | AI 筆記整理事實查核（`note_synthesizer.py`） | 「零遺漏、不逐字照抄」的 Prompt 會忠實保留素材中的錯誤；Gemini 的 Google Search grounding 無法與強制 function calling 同請求併用。 | Prompt 加入「先查核、再整理」規則與 `## 查核與勘誤` 透明區塊；LLM API 改為 grounded 查核 -> 結構化兩階段，查核失敗 best-effort 不阻擋並寫入 `warnings`。 |
| 2026-12-15 | 筆記庫新增／切換視圖捲動位置（`EditorialReaderView` + `App.tsx`） | 儲存長篇 AI 筆記後，因為未 `await` `onNoteCreated()` 先閃回索引頁，加上僅靠瀏覽器高度縮減會觸發 `overflow-anchor` 與 `html { scroll-behavior: smooth }` 對桌機 `#app-workspace-scroll`／手機 `window` 的捲動卡頓。 | 寫入／編輯／刪除一律先 `await onNoteCreated()` 再切換視圖狀態，搭配 `useLayoutEffect` 呼叫 `resetWorkspaceScroll()`（桌機歸零容器 `scrollTop`、手機 `behavior: "instant"`）及 `[overflow-anchor:none]`。 |
| 2026-12-15 | 前端 ESLint 範圍與死碼累積 | 舊 `eslint.config.js` 僅檢查 `.js/.jsx`，導致 `App.tsx` 累積 22+ 未使用符號與 hook 依賴漏寫卻無警示。 | 導入 `typescript-eslint` 涵蓋 `**/*.{ts,tsx}` 並強制 `@typescript-eslint/no-unused-vars` 為 error。 |
| 2026-12-15 | Prompt Bridge Markdown 巢狀圍欄衝突 | 三反引號包裹整理結果時，筆記內含程式碼區塊會提前閉合外框，迫使舊版 Prompt 禁用標題、粗體與標準程式碼區塊。 | 統一改用四反引號（````` ````markdown `````）外框，並在 `note_synthesizer.py` 支援四／三反引號與 `<!-- mentorion-questions -->` 解析。 |
| 2026-12-13 | Rate limiter middleware（`dependencies.rate_limit`） | 在 `@app.middleware("http")` 裡 `raise HTTPException(429)` 不會經過 FastAPI 的例外處理，實際回 500，前端解析 JSON 失敗；瀏覽器實測快速重整就會碰到。 | Middleware 一律直接回 `JSONResponse`（429 + `Retry-After`），不 raise；`tests/test_rate_limit.py` 鎖住 429。 |
| 2026-12-02 | 文件體系重整（可攜文件範本） | 搬移文件時，根 `README.md`、`docs/api.md`、`docs/review-mode.md` 有作者未提交的變更，直接改寫會混入他人工作。 | 有未提交變更的文件先不動，改用轉址頁與 `HANDOFF.md` 記錄剩餘搬移，待作者提交後再完成。 |
| 2026-11-27 | 外部知識庫整合（如 `Nexus-Vault`） | 若讓學習或出題流程直接寫入外部 Markdown 筆記庫，會破壞來源檔案並與 Nexus 產生雙向寫入衝突。 | 維持外部知識庫完全 Read-Only；所有 SM-2 排程、集中題庫 `questions.json` 與 `note_resources` 統一由 Mentorion SQLite 與 `MENTORION_VAULT_DIR` 擁有。 |
| 2026-11-27 | LLM 模組測試與多 Provider 切換 | 測試若直接打真實 LLM API 或外網抓取，會在無金鑰或離線環境失敗，且無法穩定重現。 | 統一經由 `backend/app/core/llm/` 抽象，測試強制 Mock；未設 API Key 或非 Gemini 引擎時由 `GET /api/llm/status` 自動鎖定對應功能。 |

<!-- 後續有新的踩坑與護欄調整，請依格式往上追加。 -->

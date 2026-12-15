# REVIEW

## Awaiting review

- [ ] 2026-12-14 一批：多選題、統一錯誤格式、題庫匯出、隱藏已完成、npm audit、手機同網段連線、架構檢視
  - **Delivered:**
    - **多選題 `multi_select`**（一題可有多個正確答案，例：選出所有同義詞）：`schemas/quiz.py` 新增 `MultiSelectQuestion`（`options` ≥ 2 且不重複、`answers` ≥ 1 且都是選項；接受選項序號與 LLM 的 `answer` 欄位，驗證後去重並依選項順序排列），加入 `QuizQuestionItem`。`quiz_engine.py`：Function Calling 宣告、中英出題規則與 Prompt Bridge 範例都加入多選題（只在 `question_types` 含它時出現）。手動出題 API 接受 `answers`。前端：`QuizPanel`（核取方塊作答、集合相等判分、標出漏選、答錯進補救流程）、`QuizSetupPanel`（預設勾選）、`AiQuestionPanel`、`ManualQuestionComposer`（可標多個正解）、`QuestionBankManagerModal`／`UnlinkedQuestionsModal`（標籤與所有正解）。題庫檔格式只新增題型，不影響既有題目；沒有改 DB schema。
    - **Graph-Aware 出題補完**：`related_concepts` 原本只在 `/api/quiz/generate` 生效，這次 Prompt Bridge（`/api/quiz/prompt`）也支援（共用 `_related_concepts_block`）。
    - **統一錯誤格式**（TODO P2）：新增 `core/errors.py` 全域 handler，所有非 2xx 都是 `{"detail": str, "code": str}`，422 驗證錯誤另附 `errors: [{field, message}]`，Prompt Bridge 解析錯誤另附 `issues`；未預期例外回 500 且不外洩內部訊息。`detail` 一律是字串，前端既有的 `data.detail` 顯示不用改；`AiQuestionPanel` 改讀頂層 `issues`。`schemas/error.py`、`docs/api.md` 同步。
    - **題庫匯出**（TODO P3，部分）：`GET /api/notes/{note_id}/questions/export?format=csv|md`（`domain/question_export.py`）。CSV 可匯入試算表或 Anki 的「匯入文字檔」；Markdown 是考卷（可選不附解答）。題庫視窗右上加「CSV／考卷」下載。`.apkg` 沒做（需新依賴 genanki）。
    - **Review Journal 隱藏已完成**（TODO P2）：月曆與當日清單的「隱藏已完成」切換，只影響顯示、不刪資料，記在 localStorage；每日點數仍用全部任務計算。原本的「清除已完成」保留。
    - **npm audit**（TODO P2）：`npm audit fix`（不含 `--force`）把 23 個漏洞降到 4 個，只動 `package-lock.json`（semver 範圍內升級，沒有新增依賴）。剩下 4 個 high 都在 `firebase` 的相依（`@firebase/firestore`、`@grpc/grpc-js`），要升 firebase 13（major，可能破壞 Google 登入），留給你決定。
    - **手機同網段連線（MVP）**：`frontend` 的 `npm run dev:lan`（Vite `--host`；後端仍只綁 127.0.0.1，由 Vite 轉發 `/api`，不用 CORS）。README 與 `docs/workflows/development-workflow.md` 加說明與安全提醒。Tailscale 寫進 `TODO.md` 討論區。
    - **清理**：刪除沒被引用的 `frontend/src/api/notes.js`（寫死 `http://127.0.0.1:8000`、用沒安裝的 axios）。
  - **Evidence:** `pytest` 129 個通過（新增 `test_multi_select.py`：schema 排序／序號／`answer` 轉換／無效輸入、Prompt 只在選了才出現、Bridge 帶 `related_concepts`、貼回解析、手動出題端點、匯出 CSV／Markdown／不附解答／422／404；`test_errors.py` 6 個：字串 detail、結構化 detail 攤平、驗證錯誤、500 不外洩、未知路由、list detail；`test_rate_limit.py` 與 `test_prompt_bridge.py` 依新格式更新）。`npx tsc --noEmit`、`npm run lint`、`npm run build` 通過。`dev:lan` 以區網 IP 驗證頁面、`/health`、`/api/llm/status` 為 200，後端直連區網被拒。瀏覽器用暫時資料（`HOME`、`MENTORION_VAULT_DIR` 指到 scratchpad，:8010／:5180，無 API Key）實際操作：手動新增多選題（沒勾正解時顯示「請至少勾選一個正確答案」，勾兩個後儲存成功，題庫列表標出兩個正解）；題庫的 CSV／考卷下載內容正確（沒有題目時按鈕不顯示）；綜合練習只選一個正解 → 標出「漏選」並出現補救出題，選對兩個 → 兩個正解反黑；月曆「隱藏已完成」隱藏格子與清單裡的已完成任務、重新整理後仍保持、資料沒有被刪；桌面與 375px 都看過；錯誤格式在真實端點回 `{"code":"bad_request","detail":"Title is required."}`。過程中修了兩個問題：儲存後正解勾選沒清掉；當日任務標題列多一顆按鈕後在中等寬度被擠成一字一行（改成可換行）。另外看到 375px 時月曆格子的日期數字被切掉，是原本就有的，沒動。**沒有**用真的手機與真的 LLM 測。
  - **Review focus:** 多選題要不要「部分給分」（目前全對才算對）；錯誤 `code` 清單是否夠用；firebase 13 升級要不要做；以下架構建議要不要排進 TODO。
  - **架構檢視（建議，未實作）：**
    - `api/v1/routes.py` 3,500 行、76 個路由，`frontend/src/App.tsx` 2,400 行：建議依功能拆成 `APIRouter`（tasks／notes／questions／quiz／coach／resources／auth／llm），前端把月曆、總覽抽成元件。屬跨子系統重構，依 `AGENTS.md` 要先確認，這次沒動。
    - 沒帶 token 的請求會落到 `default_user`：本機單人沒問題，但 `dev:lan` 開到區網時，同網路的人都能讀寫資料。若要常用手機連線，建議至少加一個區網共用密碼（或改走 Tailscale，只讓自己的裝置連得到）。
    - 錯誤格式統一後，前端各處的 `data.detail || ...` 可以收斂成一個 `readError(res)` 工具。

- [ ] 可組合本地端工具組與 Schema 驅動架構規劃（已寫入 `TODO.md`）
  - **Delivered:** 更新 `TODO.md`（P2 `可組合架構與 Schema 驅動連動`），確立三項核心定位：(1) Mentorion 採開放且可自訂欄位對映的 Document Schema（以通用 `source_doc_id` 橋接，不綁定 Nexus）；(2) 獨立模式具備與 Nexus 一致的 Editorial Minimal Reading Mode，專注 SM-2 排程、日曆與出題（不含 Terminology / Knowledge Graph）；(3) 當與 Nexus 並存時，由 **Nexus 作為主整合入口（Composition Hub）** 掛載 Mentorion API，完整保留 Knowledge Graph 與 Terminology 並組合進複習與出題流程。
  - **Evidence:** 完整設計哲學已收錄於 `../Nexus/docs/architecture/composable-suite.md`；Nexus 端亦已備妥 `review: fresh | reviewed` schema、`PATCH /api/docs/:docId/review` 與 `npm run query` CLI。
  - **Review focus:** 確認可自訂 schema mapping 格式與 Phase 1（獨立 Reading Mode + `source_doc_id` 同步）優先順序，確認後即可開始實作。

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

- [ ] 每日學習模式（Daily Study Mode）
  - **Delivered:** 可開關的提醒模式：開始／結束日期（結束日可不填）、每日 new task 數（預設 5）。只算已完成的 `type=new` task，依 `scheduled_date` 歸日；revision、practice 不算；開啟前完成的也算。每天缺額累積成欠債，多做不互抵，補法是把 new task 排到欠的那天並完成。後端 `GET/PUT /api/daily-mode`（`schemas/daily_mode.py`、`domain/daily_mode.py`、新表 `daily_study_settings`，由 `create_all` 建立，沒有改既有表）；前端 `components/DailyModePanel.tsx`（側欄卡片、主畫面提醒、設定視窗）。規則見 `docs/specs/review-mode-spec.md` §4.5。
  - **Evidence:** `pytest` 95 個通過（新增 `test_daily_mode.py` 14 個：關閉、尚未開始、跨日欠債累積、多做不互抵、今天多做不抵、沒有結束日、已結束、結束日當天、開啟前已完成的算進去、revision／practice 不算、補過去某天、設定驗證與 422）；`npx tsc --noEmit`、`npm run lint`、`npm run build` 通過。瀏覽器用暫時 HOME 與 vault（:8010／:5180）在桌面與 375px 看過：卡片、提醒、欠債日期跳到新增任務並帶入日期、設定視窗儲存（含設結束日變成「已結束」）、關閉後提醒消失。
  - **追加（改 task 日期）：** 建立 task 本來就能選過去日期；新增 `PATCH /api/tasks/{task_id}/date` 與任務卡片上的日期欄，未完成 task 可移到任何一天（已完成回 409）。測試 3 個（建在過去日期會算進那天、移到過去日期補欠債並同步筆記日期、已完成／不存在／格式錯）；瀏覽器桌面與 375px：把 12/20 的 new task 改到 12/12 並完成，欠債 1 → 0。
  - **追加（移除舊點數赤字）：** 依使用者同意，側欄與總覽的「待補赤字／積分赤字（pts）」改成每日學習模式的「累積欠債（個）」，模式關閉時顯示開啟提示；`deficitPoints` 留在 `/api/stats`，只是 UI 不用。
  - **Review focus:** 欠債日期很多時只顯示前 7 個。

- [ ] AI 出題的兩種方式：LLM API／Prompt Bridge（產生 Prompt、貼回解析）
  - **Delivered:** 題庫的「AI 出題」與「新增題目」裡的「AI 出題」都打開同一個面板（`frontend/src/components/AiQuestionPanel.tsx`）：可多選題型、設定題數，再選「用 LLM API 產生」（沿用 `/api/quiz/generate`，沒有 API Key 時鎖住）或「產生 Prompt（貼到任何 LLM）」→ 把回答整段貼回 →「解析並預覽」→「存入題庫」。後端新增 `POST /api/quiz/prompt`、`POST /api/quiz/parse`（`quiz_engine.build_bridge_prompt`、`parse_pasted_questions`；出題規則抽成 `_question_rules` 與 Function Calling 共用）；schema 在 `backend/app/schemas/quiz.py`。沒有改 DB schema 或題庫格式。
  - **Evidence:** `pytest` 81 個測試通過（新增 `test_prompt_bridge.py`：Prompt 內容、剝圍欄、多題解析、`{{答案}}` 轉 `___`、錯誤標出第幾題與欄位、非 JSON／空回答、預覽不寫入、422 不寫入、存入與去重、缺 note 400／404）；`npx tsc --noEmit`、`npm run lint`、`npm run build` 通過。瀏覽器用暫時資料（獨立 HOME 與 vault、:8010／:5180、無 API Key）：LLM API 按鈕鎖住、產生 Prompt、貼回有錯的回答顯示「第 1 題 · answer」、修正後預覽 3 題、存入後題庫顯示 3 題；375px 寬度看過。**沒有**用真的 LLM 測。
  - **Review focus:** 面板放在題庫與新增題目兩處是否合適；Prompt 用英文規則（與 Function Calling 相同）是否需要中文版。

- [ ] 可組合本地端工具組與 Schema 驅動架構規劃（已寫入 `TODO.md`）
  - **Delivered:** 更新 `TODO.md`（P2 `可組合架構與 Schema 驅動連動`），確立三項核心定位：(1) Mentorion 採開放且可自訂欄位對映的 Document Schema（以通用 `source_doc_id` 橋接，不綁定 Nexus）；(2) 獨立模式具備與 Nexus 一致的 Editorial Minimal Reading Mode，專注 SM-2 排程、日曆與出題（不含 Terminology / Knowledge Graph）；(3) 當與 Nexus 並存時，由 **Nexus 作為主整合入口（Composition Hub）** 掛載 Mentorion API，完整保留 Knowledge Graph 與 Terminology 並組合進複習與出題流程。
  - **Evidence:** 完整設計哲學已收錄於 `../Nexus/docs/architecture/composable-suite.md`；Nexus 端亦已備妥 `review: fresh | reviewed` schema、`PATCH /api/docs/:docId/review` 與 `npm run query` CLI。
  - **Review focus:** 確認可自訂 schema mapping 格式與 Phase 1（獨立 Reading Mode + `source_doc_id` 同步）優先順序，確認後即可開始實作。

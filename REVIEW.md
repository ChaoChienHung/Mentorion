# REVIEW

## Awaiting review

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

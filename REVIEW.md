# REVIEW

## Awaiting review

- [ ] AI 出題的兩種方式：LLM API／Prompt Bridge（產生 Prompt、貼回解析）
  - **Delivered:** 題庫的「AI 出題」與「新增題目」裡的「AI 出題」都打開同一個面板（`frontend/src/components/AiQuestionPanel.tsx`）：可多選題型、設定題數，再選「用 LLM API 產生」（沿用 `/api/quiz/generate`，沒有 API Key 時鎖住）或「產生 Prompt（貼到任何 LLM）」→ 把回答整段貼回 →「解析並預覽」→「存入題庫」。後端新增 `POST /api/quiz/prompt`、`POST /api/quiz/parse`（`quiz_engine.build_bridge_prompt`、`parse_pasted_questions`；出題規則抽成 `_question_rules` 與 Function Calling 共用）；schema 在 `backend/app/schemas/quiz.py`。沒有改 DB schema 或題庫格式。
  - **Evidence:** `pytest` 81 個測試通過（新增 `test_prompt_bridge.py`：Prompt 內容、剝圍欄、多題解析、`{{答案}}` 轉 `___`、錯誤標出第幾題與欄位、非 JSON／空回答、預覽不寫入、422 不寫入、存入與去重、缺 note 400／404）；`npx tsc --noEmit`、`npm run lint`、`npm run build` 通過。瀏覽器用暫時資料（獨立 HOME 與 vault、:8010／:5180、無 API Key）：LLM API 按鈕鎖住、產生 Prompt、貼回有錯的回答顯示「第 1 題 · answer」、修正後預覽 3 題、存入後題庫顯示 3 題；375px 寬度看過。**沒有**用真的 LLM 測。
  - **Review focus:** 面板放在題庫與新增題目兩處是否合適；Prompt 用英文規則（與 Function Calling 相同）是否需要中文版。

- [ ] 可組合本地端工具組與 Schema 驅動架構規劃（已寫入 `TODO.md`）
  - **Delivered:** 更新 `TODO.md`（P2 `可組合架構與 Schema 驅動連動`），確立三項核心定位：(1) Mentorion 採開放且可自訂欄位對映的 Document Schema（以通用 `source_doc_id` 橋接，不綁定 Nexus）；(2) 獨立模式具備與 Nexus 一致的 Editorial Minimal Reading Mode，專注 SM-2 排程、日曆與出題（不含 Terminology / Knowledge Graph）；(3) 當與 Nexus 並存時，由 **Nexus 作為主整合入口（Composition Hub）** 掛載 Mentorion API，完整保留 Knowledge Graph 與 Terminology 並組合進複習與出題流程。
  - **Evidence:** 完整設計哲學已收錄於 `../Nexus/docs/architecture/composable-suite.md`；Nexus 端亦已備妥 `review: fresh | reviewed` schema、`PATCH /api/docs/:docId/review` 與 `npm run query` CLI。
  - **Review focus:** 確認可自訂 schema mapping 格式與 Phase 1（獨立 Reading Mode + `source_doc_id` 同步）優先順序，確認後即可開始實作。

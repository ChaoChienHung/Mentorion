# Handoff

## 快照（Snapshot）

- Updated: 2026-12-13. Branch: `main`.
- Stopping point: 「AI 出題」改成兩種方式：用 LLM API 產生（沒有 Key 時鎖住），或產生 Prompt 貼到任何 LLM、把回答貼回後解析預覽再存入題庫（`POST /api/quiz/prompt`、`POST /api/quiz/parse`，面板 `AiQuestionPanel.tsx`，題庫與新增題目兩處都有）。已 commit，等待審查（`REVIEW.md`）。之前的 `/grill-me` 健檢改進已在 `411d54c0` 提交。
- Working tree: 用 `git status --short` 確認。

## 進行中工作（In-progress work）

### 完成文件體系的根 README 與剩餘搬移

- **Context**: 可攜文件體系要求 `README.md` 擁有唯一完整的 Documentation ownership 表，`docs/` 檔名帶類別後綴。
- **Status**: `docs/` 其餘部分、`AGENTS.md`、`TODO.md`、`HANDOFF.md` 已完成；`AGENTS.md` 與 `docs/README.md` 已指向 `README.md`（Documentation ownership），但該章節尚待整理。
- **Next action**: (1) 依 Toolkit `project-readme-template.md` 重整 `README.md`；(2) `git mv` `docs/api.md` 至 `docs/specs/api-spec.md` 並刪除 `docs/doc-map.md`（`review-mode-spec.md` 已移入 `docs/specs/`、`llm-api-guide.md` 已移入 `docs/guide/`）；(3) 修正所有連結。

## 本次完成：AI 出題的 Prompt Bridge

- 後端：`quiz_engine._question_rules` 讓 Function Calling 與 Prompt Bridge 共用出題規則；`build_bridge_prompt` 要求回覆 `{"questions": [...]}` JSON；`parse_pasted_questions` 剝圍欄、接受 `{{答案}}` 填空、逐題用 `QuizQuestionItem` 驗證，錯誤回報 `{index, field, message}`，任何一題錯就整批不存。
- 前端：`AiQuestionPanel` 可多選題型與題數；LLM API 按鈕依 `/api/llm/status` 鎖住；Prompt → 貼回 → 預覽 → 存入。
- 驗證：`pytest` 81、tsc、lint、build；瀏覽器用暫時資料（桌面與 375px）。沒有用真的 LLM 測。

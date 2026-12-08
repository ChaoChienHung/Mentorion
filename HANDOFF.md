# Handoff

## 快照（Snapshot）

- Updated: 2026-12-08. Branch: `main`.
- Stopping point: 已完成「題庫管理模式（Question Bank Manager）」前後端 CRUD 與雙向同步、黑白極簡 `ToastBanner` / `ConfirmDialog`（移除所有原生 `alert` / `confirm`）、Pattern A/B 階級排程與作答後鎖定。
- Working tree: 包含上述複習排程、作答鎖定、綜合強化練習與文件同步改動（尚未提交）。

## 進行中工作（In-progress work）

### 完成文件體系的根 README 與剩餘搬移

- **Context**: 可攜文件體系要求 `README.md` 擁有唯一完整的 Documentation ownership 表，`docs/` 檔名帶類別後綴。
- **Status**: `docs/` 其餘部分、`AGENTS.md`、`TODO.md`、`HANDOFF.md` 已完成；`AGENTS.md` 與 `docs/README.md` 已指向 `README.md`（Documentation ownership），但該章節尚待整理。
- **Next action**: (1) 依 Toolkit `project-readme-template.md` 重整 `README.md`；(2) `git mv` `docs/api.md` 至 `docs/specs/api-spec.md` 並刪除 `docs/doc-map.md`（`review-mode-spec.md` 已移入 `docs/specs/`、`llm-api-guide.md` 已移入 `docs/guide/`）；(3) 修正所有連結。

## 本次完成：單軌熟練度、Pattern A/B/C 動態排程、單一 Revision 不變量與規格書整合

- 後端：啟用 SQLite `PRAGMA foreign_keys=ON` 並在刪除筆記時連帶清除所有任務；強制每篇筆記最多同時存在一筆待辦 Revision（重複排程回傳 `409`）；將 Pattern A（`2ⁿ`）與 Pattern B（`3ⁿ`）改為階級式升降排程；`question_mastery` 改為單軌 `+1/-1`（`0–5`）；新增 `POST /api/questions/attempts/batch`、`POST /api/quiz/pool`、跨筆記 `POST /api/tasks/practice-log` 及集中題庫 CRUD `GET/PUT/DELETE /api/notes/{note_id}/questions`。
- 前端：以 `FeedbackOverlay`（`ToastBanner` + `ConfirmDialog`）全面取代原生 `alert`/`confirm`；新增 `QuestionBankManagerModal` 支援瀏覽、搜尋、編輯、刪除與新增／AI 生成題目（由閱讀頁與 `RevisionCardModal` 開啟）；作答後鎖定選項與輸入；`Mastery-First` 與「綜合強化練習」獨立分頁已完成。
- 文件：已將 `docs/review-mode.md` 搬移並更新為 `docs/specs/review-mode-spec.md`，`docs/llm-api-guide.md` 搬移至 `docs/guide/llm-api-guide.md`。

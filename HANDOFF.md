# Handoff

## 快照（Snapshot）

- Updated: 2026-12-14. Branch: `main`.
- Stopping point: (1) 完成任務紀錄解耦為獨立不可變帳本表 `study_completions`（`dad47a77`，已 push）；(2) 新增「未連結題目隔離區（Unlinked Questions Pool）」：`DELETE /api/notes/{id}`、`/api/library/notes/{note_id}` 與 `POST /api/notes/{note_id}/questions/{question_id}/unlink` 主動將題目轉入未連結區（保留 `former_note_title` / `former_source_doc_id` 與 `question_mastery`），並提供 `GET /api/questions/unlinked`、`POST /api/questions/unlinked/reassign`、`POST /api/questions/unlinked/delete` 及前端 `UnlinkedQuestionsModal.tsx`（含自我修復懸空孤兒題），已驗證並提交。前兩項每日學習模式與 AI 出題 Prompt Bridge（`c9ea37f7`）見 `REVIEW.md`。
- Working tree: 用 `git status --short` 確認。

## 進行中工作（In-progress work）

### 完成文件體系的根 README 與剩餘搬移

- **Context**: 可攜文件體系要求 `README.md` 擁有唯一完整的 Documentation ownership 表，`docs/` 檔名帶類別後綴。
- **Status**: `docs/` 其餘部分、`AGENTS.md`、`TODO.md`、`HANDOFF.md` 已完成；`AGENTS.md` 與 `docs/README.md` 已指向 `README.md`（Documentation ownership），但該章節尚待整理。
- **Next action**: (1) 依 Toolkit `project-readme-template.md` 重整 `README.md`；(2) `git mv` `docs/api.md` 至 `docs/specs/api-spec.md` 並刪除 `docs/doc-map.md`（`review-mode-spec.md` 已移入 `docs/specs/`、`llm-api-guide.md` 已移入 `docs/guide/`）；(3) 修正所有連結。

## 本次完成：每日學習模式

- 規則（與使用者確認過）：只算已完成的 `type=new` task，依 `scheduled_date` 歸日；revision、practice 不算；後端本機時區午夜切；每天各算各的，多做不抵；補欠債是把 new task 排到那天並完成。開啟前完成的照算（每次從 task 重算）。Task／筆記不加 start date 欄位，開始／結束日期只屬於模式本身。契約：`docs/specs/review-mode-spec.md` §4.5、`docs/api.md`。
- 後端：`schemas/daily_mode.py`、純函式 `domain/daily_mode.py`、`routes.py` 末段（`_local_today` 可在測試 monkeypatch）；DB 只新增表 `daily_study_settings`（`create_all` 建立）。
- 前端：`components/DailyModePanel.tsx`（側欄卡片、主畫面提醒、設定視窗），`App.tsx` 的 `fetchData` 一起抓 `/api/daily-mode`。
- 驗證：`pytest` 95、tsc、lint、build；瀏覽器用暫時 HOME／vault（:8010／:5180）桌面與 375px。
- 追加：任務卡片（`RevisionCardModal`）的「本次排程」可直接改日期（`PATCH /api/tasks/{task_id}/date`，只限未完成 task，可選過去日期），用來把 task 補到欠債的那天。

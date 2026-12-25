# Handoff

## 快照（Snapshot）

- Updated: 2026-12-23. Branch: `main`.
- 最新完成（2026-12-25）：共用 Markdown Viewer、筆記圖檔端點、離線文件搜尋、因果推導提示詞，已 commit、未 push，見 `REVIEW.md` 最上面一筆。
- 前一項（2026-12-23）：手機底部導覽、加到主畫面、Tailscale 連線設定，尚未用真的手機測，見 `REVIEW.md`。
- 前一項（2026-12-23）：標籤統計改成每個標籤都計入並換成長條圖、側欄底部重排、行事曆連線移到設定，驗證見 `REVIEW.md` 最上面一筆。
- 前一項（2026-12-23）：筆記內加入任務、新增任務的筆記搜尋、測驗自動停止計時、必修與選修對調，驗證見 `REVIEW.md`。
- 前一項（2026-12-23）：筆記與題目改用標籤取代分類，契約見 `docs/specs/review-mode-spec.md` §4.6，驗證見 `REVIEW.md`。真實 Vault 已轉換（2026-12-23，前後內容雜湊相同）。
- 前一項（2026-12-22）：快速筆記彈出視窗，契約見 `docs/api.md`（快速筆記），驗證見 `REVIEW.md`。
- 前一項：複習排程統一到 FSRS-5（`domain/fsrs.py`、`note_schedule.py`、`question_schedule.py`、啟動換算 `fsrs_migration.py`），四級評分，最長 180 天不畢業，題目與筆記可封存。契約：`docs/specs/review-mode-spec.md`；細節、舊資料影響與驗證見 `REVIEW.md`。
- 前一項驗證：`pytest` 229 passed、`tsc`、`lint`、`build`、`check_docs` 通過；瀏覽器用 Vault 副本看過評分、封存、熟練度標籤（桌面＋375px）。
- 真實 `app.db`：`quick_notes` 表於下次啟動後端時自動建立；FSRS 換算也在啟動時執行，是否已跑過未確認。
- 後續：Nexus 改送四級 `grade`（目前送 `mode: "sm2"` 0–5，後端相容）。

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

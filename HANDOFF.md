# Handoff

## 快照（Snapshot）

- Updated: 2026-12-08. Branch: `main`.
- Stopping point: 已實作 SM-2 365 天畢業／結束規則（`pattern == "C"` 與 `record-by-source` `mode == "sm2"` 在 `grade >= 3` 且推算間隔 `>= 365` 天時不再建立下次任務、保留完成紀錄並清空 `next_review_date`），並同步前後端顯示、單元測試與 `docs/review-mode.md`。
- Working tree: 除本次 365 天畢業規則變更外無其他未提交改動（先前難度分級變更已於工作樹提交）。

## 進行中工作（In-progress work）

### 完成文件體系的根 README 與剩餘搬移

- **Context**: 可攜文件體系要求 `README.md` 擁有唯一完整的 Documentation ownership 表，`docs/` 檔名帶類別後綴。
- **Status**: `docs/` 其餘部分、`AGENTS.md`、`TODO.md`、`HANDOFF.md` 已完成；`AGENTS.md` 與 `docs/README.md` 已指向 `README.md`（Documentation ownership），但該章節尚待整理。
- **Next action**: (1) 依 Toolkit `project-readme-template.md` 重整 `README.md`；(2) `git mv` `docs/api.md`、`docs/review-mode.md`、`docs/llm-api-guide.md` 至 `docs/specs/` 並刪除 `docs/doc-map.md`；(3) 修正所有連結。

## 本次完成：1–5★ 難度、統一測驗設定、熟練度優先與 Activity Heatmap

- 後端與題庫：完成 SM-2 365 天畢業規則；`QuestionDifficulty` 改為 `1..5` 星（並將 `Mentorion-Vault/questions.json` 共 430 題轉換驗證）；新增 SQLite `question_attempts` / `question_mastery`、`/api/tasks/practice-log`、`/api/questions/attempt`、`/api/questions/mastery`、`GET /api/stats` 星數完成統計與 365 天 `activityHeatmap`／連續天數；修復手動 `Practice` 建立與完成不會再誤生 `revision`。
- 前端：修復 Calendar 日期格長標題溢出；移除 `RevisionCardModal` 冗餘難易度滑桿；統一 `QuizSetupPanel`（題型、Shuffle / Mastery-First、混合 / 依星數指定題數、`10/20/30/40/全部`）；閱讀頁若有當日到期任務會直開 `RevisionCardModal`，否則以獨立測驗執行並可選擇記錄當日 `Practice`；Stats 頁新增總完成題數、1★–5★ 統計與黑白極簡 `ActivityHeatmap`。

# Handoff

## 快照（Snapshot）

- Updated: 2026-12-09. Branch: `main`.
- Stopping point: 已完成全部 `/grill-me` 健檢改進：雙軌每日目標、已畢業筆記重開歸零不影響 `completedSeries`、手動資料夾同步缺檔清理、以及自由作答題型（簡答／開放／短申論／申論）統一支援「有 AI 回傳評語＋答對/未熟判定、無 AI 時自我審核」。
- Working tree: 上述改進與單元測試已完成（尚待確認後提交）。

## 進行中工作（In-progress work）

### 完成文件體系的根 README 與剩餘搬移

- **Context**: 可攜文件體系要求 `README.md` 擁有唯一完整的 Documentation ownership 表，`docs/` 檔名帶類別後綴。
- **Status**: `docs/` 其餘部分、`AGENTS.md`、`TODO.md`、`HANDOFF.md` 已完成；`AGENTS.md` 與 `docs/README.md` 已指向 `README.md`（Documentation ownership），但該章節尚待整理。
- **Next action**: (1) 依 Toolkit `project-readme-template.md` 重整 `README.md`；(2) `git mv` `docs/api.md` 至 `docs/specs/api-spec.md` 並刪除 `docs/doc-map.md`（`review-mode-spec.md` 已移入 `docs/specs/`、`llm-api-guide.md` 已移入 `docs/guide/`）；(3) 修正所有連結。

## 本次完成：單軌熟練度、Pattern A/B/C 動態排程、單一 Revision 不變量與規格書整合

- 後端：`POST /api/quiz/grade-essay` 回傳明確 `is_correct`（答對/未熟）並支援簡答與開放題；`POST /api/tasks/from-note` 重開已畢業筆記時歸零本輪計數器且保留歷史 `completedSeries` 統計；`POST /api/schema-sync/import` 於同步資料夾時清理外部已刪檔的待辦 `Revision`；`GET /api/stats` 新增雙軌複習進度 `todayDueRevisionsCompleted` / `todayDueRevisionsTotal`。
- 前端：`QuizPanel` 將 `short_answer`、`open`、`short_essay`、`essay` 統一為一致的自由作答介面（有 LLM 時 AI 批改給評語與 `答對`/`未熟` 判定，無 LLM 或直接顯示答案時皆可自我檢核）；左側邊欄拆為「新學與練習 (5.0)」＋「今日到期複習」雙軌進度。
- 文件：已將 `docs/review-mode.md` 搬移並更新為 `docs/specs/review-mode-spec.md`，`docs/llm-api-guide.md` 搬移至 `docs/guide/llm-api-guide.md`。

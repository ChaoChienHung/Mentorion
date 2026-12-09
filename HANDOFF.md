# Handoff

## 快照（Snapshot）

- Updated: 2026-12-09. Branch: `main`.
- Stopping point: 已完成 365 天畢業「已完成系列（`completedSeries`）」與分類後綴（`genre`）多選篩選統計、取消完成計數器回滾修復、題庫管理模式、黑白極簡 `ToastBanner`/`ConfirmDialog` 與示範 `data/questions.json` + `data/library/`。
- Working tree: 本次新增 `completedSeries` 與多選領域篩選（尚待最後驗證與確認是否提交）。

## 進行中工作（In-progress work）

### 完成文件體系的根 README 與剩餘搬移

- **Context**: 可攜文件體系要求 `README.md` 擁有唯一完整的 Documentation ownership 表，`docs/` 檔名帶類別後綴。
- **Status**: `docs/` 其餘部分、`AGENTS.md`、`TODO.md`、`HANDOFF.md` 已完成；`AGENTS.md` 與 `docs/README.md` 已指向 `README.md`（Documentation ownership），但該章節尚待整理。
- **Next action**: (1) 依 Toolkit `project-readme-template.md` 重整 `README.md`；(2) `git mv` `docs/api.md` 至 `docs/specs/api-spec.md` 並刪除 `docs/doc-map.md`（`review-mode-spec.md` 已移入 `docs/specs/`、`llm-api-guide.md` 已移入 `docs/guide/`）；(3) 修正所有連結。

## 本次完成：單軌熟練度、Pattern A/B/C 動態排程、單一 Revision 不變量與規格書整合

- 後端：啟用 `PRAGMA foreign_keys=ON`；強制每篇筆記最多一筆待辦 Revision（重複回傳 `409`）；Pattern A/B 階級升降排程且達 `>= 365` 天畢業；`uncomplete` 重播歷史回滾計數器；`GET /api/stats` 新增 `completedSeries`（達 365 天畢業系列數）、`availableGenres`（分類路徑後綴）、`genreStats` 與 `?genres=` 多選篩選；題庫 CRUD `GET/PUT/DELETE /api/notes/{note_id}/questions`。
- 前端：`FeedbackOverlay` 全面取代原生彈窗；`QuestionBankManagerModal` 支援編輯／刪除／逐行選項顯示；`Stats` 頁新增「已完成系列」指標、多選 `GenreFilterDropdown` 與「各領域統計」表；統一繁英簡潔文案。
- 文件：已將 `docs/review-mode.md` 搬移並更新為 `docs/specs/review-mode-spec.md`，`docs/llm-api-guide.md` 搬移至 `docs/guide/llm-api-guide.md`。

# Handoff

## 快照（Snapshot）

- Updated: 2026-12-02. Branch: `main`.
- Stopping point: 文件已改為可攜文件體系（`docs/specs|rules|workflows|guide|design|tech|agents`、`docs/README.md`、本檔）；`pytest backend/app/tests` 已跑。根目錄 `README.md` 與 `docs/api.md`、`docs/review-mode.md` 因有作者未提交的變更（練習題難度分級功能）而未改動。
- Working tree: 作者未提交的難度分級變更（`README.md`、`docs/api.md`、`docs/review-mode.md`、`backend/app/**`、`frontend/src/components/*`）需保留。以 `git status --short` 確認；本檔可能已過期。

## 進行中工作（In-progress work）

### 完成文件體系的根 README 與剩餘搬移

- **Context**: 可攜文件體系要求 `README.md` 擁有唯一完整的 Documentation ownership 表，`docs/` 檔名帶類別後綴。
- **Status**: `docs/` 其餘部分、`AGENTS.md`、`TODO.md`、`HANDOFF.md` 已完成；`AGENTS.md` 與 `docs/README.md` 已指向 `README.md`（Documentation ownership），但該章節尚不存在。
- **Open issue**: 作者的難度分級變更提交前，不能動 `README.md`、`docs/api.md`、`docs/review-mode.md`。
- **Next action**: 作者提交後：(1) 依 Toolkit `project-readme-template.md` 重整 `README.md`（Quick start、Terminology、Repository Map、Everyday workflow、Documentation ownership），保留環境變數與 Mentorion-Vault 內容；(2) `git mv` `docs/api.md` → `docs/specs/api-spec.md`、`docs/review-mode.md` → `docs/specs/review-mode-spec.md`、`docs/llm-api-guide.md` → `docs/specs/llm-api-spec.md`；(3) 刪除 `docs/doc-map.md` 轉址頁；(4) 修正所有連結（`README.md`、`TODO.md`、`docs/README.md`、`docs/rules/collaboration-rules.md`）。

## 本次複習題型設定

- 筆記測驗可篩選題型和題數；排程複習預設只選選擇／是非／填空，使用者可自行切換。桌面互動篩選已驗證；lint、TypeScript、建置通過，後端 54 項測試通過（需避免本機 readline 匯入崩潰）。行動版互動尚待實機驗證。

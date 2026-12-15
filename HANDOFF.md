# Handoff

## 快照（Snapshot）

- Updated: 2026-12-15. Branch: `main`.
- Stopping point: (1) 完成「AI 結構化整理」雙軌流程、`Soft Studio Minimal` 介面元件與 375px 手機版月曆格線修正；(2) 完成前後端架構重構（`routes.py` 拆為 7 個領域路由 + Schemas SSOT；`App.tsx` 拆出 4 大視圖 + `React.lazy()` + 動態 `firebase` import + `typescript-eslint`）；(3) 完成分類 suffix 顯示、`mentorion.*` 原生 ID 命名空間隔離與外部 Vault 防撞守衛、僅限本機自建筆記的就地編輯（`PATCH /api/library/notes/{note_id}` + `is_editable`），以及後端 SSOT 的「**今日學習量（Study Load）**」（`New +2 pt`、`Revision +1 pt`、`Practice +1 pt`，取代寫死 `5.0 pt` 進度條並以實際完成日計算）。
- 驗證狀態：`./venv/bin/python -m pytest backend/app/tests`（148 passed）、`npx tsc --noEmit`、`npm run lint`（0 errors）、`npm run build` 全部通過；即時瀏覽器互動檢查（桌面／375px）因本機未開啟 Chrome remote debugging（`DevToolsActivePort`）暫未執行。
- Working tree: 已整理並推送本次更新；作者原有的 `REVIEW.md`、`TODO.md`、`tools/check_docs.py` 未更動、留於本地工作區。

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

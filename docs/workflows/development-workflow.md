# Development Workflow

本 repo 的日常開發與提交前自檢流程。必須遵守的協作規則見 [rules/collaboration-rules.md](../rules/collaboration-rules.md)；過去的重構紀錄見 [tech/refactor-log.md](../tech/refactor-log.md)。

## 1. 啟動開發環境

### Backend

```bash
pip install -e '.[dev]'
./venv/bin/uvicorn backend.app.main:app --reload --reload-dir backend
```

### Frontend

```bash
cd frontend
npm ci
npm run dev
```

手機測試（同一網路，如手機熱點）：改跑 `npm run dev:lan`，用 Vite 印出的 `Network:` 網址開啟；後端仍只聽本機。外出連線用 `npm run phone` 加 Tailscale。步驟見 [README](../../README.md)。

## 2. 任務管理

- 新工作寫入 `TODO.md`；完成且待作者驗收時移到 `REVIEW.md`，驗收後移除，並把值得保留的結論寫入 `docs/`（例如 [design/journal-design.md](../design/journal-design.md)），避免 TODO 長期堆積噪音。

## 3. 提交前自檢

```bash
pip install -e '.[dev]'
./venv/bin/python -m pytest backend/app/tests
```

若有改動前端：

```bash
cd frontend
npm run lint
npm run build
```

CI（`.github/workflows/ci.yml`）另外執行 `npx tsc --noEmit`。

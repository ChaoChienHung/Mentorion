# Collaboration Rules

協作時必須遵守的基本規則。提交前的檢查步驟見 [workflows/development-workflow.md](../workflows/development-workflow.md)；任務生命週期與各根文件分工見根目錄 `AGENTS.md` 與 `README.md`（Documentation ownership）。

## Ground Rules

- Schema 單一真相來源：`backend/app/schemas/`
- API 契約以 OpenAPI 為準（前端不得硬編假設）
- 測試不可依賴外網與真實金鑰
- 任何契約變更必須同步更新文件（README + [api.md](../api.md)）

## Ownership

- Backend：`backend/app/**`
- Frontend：`frontend/**`
- Docs：`README.md`、`AGENTS.md`、`docs/**`、`HANDOFF.md`、`TODO.md`、`REVIEW.md`（逐檔分工見 `README.md` 的 Documentation ownership）

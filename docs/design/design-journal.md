# Design Journal

已完成、已驗收的里程碑摘要（原 `TODO.md`「已完成核心里程碑（歸檔摘要）」）。未完成工作留在根目錄 `TODO.md`。

## 已完成核心里程碑（Completed milestones）

- **Studio Minimal 介面與免登入工作區**：黑白灰設計、繁中／英文切換、Library 閱讀模式、Popup 測驗與手動出題、月曆與每日統計
- **只讀外部知識庫（Read-Only）與 Schema 驅動匯入**：`schemas/*.json`（`nexus`、`obsidian`、`plain-markdown`）、`schema_sources` 與 `notes.source_doc_id` 橋接
- **集中式題庫與 6 種題型**：`questions.json` + SQLite `notes.question_ids` 雙向同步、去重 AI 出題、申論題 0–5 SM-2 自動批改與蘇格拉底提示
- **多 LLM 統一介面與能力鎖定**：`GeminiProvider`、`OpenAIProvider`、`AnthropicProvider`、`GET /api/llm/status`、`POST /api/llm/key`（設定頁直接輸入並即時解鎖）、無 Key 全鎖定與非 Gemini 鎖定外部資源探索
- **AI 導師（AI Mentor）與 NotebookLM 風格研究**：外部資源探索（Google Search Grounding）、SQLite `note_resources` 收藏、網頁抓取摘要、跨來源進階出題
- **公開引擎 + 私有資料倉分離**：`MENTORION_VAULT_DIR` 指向獨立私有 `Mentorion-Vault`（`app.db`、`questions.json`、`library/`），設定頁即時顯示 Vault 路徑與 Git 備份狀態
- **工程品質基礎**：`pytest` 獨立暫存 Vault 測試隔離、GitHub Actions CI（後端 `pytest` + 前端 `tsc` & `vite build`）、移除過期 Streamlit 原型

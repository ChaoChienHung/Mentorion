# TODO

本文件只保留尚未完成的工作；已完成、待作者驗收的工作移到 `REVIEW.md`，已驗收的里程碑摘要見 [docs/design/design-journal.md](docs/design/design-journal.md)。

## 任務規則（Task rules）

- 一個 checkbox 一項任務，寫清楚結果與交付條件（Acceptance）。
- 只在影響實作時記錄範圍與相依。
- 長期想法留在這裡，直到被接受、否決或完成。

## 任務分類（Task classification）

- `P0..P4` 表示重要性與影響（P1 短期高價值、P2 品質與可維運、P3 產品化與擴充），不代表實作成本。
- `Agent-friendly`：規則與驗收明確，可少量確認後交給 Agent。
- `Author-driven`：取決於作者的判斷、取向、命名或方向。
- 快速判斷：核心是「做出來」偏 Agent-friendly；核心是「決定它該是什麼」偏 Author-driven。高優先不代表 Author-driven。

## Agent-friendly

- [ ] **P1** Graph-Aware 跨概念進階出題（低耦合可選介面）
  - **Context:** 以**可選 Context 欄位**（不寫死綁定 Nexus）擴充出題契約。
  - **Scope:** `QuizGenerateRequest` 支援選填 `related_concepts: List[{label, relation, summary}]`；`backend/app/schemas/quiz.py`、`quiz_engine.py`、[docs/api.md](docs/api.md)。
  - **Acceptance:** 當外部知識庫（如 Nexus 或 Obsidian wikilinks）有提供關聯概念時，自動生成跨概念比較／差異辨析題；未提供時無痛降級。
- [ ] **P1** Image to Note（拍照轉筆記）
  - **Context:** 支援拍照 / 圖片上傳後轉成筆記（輸出沿用既有 `Note` schema）。
  - **Scope:** 規劃 `POST /notes/from-image`（串接多模態 LLM API）；前端提供上傳預覽、轉換結果確認、失敗重試。
  - **Acceptance:** 上傳圖片可得到符合 `Note` schema 的筆記，失敗可重試；測試 Mock 多模態 LLM。
- [ ] **P2** 統一後端 Error Handling
  - **Scope:** 統一 `ErrorResponse` 格式與常見錯誤碼。
  - **Acceptance:** 各端點錯誤回傳一致格式，並同步更新 [docs/api.md](docs/api.md)。
- [ ] **P2** Frontend `npm audit` 漏洞檢視與依賴清理
  - **Acceptance:** `npm audit` 結果已檢視並處理；`npm run lint && npm run build` 通過。
- [ ] **P2** Review Journal 清理策略
  - **Scope:** 提供 archive / hide completed（見 [docs/design/review-journal-design.md](docs/design/review-journal-design.md)「Archive / Clear」）。
  - **Acceptance:** 月曆視圖可隱藏已完成項目，不做真刪除。
- [ ] **P3** 進階複習統計可視化
  - **Scope:** 遺忘曲線、SM-2 間隔分布、弱項分類熱圖。
  - **Acceptance:** 統計資料由後端聚合，前端只負責呈現。
- [ ] **P3** 匯出相容格式
  - **Scope:** Anki `.apkg` / CSV / Markdown 考卷。
  - **Acceptance:** 題庫可匯出為上述格式並能被對應工具讀取。

## Author-driven

- [ ] **P1** Library 外接筆記排程策略微調
  - **Decision needed:** 外接筆記如何（手動或條件式）進入 SM-2 Pattern A/B/C。
  - **Acceptance:** 策略確定且外部庫保持只讀。
- [ ] **P2** Google Calendar 雙向同步完善
  - **Decision needed:** 目前已有基礎匯出／連接主控台；後續自動 sync 的範圍與衝突處理策略。
  - **Acceptance:** 同步與衝突處理行為符合決定的策略。
- [ ] **P3** 題目策略優化
  - **Decision needed:** 短答／MCQ／填空／申論混合比例、難度分級、依弱項自動補題的規則。
  - **Acceptance:** 出題結果符合決定的比例與分級規則。
- [ ] **P3** 多使用者模式
  - **Decision needed:** 可選開啟的範圍；單人本地端預設仍維持免登入直入。
  - **Acceptance:** 預設單人免登入行為不退化。

## 討論（Discussion）

- 舊的後端待辦（原 `backend/DevNotes.md` TODO，部分可能已被 SM-2、難度分級或 Study Coach 功能取代，需作者確認是否仍有效）：
  - Add revision test using LLM
  - Store the revision record for further spaced repetition revision
  - Add difficulty as the revision level increase
  - Add questions reviewer and answer checker

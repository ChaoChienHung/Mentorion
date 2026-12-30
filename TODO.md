# TODO

本文件只保留尚未完成的工作；已完成、待作者驗收的工作移到 `REVIEW.md`，已驗收的里程碑摘要見 [docs/design/design-journal.md](docs/design/design-journal.md)。

## 任務規則（Task rules）

- 一個 checkbox 一項任務，寫清楚結果與交付條件（Acceptance）。
- 只在影響實作時記錄範圍與相依。
- 長期想法留在這裡，直到被接受、否決或完成。
- 一個任務可以是大方向，底下再縮排兩格列出選填子項（`  - [ ]`）；子項是朝父項推進的步驟時，驗收條件寫在父項，子項各自交付時寫在子項。
- 子項全部勾選或刪除後才勾父項；`python3 tools/check_docs.py` 會標出「父項已勾、子項未勾」。

## 任務分類（Task classification）

- `P0..P4` 表示重要性與影響（P1 短期高價值、P2 品質與可維運、P3 產品化與擴充），不代表實作成本。
- `Agent-friendly`：規則與驗收明確，可少量確認後交給 Agent。
- `Author-driven`：取決於作者的判斷、取向、命名或方向。
- 快速判斷：核心是「做出來」偏 Agent-friendly；核心是「決定它該是什麼」偏 Author-driven。高優先不代表 Author-driven。

## Agent-friendly

- [ ] **P1** Image to Note（拍照轉筆記）
  - **Context:** 支援拍照 / 圖片上傳後轉成筆記（輸出沿用既有 `Note` schema）。
  - **Scope:** 規劃 `POST /notes/from-image`（串接多模態 LLM API）；前端提供上傳預覽、轉換結果確認、失敗重試。
  - **Acceptance:** 上傳圖片可得到符合 `Note` schema 的筆記，失敗可重試；測試 Mock 多模態 LLM。
- [ ] **P2** Frontend `firebase` 13 升級（`npm audit` 剩下的 4 個 high）
  - **Context:** 2026-12-14 已跑 `npm audit fix`（23 → 4）；剩下的都在 firebase 12 的相依（`@firebase/firestore`、`@grpc/grpc-js`），要 major 升級。
  - **Acceptance:** 升到 firebase 13 後 Google 登入仍可用；`npm audit` 無 high；`npm run lint && npm run build` 通過。
- [ ] **P2** Question Bank 10 萬題規模化（Scaling to 100k questions）
  - **Context:** 以每日學習模式 5 tasks × 50 題 × 365 天估算（~9.1 萬題/年），目前 `GET /api/questions` 全表載入與 Pydantic 驗證在 ~5k–10k 題開始變慢，且 `.in_(ids)` 未分塊在 32,766 題會撞上 SQLite `SQLITE_MAX_VARIABLE_NUMBER` 上限。
  - [ ] **Phase 1（基礎線：後端分頁 + 消滅 N+1 + SQLite 調校）**
    - **Scope:** `GET /api/questions` 支援 `limit`/`offset` 並將篩選、排序、facets 下推 SQL（只對當頁跑 Pydantic 組裝），前端 `QuestionBankView` 改向後端拉下一頁；修掉 `/api/quiz/pool` 與 `batch_update_questions` 的 N+1；所有 `.in_(ids)` 分塊（每批 500）；`session.py` 預設關閉 `echo=True` 並開啟 SQLite WAL、補 `question_mastery(user_id, question_id)` 複合索引。
    - **Acceptance:** 分頁、篩選、排序、facets 與批次操作（含 >1,000 IDs）有單元測試覆蓋且行為不退化；`GET /api/questions` 不再全表載入與驗證所有題目。
  - [ ] **Phase 2（破萬題後：全文搜尋、去重與前端清單記憶體控制）**
    - **Scope:** SQLite FTS5 全文搜尋取代 Python 端全文掃描；獨立題去重加入 `prompt_hash` 精確比對並縮小 Jaccard 候選範圍；前端長列表改虛擬捲動或分頁器避免累積大量 DOM/KaTeX 節點。
    - **Acceptance:** 搜尋與去重不再全表載入 Python 記憶體；補上對應測試與效能基準驗證（目標 10 萬題維持流暢）。
- [ ] **P2** 已熟練的題目與筆記：「待決定」清單（繼續循環／封存／刪除）
  - **Context:** 作者提出（2026-12-27）。熟練度到 6 之後仍最長每 180 天複習一次，不會畢業；題庫變大後這些複習會一直累積。升到 6 常發生在限時測驗、而且一次好幾題，不能當下跳通知。Noema 的 `TODO.md` 有同一套規則的較小版本。
  - **Decision（2026-12-27）:** 作答途中不打斷；不寄 email；沒處理就照常循環；選過「繼續」就不再問，除非掉下 6 又重新升到 6。
  - **Scope:**
    - 清單由後端從熟練度推導：熟練度 6、複習中、還沒選過「繼續」。只多存「已選繼續」的標記，掉下 6 時清除；不另外存佇列。
    - 測驗結束畫面顯示一行這次新到 6 的數量與入口；選單顯示待決定的數量。功能上線前就在 6 的也列入。
    - 可以逐個或批次處理。封存沿用現有的題目與筆記封存；刪除要另外確認並顯示影響。
  - **Acceptance:** 限時測驗中不出現通知；批次作答後清單與數量正確；不處理時排程與現在相同；後端測試涵蓋推導、「繼續」、掉下 6 後重新列入與批次封存；桌面與手機寬度都看過。
- [ ] **P1** 大篇筆記的回應時間
  - **Context:** 作者提出（2026-12-30）：筆記內容一多，Mentorion 就明顯變慢。原因還沒查。
  - **Scope:** 先量：用最長的幾篇筆記分別記錄 API 時間、傳輸大小與前端渲染時間（Markdown、KaTeX、標記），找到主因再改。
  - **Acceptance:** 寫下修改前後的數字；最長的筆記打開與捲動都順暢；畫面內容不變。
- [ ] **P1** 筆記類型：來源整理（wiki）與 Synthesis
  - **Context:** 作者提出（2026-12-30）。整理單一來源的筆記叫「來源整理」，整合多個來源的叫 Synthesis，資訊應該最完整。Nexus 筆記的 frontmatter 已有 `type: source` / `type: synthesis`，先確認能否直接沿用。
  - **Decision（2026-12-30）:** Synthesis 是**加權優先**，不是只查它：排在前面，來源整理仍找得到。加權多少用實際問題測過再定。
  - **Scope:** 每篇筆記顯示是哪一種；BM25 / TF-IDF 搜尋與推薦加權；`AGENTS.md` 的回答規則改成先看 Synthesis。類型存在 frontmatter 還是資料庫，以及既有筆記怎麼歸類，先提方案給作者確認。
  - **Acceptance:** 同一主題兩種都有時 Synthesis 在前；只有來源整理的主題仍找得到；桌面與手機都看得到類型。
- [ ] **P2** 筆記顯示：縮排、表格公式、標題大小、自動編號
  - **Context:** 作者提出（2026-12-30）。
  - **Acceptance:** 用真實筆記在桌面與手機寬度看過；唯讀的外部筆記檔案沒有被改動。
  - [ ] 縮排（巢狀清單與內文縮排）看得出層次。
  - [ ] 表格裡的 LaTeX 正常顯示，包含公式裡有 `|` 的情況。
  - [ ] H1 到 H6 都比內文大，而且逐級變小。
  - [ ] 顯示時自動替標題編號（1、1.1…），不改原文；原文已有手寫編號的不重複加。確定後另外寫進 Ludwigia 的 Markdown viewer Blueprint。
- [ ] **P2** 直接把筆記文字變粗體
  - **Context:** 作者提出（2026-12-30），做法比照現有的標記顏色：另外存、不改原文，匯入的唯讀筆記也能用。
  - **Acceptance:** 可加上與取消；重新載入後還在；若要改資料庫欄位，先問作者。
- [ ] **P3** 實驗相關的 repo 加上 `artifacts/`
  - **Context:** 作者提出（2026-12-30）。先列出哪些 repo 有實驗，以及哪些產物要 commit、哪些要忽略。
  - **Acceptance:** 作者確認清單後才新增；大檔與私人資料不進公開 repo。
- [ ] **P3** 進階複習統計可視化
  - **Scope:** 遺忘曲線、FSRS 間隔與熟練度分布、弱項分類熱圖。
  - **Acceptance:** 統計資料由後端聚合，前端只負責呈現。
- [ ] **P3** 答錯時跳到筆記的相關段落
  - **Context:** 作者認為不急（2026-12-29）：每題已有詳解與 AI 解釋，提升有限；答案藏得較深或分散時也不一定找得到。不記行號或段落，因為筆記一改連結就失效。
  - **Scope:** 按下時才由後端把筆記依標題分段，用題目、正確答案與解析的文字比對（例如 BM25，不需要 LLM），回傳最相關的段落；沒有夠相關的就只打開筆記。
  - **Acceptance:** 動手前先用現有題目抽樣，人工確認命中率值得做，否則刪除本項；做的話，改過的筆記仍能跳到正確段落，找不到時不亂跳；後端測試涵蓋兩種情況。
- [ ] **P3** 匯出 Anki `.apkg`
  - **Context:** CSV 與 Markdown 考卷已完成（見 `REVIEW.md` 2026-12-14）；`.apkg` 需要新依賴（如 genanki），開工前確認。
  - **Scope:** Anki `.apkg`。
  - **Acceptance:** 題庫可匯出為 `.apkg` 並能被 Anki 讀取。

## Author-driven

- [ ] **P1** Library 外接筆記排程策略微調
  - **Decision needed:** 外接筆記如何（手動或條件式）進入 Pattern A/B/C 排程。
  - **Acceptance:** 策略確定且外部庫保持只讀。
- [ ] **P2** Google Calendar 雙向同步完善
  - **Decision needed:** 目前已有基礎匯出／連接主控台；後續自動 sync 的範圍與衝突處理策略。
  - **Acceptance:** 同步與衝突處理行為符合決定的策略。
- [ ] **P3** 題目策略優化
  - **Decision needed:** 難度分級、依弱項自動補題的規則（題型比例已由 適性配題處理，見 `REVIEW.md` 2026-12-27）。
  - **Acceptance:** 出題結果符合決定的分級與補題規則。
- [ ] **P2** 用一個總做題時間
  - **Decision needed:** 是顯示累計做題時間，還是用整場時間取代各題型的目標時間（整場的時間上限已經有了）。
  - **Acceptance:** 作者選定後補上範圍再實作。
- [ ] **P3** `design-journal.md` 改名為 `journal-design.md`
  - **Decision needed:** 是否所有 repo 一起改；檔名與 `docs/README.md` 的命名規則要一起改。
  - **Acceptance:** 規則與檔名一致，`python3 tools/check_docs.py` 沒有壞連結。
- [ ] **P3** 多使用者模式
  - **Decision needed:** 可選開啟的範圍；單人本地端預設仍維持免登入直入。
  - **Acceptance:** 預設單人免登入行為不退化。

- [ ] **P3** 完成根 `README.md` 與文件搬移
  - **Scope:** 在 `README.md` 補上 Documentation ownership；`docs/api.md` 搬到 `docs/specs/api-spec.md`；刪除 `docs/doc-map.md`；修正所有連結。
  - **Acceptance:** `python3 tools/check_docs.py` 沒有問題，沒有連結指向舊路徑。

## 討論（Discussion）

- 舊的後端待辦（原 `backend/DevNotes.md` TODO，部分可能已被 SM-2、難度分級或 Study Coach 功能取代，需作者確認是否仍有效）：
  - Add revision test using LLM
  - Store the revision record for further spaced repetition revision
  - Add difficulty as the revision level increase
  - Add questions reviewer and answer checker

# Review Mode（Spaced Repetition & Interleaved Recall Spec）

目標：將 Mentorion 的學習複習清晰拆分為 **「任務層排程（Calendar）」** 與 **「單題熟練度／可複習題目池（Question Pool）」** 兩層，做到排程單一真相、題目不重複狂刷、並支援跨筆記與跨任務的綜合強化練習。

---

## 1. 雙層架構總覽（Two-Layer Architecture）

| 層級 | 權責 | 資料來源 | 核心規則 |
| --- | --- | --- | --- |
| **任務層（Task-Level Schedule）** | 決定某篇筆記「何時」該出現在 Calendar 複習 | `notes`、`tasks`、`review_logs`（SQLite） | Pattern A（`2ⁿ`）、Pattern B（`3ⁿ`）、Pattern C（SM-2）；每篇筆記最多一筆未完成 Revision；`≥ 365` 天畢業；`Practice` 為單次 +1 pt 不改排程 |
| **單題層（Question-Level Mastery & Pool）** | 決定進入測驗時「抽哪些題目、怎麼排序」 | `questions` / `note_questions` + `question_mastery` / `question_attempts`（SQLite） | 題目不綁定筆記的 `2ⁿ / 3ⁿ` pattern；純對 `+1` / 錯 `-1`（`0–6`，6 = 已熟練）；逐題寫入；後端依熟練度算出並儲存冷卻到期日 `next_review_date`，前端以它過濾、以熟練度排序當日可複習題目池 |

---

## 2. 任務層排程規則（Task-Level Schedule）

### 2.1 三種複習節奏（Patterns A / B / C）

所有排程計算由後端統一執行（前端不重複排程公式）：

- **Pattern A（`2ⁿ`）／Pattern B（`3ⁿ`）**：依階級 `n = max(0, repetitions)`（首次學習 `interval_days == 0` 固定從 `n = 0` 即 `1` 天開始），依本次評分決定下一階級：
  - `rating == 0`：重設回 `n = 0`（`1` 天）
  - `rating == 1`：降一階 `next_n = max(0, n - 1)`
  - `rating in (2, 3)`：維持同階 `next_n = n`
  - `rating in (4, 5)`：升一階 `next_n = n + 1`
  - 下一間隔為 `base ^ next_n`（Pattern A 序列 `1, 2, 4, 8, 16, 32, 64, 128, 256`；Pattern B 序列 `1, 3, 9, 27, 81, 243`），`>= 365` 天即畢業。前端不顯示「指定（Custom）」覆寫按鈕。
- **Pattern C（SM‑2 Adaptive）**：
  - `grade < 3`：`repetitions = 0`、`interval_days = 1`
  - `grade >= 3`：`repetitions == 0 → 1`、`repetitions == 1 → 6`、其餘 → `round(interval_days * ease_factor)`，`repetitions += 1`
  - `ease_factor = max(1.3, ease_factor + (0.1 - (5 - grade) * (0.08 + (5 - grade) * 0.02)))`
  - **指定間隔（Custom `+Xd`）**：僅 Pattern C 支援由使用者指定任意 `1–365` 天快速排程下一次 Revision。
- **計算基準日（Anchor Option）**：`A` 為實際完成日、`B` 為原訂排程日（預設 `B`）。

### 2.2 365 天畢業／結束規則

- 無論 Pattern A、B 或 C，所有排程間隔嚴格 `< 365` 天。
- 當 `grade >= 3` 且推算出的下一次間隔 `>= 365` 天時，判定為「畢業」：
  - 本次任務標記為已完成（`is_completed = 1`、`is_archived = 0`），保留在 Calendar 作為歷史紀錄。
  - 不再建立下一次 `revision` 任務，並將 `note.next_review_date` 清為 `null`。
  - 若 `grade < 3` 則照常重設回 `+1` 天重新排程。

### 2.3 單一待辦 Revision 與 Note 生命週期不變量

- **單一待辦 Revision**：每篇筆記同時最多僅能有一筆未完成、未封存的非 `practice` 任務（重複透過 `/api/tasks/from-note` 建立將回傳 `409 Conflict`）。
- **獨立 Practice**：同一筆記可擁有多筆 `practice` 任務（單次 `+1 pt`），完成 `practice` 絕不衍生下一筆 `revision`。
- **Note 綁定生命週期與不可變完成帳本（`study_completions`）**：啟用 SQLite `PRAGMA foreign_keys=ON`，刪除筆記（`DELETE /api/notes/{id}` 或 `DELETE /api/library/notes/{note_id}`）或刪除任務（`DELETE /api/tasks/{id}`）會連帶清除待辦與行事曆 `tasks` 列，但已完成紀錄已獨立保存於 `study_completions` 帳本（`task_id`、`note_id` 採 `ondelete="SET NULL"`）；「清除已完成（`POST /api/tasks/clear-completed`）」亦直接硬刪除已完成的 `tasks` 列，**統計數據、熱力圖與每日學習模式欠債一律維持不變**。只有明確執行「取消完成（`POST /api/tasks/{id}/uncomplete`）」才會撤銷對應的 `study_completions` 紀錄並扣回統計。手動執行 `POST /api/schema-sync/import` 同步資料來源時，若偵測到該目錄下先前匯入的外部檔案已被刪除，會同步終止該筆記未完成的 `Revision` 任務並清空 `next_review_date`（保留已完成統計）。
- **畢業後重開新輪次**：已達 `>= 365` 天畢業的筆記可透過 `POST /api/tasks/from-note` 重新建立新一輪排程（自動將 `repetitions / interval_days / ease_factor` 歸零從階段 `0` 開始），同時保留過往 `DBReviewLog` 畢業紀錄使 `completedSeries` 統計不回跌。
- **閱讀頁側欄整合**：閱讀頁側欄區分「優先複習任務（跨筆記所有待辦 Revision）」與「此筆記相關任務與練習（點擊直開 `RevisionCardModal`）」，並於筆記標題列與側欄拉柄標註待辦 Revision。

---

## 3. 單題熟練度與可複習題目池（Question-Level Mastery & Pool）

### 3.1 題型與 1–5★ 難度

- 支援題型：`mcq`、`true_false`、`fill_in_blank`、`short_answer`、`open`、`short_essay`、`essay`。
- 難度支援 `1–5` 顆星整數（`1`–`5`）；向下相容舊字串（`beginner → 2★`、`medium → 3★`、`hard → 4★`），未標記題目保留為 `null`。
- 每次建立測驗時，所有 `mcq` 題目的選項陣列皆透過 Fisher–Yates 洗牌，使正確與干擾選項位置不固定。

### 3.2 單題熟練度啟發式與逐題即時寫入

- 單題熟練度記錄於 SQLite `question_mastery` 與 `question_attempts`（絕不寫入唯讀外部 vault，也不寫進題目本身的 `questions` 資料列）。
- **純對錯啟發式（`0–6`，上限 `MAX_MASTERY_SCORE` 定義在 `backend/app/domain/question_schedule.py`）**：
  - 答對（選擇／是非／填空正確、簡答／開放／申論題 AI 判定 `is_correct == true`，或無 LLM 時／直接查看答案後自評「答對」）：`mastery_score = min(6, mastery_score + 1)`。
  - 答錯（或 AI 判定 `is_correct == false`、自由作答自評「未熟」）：`mastery_score = max(0, mastery_score - 1)`。
  - 題卡標題列以彩色圓點呈現目前熟練度（灰 `未練過`、紅 `不熟 1–2/6`、黃 `模糊 3/6`、綠 `精熟 4–5/6`、深綠 `已熟練`（6））。
- **逐題即時入帳，任務整輪才結算**：每解完一題（鎖定作答結果或自由題自我檢核／AI 批改完成後）前端即立刻呼叫 `POST /api/questions/attempt` 寫入 `question_attempts`、更新 `question_mastery` 與題卡熟練度圓點（若單題儲存失敗，於結束時再透過 `POST /api/questions/attempts/batch` 補送，不重複入帳）；即使中途切回筆記查閱也不會遺失已作答題目的熟練度，而整輪複習任務評價（SM-2）或 `Practice` 任務紀錄仍於按下「完成本次測驗」後才結算。

### 3.3 單題可複習題目池與排序（不綁定任務 Pattern）

- 題目本身不綁定筆記的 `2ⁿ / 3ⁿ` pattern，而是統一以單題的 `mastery_score`、`last_practiced_at` 與後端存的 `next_review_date` 決定：
  - **排序順序（Mastery-First）**：`今日未練優先` → `熟練度由低到高（未練視為 0）` → `越久未練越前` → `同級內 Fisher–Yates 洗牌`。
  - **冷卻排程（後端單一來源）**：每次寫入熟練度（作答、批次補送、填空「算我答對」），後端以 `domain/question_schedule.py` 依分數算出冷卻天數 `0→0d`、`1→1d`、`2→3d`、`3→10d`、`4→30d`、`5→90d`、`6→180d`，把 `last_practiced_at` 當天加上冷卻天數存成 `question_mastery.next_review_date`（`0` 分為 `null`）。冷卻最長 180 天：已熟練（6）的題目每次答對都固定 180 天、仍留在輪替中，不像任務層那樣畢業；任一答錯即降一級、冷卻跟著縮短。啟動時替尚無到期日的既有紀錄回填一次。
  - **可複習題目池過濾（Eligible Cooldown Pool）**：`next_review_date` 晚於今天的題目於組池時自動暫時濾出（前端只比對日期，不重算排程），保留可選開關允許手動強制納入冷卻中題目（若全部題目皆在冷卻中則自動顯示全題庫）。

---

## 4. 統一測驗設定與綜合強化練習

### 4.1 統一設定介面（`QuizSetupPanel`）

筆記獨立測驗（`QuizPanel`）與排程複習（`RevisionCardModal`）共用同一套黑白極簡 `QuizSetupPanel`：
- 依題庫現有題型複選開關。
- 切換「隨機洗牌（Shuffle）」或「熟練度優先（Mastery-First）」。
- 支援「混合抽取」（星數過濾 + `10 / 20 / 30 / 40 / 全部` 快捷題數與滑桿）或「依星數指定題數」（1★–5★ 各自配額）。
- 若筆記當日已有到期／逾期 Revision，於閱讀頁點擊開始測驗會直接開啟該任務的 `RevisionCardModal`；否則以獨立測驗執行，提交結果後可選擇是否記錄一筆今日 `Practice`（+1 pt）。

### 4.2 逐題綜合強化練習（Interleaved Recall）

- **入口與目標**：位於左側主導覽列「綜合強化練習（Interleaved Recall）」獨立分頁，允許使用者一次勾選**多篇筆記／多個待辦任務**、**未連結／獨立題目池**與多種題型，打破單一任務邊界進行跨主題交錯練習。
- **一等公民題目模型（`note_ids: int[]` + `category` 兜底）**：每道題目都是 SQLite `questions` 資料表中的獨立實體，可連結 `0..N` 篇筆記；連結只存在 `note_questions`（`position` 最小者為 owner），`note_ids`、`owner_note_id` 與 `Note.question_ids` 都從它推導，不再有需要雙向同步的副本；跨多篇筆記的題目在綜合練習會自動依題目 ID 去重且只保留單一份 `question_mastery`；`note_ids` 為空時以題目自身的 `category`（解除連結時自動繼承原筆記分類）作為歸類依據，可透過綜合練習的「未連結／獨立題目」來源卡直接納入練習與更新熟練度。新增獨立題目統一在題庫頁（§4.3）。
- **題目池組合**：
  - 呼叫 `POST /api/quiz/pool` 彙整選定筆記的題目與單題熟練度，依 `last_practiced_at` + `mastery_score` 過濾出當日可複習的題目池，合併後洗牌或依熟練度優先排序。
  - 若該筆記目前綁定有 Revision 任務，題卡顯示其對應排程 Pattern（Pattern A `2ⁿ` / Pattern B `3ⁿ` / Pattern C `SM-2`）；若無 Revision 任務，則顯示 `SM-2`，題卡同時標註來源筆記名稱。
- **結算與紀錄**：
  - 作答期間每題已透過 `POST /api/questions/attempt` 即時更新各題真正所屬筆記的 `question_attempts` 與 `question_mastery`；按「完成本次測驗」後彙整本輪準確率與 Stats 分佈（僅對尚未入帳的題目以 `attempts/batch` 補送），整輪結束後才將任務計為完成。
  - 提交後一鍵於 Calendar 寫入一筆今日已完成的 `Practice` 任務（`note_id: null`，標示為「綜合強化練習 · Interleaved Recall」，計入 `+1 pt`，且不污染筆記庫目錄或 `totalNotes`），不改動各筆記既有的 Revision 排程日期。

### 4.3 集中題庫管理模式（Question Bank）

- **題庫頁（主導覽「題庫」，`QuestionBankView`）**：和筆記庫同級的一等入口，以題目而非筆記為單位管理整個題庫（`GET /api/questions`）。可依分類、筆記、連結狀態、題型、熟練度與關鍵字篩選並排序；逐題編輯內容（已連結或未連結皆可，`PUT /api/questions/{id}`）、改筆記連結、刪除；多選後批次改分類、設定／加入／移除筆記連結、刪除，或直接「練習所選」（`POST /api/quiz/pool` 帶 `question_ids`，沿用 `QuizSetupPanel` + `QuizPanel`）。新增題目（含不連結任何筆記的獨立題目）與匯出整個題庫（JSON／CSV／Markdown）也在這裡。
- **單篇筆記的題目管理（捷徑）**：閱讀頁側欄「題庫管理」與 `RevisionCardModal` 工具列「題庫」開啟 `QuestionBankManagerModal`，只列出這篇筆記的題目；編輯同樣走 `PUT /api/questions/{id}`。
- **完整 CRUD 與 AI 擴充**：支援依關鍵字與題型篩選現有題目、編輯既有題目（題目敘述、選項、正解、填空挖空、參考要點、補充解析、1–5★ 難度）、刪除題目（同步清理該題 `question_mastery`，保留歷史統計），以及手動新增或依題型 AI 生成題目。
- **唯讀外部 Vault 保護**：所有題目查詢、修改與刪除只讀寫 Mentorion SQLite 的 `questions` / `note_questions`，絕不寫入外部 Markdown Vault。舊版 `questions.json` 在 `questions` 表為空時於啟動時匯入一次（連結取 `note_ids`、舊 `notes.question_ids` 與 `source_doc_id` 的聯集，只留存在的筆記），成功後改名為 `questions.json.migrated` 備份。
- **未連結題目隔離區（Unlinked Questions）**：當筆記被刪除（`DELETE /api/notes/{id}` 或 `DELETE /api/library/notes/{note_id}`）或單題執行解除連結（`POST /api/notes/{note_id}/questions/{question_id}/unlink`）時，題目不會靜默變成死指標或遺失熟練度，而是主動轉為 `owner_note_id: null`、保留 `former_note_title` / `former_source_doc_id` 並隔離於未連結區（不混入筆記複習測驗）。使用者可從閱讀頁「未連結題目」按鈕直接進入題庫頁並預先篩選「未連結」，在那裡編輯、批次連結到其他筆記（同步遷移 `question_mastery` 與 `question_attempts` 的 `note_id`），或確認過時後永久刪除。

### 4.4 雙軌目標、完成系列統計與多領域（Genre）篩選

- **今日學習量（Study Load）＋ 雙軌紀律**：左側卡片分為三個明確無衝突的欄位——「今日學習量（Study Load）」（由後端 `study_completions` 依**實際完成日 `completed_at`** 計算：`New +2 pt`、`Revision +1 pt`、`Practice +1 pt`，無寫死上限與假進度條，僅顯示總 `pt` 與 `X New · Y Rev · Z Prac` 構成）、「今日到期複習」（`todayDueRevisionsCompleted / todayDueRevisionsTotal`）與「累積欠債（Daily Study Mode 跨日 `new` 缺額）」；`/api/stats` 的 `deficitPoints` 仍保留在 API，但 UI 不再顯示。
- **已完成系列（`completedSeries`）**：結合 `DBReviewLog` 的畢業紀錄與目前 `interval_days >= 365` 狀態累計，即使後續重開新一輪排程亦保留過往完成系列數。
- **領域後綴（Genre Suffix）多選篩選**：從 `note.category` 路徑最後一段抽取領域名稱（例如 `Artificial Intelligence / Computer Vision` → `Computer Vision`），透過 `GET /api/stats?genres=...` 支援在統計頁多選切換單一或多個領域，並可於統計頁按「領域分佈」展開完整各領域對照表。

### 4.5 每日學習模式（Daily Study Mode）

提醒用的模式（可開關），不改任何排程，也不改 task 或筆記的欄位。設定存在 SQLite `daily_study_settings`；API 見 [../api.md](../api.md)。

- **算什麼**：從不可變完成帳本 `study_completions` 計算，只算 `task_type == "new"` 的紀錄，歸到它的 `scheduled_date` 那天。`revision`、`practice` 一律不算。清除已完成、刪除已完成任務或刪除筆記都不會扣除歷史完成數；僅明確執行「取消完成（`uncomplete`）」才會撤銷對應完成紀錄。
- **日期範圍**：`start_date` 到 `end_date`（`null` 表示沒有結束日）。開啟前就完成的 task 照樣算：計算永遠從 task 資料重算，與何時開啟無關。
- **一天的界線**：後端本機時區，午夜切（與 `/api/stats` 相同）。
- **欠債**：每天各算各的。從 `start_date` 到昨天（模式已結束則到 `end_date`），每天缺額 `max(0, daily_target − 當天完成數)` 加總就是欠債；某天多做不抵其他天，今天多做也不抵過去。要補某一天，就在「新增任務」把 new task 排到那一天（開始日期可選過去），或在任務卡片把未完成 task 的「本次排程」改到那一天，再完成它。今天還在進行，不算欠債。
- **階段**：`off`（關閉，不計算）、`upcoming`（今天早於 `start_date`）、`active`、`ended`（今天晚於 `end_date`，只顯示剩下的欠債）。
- **UI**：側欄每日目標卡片的「累積欠債」與總覽的「累積欠債」指標卡都顯示本模式的欠債（模式關閉時改成「開啟每日學習模式 →」提示）；側欄「每日學習模式」卡片（今日進度、設定按鈕）；主畫面頂端提醒（今天還差幾個、欠債日期，點日期會帶著該日期開啟「新增任務」）；設定視窗（開關、開始／結束日期、每日數量）。舊的 `deficitPoints`（新學 1.0 + 練習 0.5 點數）不再顯示，API 欄位保留。

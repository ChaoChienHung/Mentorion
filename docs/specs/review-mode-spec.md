# Review Mode（Spaced Repetition & Interleaved Recall Spec）

目標：將 Mentorion 的學習複習清晰拆分為 **「任務層排程（Calendar）」** 與 **「單題熟練度／可複習題目池（Question Pool）」** 兩層，做到排程單一真相、題目不重複狂刷、並支援跨筆記與跨任務的綜合強化練習。

---

## 1. 雙層架構總覽（Two-Layer Architecture）

| 層級 | 權責 | 資料來源 | 核心規則 |
| --- | --- | --- | --- |
| **任務層（Task-Level Schedule）** | 決定某篇筆記「何時」該出現在 Calendar 複習 | `notes`、`tasks`、`review_logs`（SQLite） | Pattern A（`2ⁿ`）、Pattern B（`3ⁿ`）、Pattern C（FSRS-5）；四級評分；每篇筆記最多一筆未完成 Revision；間隔最長 180 天、不畢業；`Practice` 為單次 +1 pt 不改排程 |
| **單題層（Question-Level Mastery & Pool）** | 決定進入測驗時「抽哪些題目、怎麼排序」 | `questions` / `note_questions` + `question_mastery` / `question_attempts`（SQLite） | 題目不綁定筆記的 pattern；每題各自跑 FSRS-5（答錯 = 1、答對 = 3，或明確的四級評分），逐題寫入；後端存穩定度、難度、熟練度 `0–6` 與到期日 `next_review_date`，前端只以它過濾、以熟練度排序當日可複習題目池 |

兩層共用同一份 FSRS-5 實作 `backend/app/domain/fsrs.py`。公式、預設權重、四捨五入與熟練度門檻以 Noema 的 `docs/specs/fsrs-spec.md` 為準（Noema `shared/fsrs.ts` 是 TypeScript 版）；兩邊用同一份測試資料核對，Mentorion 的副本在 `backend/app/tests/fixtures/fsrs-vectors.json`（`test_fsrs.py`：S、D 誤差 `1e-4`，間隔與熟練度完全相同）。改公式、參數或四捨五入時，規格、兩份實作與測試資料一起改。

### 1.1 共用名詞

- **四級評分（Grade）**：`1` 忘了（Again）、`2` 困難（Hard）、`3` 記得（Good）、`4` 簡單（Easy）。只有對錯的題目：答錯 `1`、答對 `3`。
- **穩定度 S／難度 D**：FSRS 記憶狀態；S 是天數（經過 S 天記得的機率剛好 90%），D 在 `1–10`。存檔前四捨五入到小數 4 位。
- **保留率與間隔**：保留率 `0.9`，間隔 `floor(S + 0.5)` 夾在 `1–180` 天（保留率 90% 時間隔就是 S 四捨五入）。
- **熟練度（0–6）**：由穩定度換算，只是標籤：`0` 未評分；S 達到 `0 / 3 / 10 / 30 / 90 / 180` 天分別是 `1`–`6` 階；`6` = **已熟練**。到了 180 天上限仍每 180 天複習一次，繼續輪替，**沒有畢業**。

---

## 2. 任務層排程規則（Task-Level Schedule）

### 2.1 三種複習節奏（Patterns A / B / C）

所有排程計算由後端統一執行（`backend/app/domain/note_schedule.py`，前端不重複排程公式）。完成任務時送四級評分 `rating`（`1–4`，沒送時當 `3`）：

- **Pattern A（`2ⁿ`）／Pattern B（`3ⁿ`）**：保留固定節奏。階級 `n = repetitions`；首次學習（`interval_days == 0`）固定 `n = 0`（`1` 天）。之後依評分：
  - `1` 忘了：降一階 `next_n = max(0, n - 1)`
  - `2` 困難：維持同階
  - `3` 記得、`4` 簡單：升一階
  - 下一間隔 `min(base ^ next_n, 180)`：Pattern A `1, 2, 4, 8, 16, 32, 64, 128, 180`；Pattern B `1, 3, 9, 27, 81, 180`。階級不會超過第一個到達 180 天的那一階（A 為 `8`、B 為 `5`），所以在上限「忘了」會回到 `128` 或 `81` 天。前端不顯示「指定（Custom）」覆寫按鈕。熟練度以目前間隔當穩定度換算。
- **Pattern C（FSRS-5）**：以筆記的 `stability` / `difficulty` 跑 FSRS；第一次評分初始化，之後以「距上次複習的日曆天數」（`last_reviewed_at` 到實際完成日；同一天用短期公式）更新。下一間隔 = FSRS 間隔（`1–180` 天）。
  - **指定間隔（Custom `+Xd`）**：僅 Pattern C 支援由使用者指定 `1–180` 天排下一次 Revision；有送評分時仍更新 FSRS 記憶狀態，日期以指定天數為準。
- **計算基準日（Anchor Option）**：`A` 為實際完成日、`B` 為原訂排程日（預設 `B`）。下次日期 = 基準日 + 間隔。
- **撤銷完成（`uncomplete`）**：從空白狀態依序重播本輪之前各次完成的評分（A/B 的階級或 FSRS 記憶狀態），還原到這次完成前。

### 2.2 180 天上限，不畢業

- 所有 Pattern 的間隔最長 `180` 天（`MAX_INTERVAL_DAYS`）。到上限後每 180 天排一次 Revision，繼續輪替；舊版的「`>= 365` 天畢業、不再排程」已移除。
- **已熟練**只是熟練度 `6` 的標籤（`GET /api/notes`、`GET /api/tasks` 回傳 `mastery_level`），不影響排程。
- `completedSeries`（統計頁「已熟練筆記」）＝目前熟練度 `6` 的筆記，加上舊版畢業紀錄（`review_logs` 的畢業回饋）保留的歷史數。

### 2.3 單一待辦 Revision 與 Note 生命週期不變量

- **單一待辦 Revision**：每篇筆記同時最多僅能有一筆未完成、未封存的非 `practice` 任務（重複透過 `/api/tasks/from-note` 建立將回傳 `409 Conflict`）。
- **獨立 Practice**：同一筆記可擁有多筆 `practice` 任務（單次 `+1 pt`），完成 `practice` 絕不衍生下一筆 `revision`。
- **Note 綁定生命週期與不可變完成帳本（`study_completions`）**：啟用 SQLite `PRAGMA foreign_keys=ON`，刪除筆記（`DELETE /api/notes/{id}` 或 `DELETE /api/library/notes/{note_id}`）或刪除任務（`DELETE /api/tasks/{id}`）會連帶清除待辦與行事曆 `tasks` 列，但已完成紀錄已獨立保存於 `study_completions` 帳本（`task_id`、`note_id` 採 `ondelete="SET NULL"`）；「清除已完成（`POST /api/tasks/clear-completed`）」亦直接硬刪除已完成的 `tasks` 列，**統計數據、熱力圖與每日學習模式欠債一律維持不變**。只有明確執行「取消完成（`POST /api/tasks/{id}/uncomplete`）」才會撤銷對應的 `study_completions` 紀錄並扣回統計。手動執行 `POST /api/schema-sync/import` 同步資料來源時，若偵測到該目錄下先前匯入的外部檔案已被刪除，會同步終止該筆記未完成的 `Revision` 任務並清空 `next_review_date`（保留已完成統計）。
- **加入任務的兩個入口**：「新增任務」頁（輸入標題或標籤、依標籤篩選來選筆記）與閱讀頁的「加入任務」視窗（加完留在原筆記）。兩者共用欄位與 `POST /api/tasks/from-note`；已有待辦 Revision 或封存中的筆記，視窗預設改為 `practice`。
- **測驗計時**：所有題目都有作答結果時停止計時，不必等按下「完成本次測驗」；這個時間用來算作答節奏與建議評分。
- **重新排程**：沒有待辦 Revision 的筆記可透過 `POST /api/tasks/from-note` 再排一筆；既有的 A/B 階級或 FSRS 記憶狀態沿用，不歸零。封存中的筆記回 `409`（先取消封存）。
- **閱讀頁側欄整合**：閱讀頁側欄區分「優先複習任務（跨筆記所有待辦 Revision）」與「此筆記相關任務與練習（點擊直開 `RevisionCardModal`）」，並於筆記標題列與側欄拉柄標註待辦 Revision。

---

## 3. 單題熟練度與可複習題目池（Question-Level Mastery & Pool）

### 3.1 題型與 1–5★ 難度

- 支援題型：`mcq`、`true_false`、`fill_in_blank`、`short_answer`、`open`、`short_essay`、`essay`。
- 難度支援 `1–5` 顆星整數（`1`–`5`）；向下相容舊字串（`beginner → 2★`、`medium → 3★`、`hard → 4★`），未標記題目保留為 `null`。
- 每次建立測驗時，所有 `mcq` 題目的選項陣列皆透過 Fisher–Yates 洗牌，使正確與干擾選項位置不固定。

### 3.2 單題熟練度啟發式與逐題即時寫入

- 單題熟練度記錄於 SQLite `question_mastery` 與 `question_attempts`（絕不寫入唯讀外部 vault，也不寫進題目本身的 `questions` 資料列）。
- **FSRS 單題排程（`backend/app/domain/question_schedule.py`）**：每次作答以題目存的 `stability` / `difficulty` 跑 FSRS-5：
  - 評分：送了四級評分 `mastery_rating`（`1–4`）就用它；否則答對（選擇／是非／填空正確、AI 判定 `is_correct == true`、自評「答對」）= `3`，答錯 = `1`。
  - 申論題 AI 批改的 `score`（`0–5`）是答題品質，保留；後端另回 `review_grade`（`0–1 → 1`、`2–3 → 2`、`4 → 3`、`5 → 4`），前端把它當 `mastery_rating` 送進排程。蘇格拉底口試結算直接給四級 `rating`。
  - 經過天數 = 上次練習日到這次的日曆天數；`next_review_date` = 這次練習日 + FSRS 間隔（`1–180` 天）。
  - `mastery_score` 改存由穩定度換算的熟練度 `0–6`（`6` = 已熟練），繼續給題庫篩選（`learned` 等）與排序使用。答對次數 `correct_count` 以評分 `>= 3` 計。
  - 每筆 `question_attempts` 記下作答前的 `prev_stability` / `prev_difficulty` / `prev_practiced_at`；填空題「算我答對」把最後一筆答錯改成答對，並從那個狀態重算成評分 `3`（最後一筆已是答對時不重算）。
  - 題卡標題列以彩色圓點呈現熟練度（灰 `未練過`、紅 `不熟 1–2/6`、黃 `模糊 3/6`、綠 `精熟 4–5/6`、深綠 `已熟練`（6））。
- **逐題即時入帳，任務整輪才結算**：每解完一題（鎖定作答結果或自由題自我檢核／AI 批改完成後）前端即立刻呼叫 `POST /api/questions/attempt` 寫入 `question_attempts`、更新 `question_mastery` 與題卡熟練度圓點（若單題儲存失敗，於結束時再透過 `POST /api/questions/attempts/batch` 補送，不重複入帳）；即使中途切回筆記查閱也不會遺失已作答題目的熟練度，而整輪複習任務的四級評分或 `Practice` 任務紀錄仍於按下「完成本次測驗」後才結算。交卷時前端依正確率與作答節奏帶入建議評分（`computeSuggestedRating`：正確率 `>= 90%` → 4、`>= 70%` → 3、`>= 40%` → 2，其餘 1；明顯偏慢或超時最多降一級，及格的場次不會降到 1），使用者可改選後完成。

### 3.3 單題可複習題目池與排序（不綁定任務 Pattern）

- 題目本身不綁定筆記的 `2ⁿ / 3ⁿ` pattern，而是統一以單題的 `mastery_score`、`last_practiced_at` 與後端存的 `next_review_date` 決定：
  - **排序順序（Mastery-First）**：`今日未練優先` → `熟練度由低到高（未練視為 0）` → `越久未練越前` → `同級內 Fisher–Yates 洗牌`。
  - **到期日（後端單一來源）**：每次寫入作答（單題、批次補送、填空「算我答對」）後端都依 §3.2 重算並存 `question_mastery.next_review_date`；只答錯過、還沒有記憶狀態的舊列沒有到期日。
  - **可複習題目池過濾（Eligible Pool）**：`next_review_date` 晚於今天的題目於組池時自動暫時濾出（前端只比對日期，不重算排程），保留可選開關允許手動強制納入未到期題目（若全部題目皆未到期則自動顯示全題庫）。封存的題目一律不進題目池（§5）。

---

## 4. 統一測驗設定與綜合強化練習

### 4.1 統一設定介面（`QuizSetupPanel`）

筆記獨立測驗（`QuizPanel`）與排程複習（`RevisionCardModal`）共用同一套黑白極簡 `QuizSetupPanel`：
- 依題庫現有題型複選開關。
- 切換「隨機洗牌（Shuffle）」或「熟練度優先（Mastery-First）」。
- 支援「混合抽取」（星數過濾 + `10 / 20 / 30 / 40 / 全部` 快捷題數與滑桿）或「依星數指定題數」（1★–5★ 各自配額）。
- 若筆記當日已有到期／逾期 Revision，於閱讀頁點擊開始測驗會直接開啟該任務的 `RevisionCardModal`；否則以獨立測驗執行（`NoteQuizModal`，可切換測驗、筆記或並排），提交結果後可選擇是否記錄一筆今日 `Practice`（+1 pt）。

### 4.2 逐題綜合強化練習（Interleaved Recall）

- **入口與目標**：位於左側主導覽列「綜合強化練習（Interleaved Recall）」獨立分頁，允許使用者一次勾選**多篇筆記／多個待辦任務**、**未連結／獨立題目池**與多種題型，打破單一任務邊界進行跨主題交錯練習。
- **一等公民題目模型（`note_ids: int[]` + `tags`）**：每道題目都是 SQLite `questions` 資料表中的獨立實體，可連結 `0..N` 篇筆記；連結只存在 `note_questions`（`position` 最小者為 owner），`note_ids`、`owner_note_id` 與 `Note.question_ids` 都從它推導，不再有需要雙向同步的副本；跨多篇筆記的題目在綜合練習會自動依題目 ID 去重且只保留單一份 `question_mastery`；`note_ids` 為空時用題目自己的 `tags`（解除連結時繼承原筆記的標籤），可透過綜合練習的「未連結／獨立題目」來源卡直接納入練習與更新熟練度。新增獨立題目統一在題庫頁（§4.3）。
- **題目池組合**：
  - 呼叫 `POST /api/quiz/pool` 彙整選定筆記的題目與單題熟練度，依 `last_practiced_at` + `mastery_score` 過濾出當日可複習的題目池，合併後洗牌或依熟練度優先排序。
  - 若該筆記目前綁定有 Revision 任務，題卡顯示其對應排程 Pattern（Pattern A `2ⁿ` / Pattern B `3ⁿ` / Pattern C `FSRS`）；若無 Revision 任務，則顯示 `FSRS`，題卡同時標註來源筆記名稱。封存的筆記不出現在來源清單，也不貢獻題目。
- **結算與紀錄**：
  - 作答期間每題已透過 `POST /api/questions/attempt` 即時更新各題真正所屬筆記的 `question_attempts` 與 `question_mastery`；按「完成本次測驗」後彙整本輪準確率與 Stats 分佈（僅對尚未入帳的題目以 `attempts/batch` 補送），整輪結束後才將任務計為完成。
  - 提交後一鍵於 Calendar 寫入一筆今日已完成的 `Practice` 任務（`note_id: null`，標示為「綜合強化練習 · Interleaved Recall」，計入 `+1 pt`，且不污染筆記庫目錄或 `totalNotes`），不改動各筆記既有的 Revision 排程日期。

### 4.3 集中題庫管理模式（Question Bank）

- **題庫頁（主導覽「題庫」，`QuestionBankView`）**：和筆記庫同級的一等入口，以題目而非筆記為單位管理整個題庫（`GET /api/questions`）。可依標籤、筆記、連結狀態、題型、熟練度、複習狀態（預設「複習中」，可切到「封存」或全部）與關鍵字篩選並排序；逐題編輯內容（已連結或未連結皆可，`PUT /api/questions/{id}`）、改筆記連結、刪除；逐題或多選後封存／取消封存（`POST /api/questions/batch/status`）；多選後批次改標籤、設定／加入／移除筆記連結、刪除，或直接「練習所選」（`POST /api/quiz/pool` 帶 `question_ids`，沿用 `QuizSetupPanel` + `QuizPanel`）。新增題目（含不連結任何筆記的獨立題目）與匯出整個題庫（JSON／CSV／Markdown）也在這裡。
- **單篇筆記的題目管理（捷徑）**：閱讀頁側欄「題庫管理」與 `RevisionCardModal` 工具列「題庫」開啟 `QuestionBankManagerModal`，只列出這篇筆記的題目；編輯同樣走 `PUT /api/questions/{id}`。
- **完整 CRUD 與 AI 擴充**：支援依關鍵字與題型篩選現有題目、編輯既有題目（題目敘述、選項、正解、填空挖空、參考要點、補充解析、1–5★ 難度）、刪除題目（同步清理該題 `question_mastery`，保留歷史統計），以及手動新增或依題型 AI 生成題目。
- **唯讀外部 Vault 保護**：所有題目查詢、修改與刪除只讀寫 Mentorion SQLite 的 `questions` / `note_questions`，絕不寫入外部 Markdown Vault。
- **未連結題目隔離區（Unlinked Questions）**：當筆記被刪除（`DELETE /api/notes/{id}` 或 `DELETE /api/library/notes/{note_id}`）或單題執行解除連結（`POST /api/notes/{note_id}/questions/{question_id}/unlink`）時，題目不會靜默變成死指標或遺失熟練度，而是主動轉為 `owner_note_id: null`、保留 `former_note_title` / `former_source_doc_id` 並隔離於未連結區（不混入筆記複習測驗）。使用者可從閱讀頁「未連結題目」按鈕直接進入題庫頁並預先篩選「未連結」，在那裡編輯、批次連結到其他筆記（同步遷移 `question_mastery` 與 `question_attempts` 的 `note_id`），或確認過時後永久刪除。

### 4.4 雙軌目標、完成系列統計與標籤篩選

- **今日學習量（Study Load）＋ 雙軌紀律**：側欄底部固定顯示的卡片分為三個明確無衝突的欄位——「今日學習量（Study Load）」（由後端 `study_completions` 依**實際完成日 `completed_at`** 計算：`New +2 pt`、`Revision +1 pt`、`Practice +1 pt`，無寫死上限與假進度條，僅顯示總 `pt` 與 `X New · Y Rev · Z Prac` 構成）、「今日到期複習」（`todayDueRevisionsCompleted / todayDueRevisionsTotal`）與「累積欠債（Daily Study Mode 跨日 `new` 缺額）」；`/api/stats` 的 `deficitPoints` 仍保留在 API，但 UI 不再顯示。
- **必修與選修學分**：`corePoints`（必修／推進）＝ `New` 加上單次 `>= 25` 題的 `Practice`，就是每日學習模式要求達標的分數；`electivePoints`（選修／鞏固）＝ `Revision` 加上 `< 25` 題的 `Practice`。兩者相加等於 `points`。規則說明見 [../guide/user-guide.md](../guide/user-guide.md) §2。
- **已熟練筆記（`completedSeries`）**：目前熟練度 `6` 的筆記數，加上舊版 `DBReviewLog` 畢業紀錄保留的歷史數（見 §2.2）。
- **標籤多選篩選**：`GET /api/stats?tags=...` 只看符合任一所選標籤的筆記；「標籤分佈」展開各標籤對照表。每篇（及其任務、時間、答題）計入它的每個標籤，所以標籤數字和標籤篩選一致，各列加總可能大於總數；上方總數仍不重複計算。篩選時只列出所選標籤。統計頁用長條圖顯示數量，不顯示占比。完成紀錄用筆記目前的標籤，筆記已刪除時才用當時存的。

### 4.5 每日學習模式（Daily Study Mode）

提醒用的模式（可開關），不改任何排程，也不改 task 或筆記的欄位。設定存在 SQLite `daily_study_settings`；API 見 [../api.md](../api.md)。

- **算什麼**：從不可變完成帳本 `study_completions` 計算，只算 `task_type == "new"` 的紀錄，歸到它的 `scheduled_date` 那天。`revision`、`practice` 一律不算。清除已完成、刪除已完成任務或刪除筆記都不會扣除歷史完成數；僅明確執行「取消完成（`uncomplete`）」才會撤銷對應完成紀錄。
- **日期範圍**：`start_date` 到 `end_date`（`null` 表示沒有結束日）。開啟前就完成的 task 照樣算：計算永遠從 task 資料重算，與何時開啟無關。
- **一天的界線**：後端本機時區，午夜切（與 `/api/stats` 相同）。
- **欠債**：每天各算各的。從 `start_date` 到昨天（模式已結束則到 `end_date`），每天缺額 `max(0, daily_target − 當天完成數)` 加總就是欠債；某天多做不抵其他天，今天多做也不抵過去。要補某一天，就在「新增任務」把 new task 排到那一天（開始日期可選過去），或在任務卡片把未完成 task 的「本次排程」改到那一天，再完成它。今天還在進行，不算欠債。
- **階段**：`off`（關閉，不計算）、`upcoming`（今天早於 `start_date`）、`active`、`ended`（今天晚於 `end_date`，只顯示剩下的欠債）。
- **UI**：側欄每日目標卡片的「累積欠債」與總覽的「累積欠債」指標卡都顯示本模式的欠債（模式關閉時改成「開啟每日學習模式 →」提示）；側欄「每日學習模式」卡片（今日進度、設定按鈕）；主畫面頂端提醒（今天還差幾個、欠債日期，點日期會帶著該日期開啟「新增任務」）；設定視窗（開關、開始／結束日期、每日數量）。舊的 `deficitPoints`（新學 1.0 + 練習 0.5 點數）不再顯示，API 欄位保留。


---

### 4.6 標籤（Tags）

- 筆記與題目只用標籤分類，取代原本的階層式分類與領域後綴。每筆最多 3 個，第一個是主要標籤。
- 標籤清單由同步來源擁有（Nexus：`data/ontology/tags.json`），每次同步複製到 `tag_definitions`，Mentorion 不修改它。沒有清單時任何標籤都可用。
- 有連結筆記的題目不存自己的標籤，直接用 owner 筆記的；改筆記的標籤，題目跟著變。沒有連結的題目才存 `questions.tags`。
- 既有資料在啟動時轉換一次（`domain/tag_migration.py`，記在 `app_migrations`），舊的 `category` 欄位保留不再讀取。

### 4.7 適性配題（Adaptive Mix）

選擇題可能猜對或靠刪去法答對，所以熟練度低時多出辨認題，熟練度越高越多要自己寫出答案的題目。是否套用由出題與練習介面的「適性配題」勾選框決定，一開始不勾，之後記住上次的選擇（所有入口共用同一個狀態）；不勾時出題與抽題照自己選的題型。API 見 [../api.md](../api.md)。

- **熟練度來源**：task 所屬筆記的熟練度 `0–6`（`mastery_level`，§1.1），在出題當下讀取。不看單題熟練度。
- **預設比例（%）**，每一階合計 100，設定頁可逐階調整並還原：

| 熟練度 | 選擇 `mcq` | 多選 `multi_select` | 是非 `true_false` | 填空 `fill_in_blank` | 簡答 `short_answer` | 開放 `open` | 短申論 `short_essay` | 申論 `essay` |
| :---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 0 | 50 | 10 | 20 | 20 | 0 | 0 | 0 | 0 |
| 1 | 40 | 15 | 15 | 20 | 10 | 0 | 0 | 0 |
| 2 | 30 | 15 | 10 | 25 | 20 | 0 | 0 | 0 |
| 3 | 20 | 10 | 5 | 30 | 25 | 5 | 5 | 0 |
| 4 | 15 | 5 | 0 | 30 | 30 | 10 | 10 | 0 |
| 5 | 10 | 0 | 0 | 25 | 35 | 15 | 15 | 0 |
| 6 | 5 | 0 | 0 | 20 | 35 | 20 | 15 | 5 |

- **換算成題數**（`domain/quiz_mix.py` 的純函式，最大餘數法）：各題型先取「題數 × 比例」的整數部分，剩下的題數依小數部分由大到小各補一題；小數相同時比例高的優先，再相同時依 schema 的題型順序。總題數不變；題數很少時，比例低的題型會是 0 題。
- **套用範圍**：為既有筆記出題的三個入口（題庫的「AI 出題」、「新增任務」的產生題目、測驗面板自動出題），LLM API、Local LLM 與 Prompt Bridge 共用同一份題數，寫進共用的出題規則。「新增任務」與自動出題沒有勾選框，沿用上次的選擇。
- **從題庫抽題**：單篇筆記的練習（閱讀頁測驗、任務複習）勾選時，從可抽的題目（到期與星數篩選後）依比例抽。某題型不夠時，缺的題數依比例分給其他有設定比例的題型，再不夠才用比例為 0 的題型，總題數不變。只在「混合」模式套用；「依難度」自己指定題數時不套用。題數由後端算（`draw_counts`），前端照題數抽題。
- **不套用**：綜合練習（§4.2）、題庫頁的「練習所選」、沒有連結筆記的獨立題目、AI 整理筆記時附帶的題目、弱點補強與跨來源出題。
- 題數是對模型的要求；回傳結果不會再依題型刪減或補題，去重後也可能變少。

## 5. 複習中／封存（Review Status）

題目與筆記都有兩種狀態：`active`（複習中，預設）與 `archived`（封存）。

- **封存不刪資料**：排程保留（筆記的 A/B 階級或 FSRS 記憶狀態、題目的 `question_mastery`）；取消封存後接著原本的進度，不重設。
- **題目**（`questions.status`）：封存的題目不進任何題目池（`POST /api/quiz/pool`、筆記測驗 `POST /api/quiz/load`），題庫頁仍可查看、編輯、篩選。`POST /api/questions/batch/status`（`question_ids`、`status`）單筆或批次切換；`GET /api/questions?status=active|archived|all` 篩選（預設 `all`，題庫頁預設帶 `active`），`facets.archived_count` 為封存數。之後「AI 出新題取代舊題」會把舊題封存（出題流程尚未實作，只有狀態與 API）。
- **筆記**（`notes.status`）：`PATCH /api/notes/{note_id}/status` 切換。封存時把該筆記未完成的任務標成 `is_archived = 1`（行事曆與統計的待辦預設不顯示）；取消封存時改回 `0`，原本的日期不變（可能已逾期）。封存中的筆記不能用 `POST /api/tasks/from-note` 排新任務（`409`），也不出現在綜合練習的來源清單、不貢獻題目池。閱讀頁側欄有「封存筆記／取消封存」按鈕。

## 6. SM-2 舊資料換算（啟動時，非破壞、可重入）

`backend/app/domain/fsrs_migration.py`，在 `main.py` 啟動時於 `_ensure_sqlite_columns()` 補欄位後執行：

- **評分換成四級（只做一次，記在 `app_migrations`）**：`tasks.user_rating`、`study_completions.user_rating`、`review_logs.grade`、`question_attempts.mastery_rating` 的 SM-2 `0–5` 分改為 `0–1 → 1`、`2–3 → 2`、`4 → 3`、`5 → 4`。
- **題目**：有分數但還沒有穩定度的 `question_mastery` 列，`S` = 舊冷卻表天數（分數 `1–6` → `1 / 3 / 10 / 30 / 90 / 180`）、`D = 5`；熟練度因此不變；沒有到期日的補上「上次練習日 + 間隔」。只補還沒有 `S` 的列。
- **筆記（Pattern C）**：有 SM-2 進度（`interval_days > 0`）但沒有穩定度的，`S` = 目前間隔、`D = clamp(5 + (2.5 − ease_factor)·5/1.2, 1, 10)`。沒有進度的等第一次評分初始化。A/B 不換算；之後改成 Pattern C、還沒有 `S` 的筆記，第一次評分時用同一規則就地換算（`note_schedule.note_memory`）。
- **已畢業的舊筆記重新輪替（只做一次）**：`interval_days >= 365`、沒有 `next_review_date`、沒有未完成的非 `practice` 任務的筆記，各新增一筆 Revision，日期 = 上次複習日 + 180 天（不早於今天），並把 `interval_days` 設為 180。
- 外部呼叫（Nexus `POST /api/review/record-by-source` 的 `mode: "sm2"`、`POST /api/schema-sync/mark-reviewed` 的 `grade`）仍可送舊的 `0–5` 分，後端以同一規則換成四級；新呼叫請送四級 `grade` / `rating`（見 [../api.md](../api.md)）。

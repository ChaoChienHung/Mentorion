# Review Mode（Spaced Repetition）

目標：基於已保存的筆記（Note）自動生成題目，並用 spaced repetition 排程記錄複習節奏（repeat time / next due）。

## 題型

### Short Answer

- `question`：問題
- `answer`：標準答案

### MCQ

- `question`：問題
- `choices[]`：選項
- `correct_index`：正解索引
- `explanation`（optional）：解釋

## 資料模型（建議）

### ReviewCard

- `id`
- `note_id`
- `type`: `short_answer | mcq`
- `payload`: short answer 或 mcq 的內容
- `created_at`
- `updated_at`

### ReviewSchedule（SM‑2 變體）

- `card_id`
- `ease_factor`（初始 2.5）
- `interval_days`（初始 0）
- `repetitions`（初始 0）
- `last_review_at`
- `next_review_at`

### ReviewLog

- `card_id`
- `grade`（0–5）
- `reviewed_at`
- `meta`（可選：前端耗時/來源/題目版本）

## 排程更新（0–5）

建議採用 SM‑2 核心概念：

- 若 `grade < 3`：`repetitions = 0`、`interval_days = 1`
- 若 `grade >= 3`：
  - `repetitions += 1`
  - `interval_days`：
    - `repetitions == 1` → 1
    - `repetitions == 2` → 6
    - 其他 → `round(interval_days * ease_factor)`
  - `ease_factor = max(1.3, ease_factor + (0.1 - (5 - grade) * (0.08 + (5 - grade) * 0.02)))`
- `next_review_at = now + interval_days`
- 畢業／結束規則（365 天門檻）：在 SM‑2 排程（`pattern == "C"` 與 `/api/review/record-by-source` 的 `mode == "sm2"`）中，所有排程間隔嚴格 `< 365` 天；當 `grade >= 3` 且推算出的下一次間隔 `>= 365` 天時，本次任務標記為已完成並保留在 Calendar 作為紀錄，不再建立下一次複習任務，且將 `next_review_date` 清為 `null`。若 `grade < 3` 則照常重設回 1 天後重新排程。

## API（規劃）

- `POST /review/generate`：從 note 生成/補題（短答 + MCQ）
- `GET /review/due`：取 due 卡片（可 limit）
- `POST /review/grade`：回傳 grade，更新 schedule 並寫入 log

題目支援 1–5 顆星難度（`1` 至 `5` 星整數）；手動新增與 AI 生成時可指定目標星數，既有舊分級（`beginner / medium / hard`）已轉換並相容對應至 `2★ / 3★ / 4★`，未標記題目保留為未分級。

單題熟練度記錄於 SQLite（`question_mastery` 與 `question_attempts`），絕不寫入唯讀外部 vault 或污染 `questions.json`。

## 選擇題型、出題模式與星數配額

筆記主動回憶測驗（`QuizPanel`）與排程複習（`RevisionCardModal`）共用統一的黑白極簡設定介面（`QuizSetupPanel`）：
- 可依題庫現有題型複選開關，並支援「隨機洗牌（Shuffle）」或「熟練度優先（Mastery-First：單題到期優先、未熟練／低熟練優先、同級內洗牌）」。
- 支援「混合抽取」（可篩選星數與 `10 / 20 / 30 / 40 / 全部` 快捷題數，上限為符合題型總數）與「依星數指定題數」（各星級獨立配額）。
- 若筆記當日已有到期或逾期的排程複習任務，於筆記閱讀頁點擊開始測驗會直接開啟該任務的 `RevisionCardModal`；其餘情況開啟獨立測驗視窗，可於測驗後選擇記錄為當日 `Practice`（0.5 pt）。

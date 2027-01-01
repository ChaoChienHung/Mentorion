# API

Base prefix：`/api/v1`

## 錯誤格式（統一）

所有非 2xx 回應都是 `ErrorResponse`（`backend/app/schemas/error.py`，由 `backend/app/core/errors.py` 的全域 handler 產生）：

```json
{ "detail": "Note not found", "code": "not_found" }
```

- `detail`：一律是給人看的字串（前端直接顯示 `data.detail` 即可）。
- `code`：穩定的機器可讀代碼，依 HTTP 狀態：`bad_request` 400、`unauthorized` 401、`forbidden` 403、`not_found` 404、`conflict` 409、`validation_error` 422、`rate_limited` 429、`internal_error` 500、`service_unavailable` 503 等。
- 請求驗證失敗（422）另附 `errors: [{ field, message }]`；Prompt Bridge 解析失敗另附 `issues: [{ index, field, message }]`。
- 未預期的例外一律回 `500 {"detail": "Internal server error", "code": "internal_error"}`，內部訊息只寫進後端 log，不外洩。

## Notes

### POST /notes/scrape

Request body（example）：

```json
{
  "url": "https://en.wikipedia.org/wiki/Python_(programming_language)",
  "raw_content": ""
}
```

Response body（example）：

```json
{
  "title": "Python Basics",
  "success": true,
  "summary": "Python is a general-purpose programming language.",
  "content": "Python is a general-purpose programming language...",
  "related_concepts": ["Interpreter", "Dynamic typing"],
  "qa": [{"question": "What is Python?", "answer": "A programming language."}],
  "error_messages": []
}
```

Errors：
- 429：`{"detail": "Too many requests", "code": "rate_limited"}`，附 `Retry-After`（秒）。全域限制：每個 client IP 60 次／60 秒，適用所有 `/api` 路由。

### POST /notes/parse

Request body：同 `/notes/scrape`（使用 `raw_content`）。

### POST /notes/generate-questions

Request body：`Note`

## Review mode（Planned）

以下為規劃中的 API（尚未實作）：
- `POST /review/generate`
- `GET /review/due`
- `POST /review/grade`

## Review Journal / Calendar（Planned）

以下為規劃中的 API（尚未實作）：
- `GET /calendar/events?start=...&end=...`：回傳 Planit package 可直接使用的 event payload
- `GET /calendar/summary?start=...&end=...`：回傳每日統計（新增筆記 / 已複習 / 待複習）
- `POST /calendar/manual-review`：建立手動複習任務並同步寫入 journal event

## Image to Note（Planned）

以下為規劃中的 API（尚未實作）：
- `POST /notes/from-image`：接收圖片並轉換為 `Note`

Request body（概念）：

```json
{
  "image": "<uploaded-file>",
  "prompt": "optional extra instruction"
}
```

設計原則：
- 回傳仍沿用 `Note` schema
- 實作路線可選外部多模態 API（如 Gemini）或自建 VLM

---

## Multi-LLM Status & Switching

- `GET /api/llm/status`：回傳目前偵測到的各 LLM Provider（`gemini` / `openai` / `anthropic` / `local`）、啟用引擎、功能能力開關（`quiz_generation`、`essay_grading`、`study_mentor`、`resource_discovery`、`resource_summarize`）與鎖定原因。
- `POST /api/llm/model`：儲存供應商模型 ID（`{"provider": "gemini" | "openai" | "anthropic" | "local", "model": "..."}`）至本機 `.env.local`，立即生效且不改動 API Key。
- `POST /api/llm/local`：設定或清除本地 OpenAI-compatible LLM（Ollama／LM Studio／vLLM）端點（`{"base_url": "http://localhost:11434/v1", "model?": "qwen2.5:7b", "api_key?": "..."}`；`base_url=""` 清除），寫入本機 `.env.local`（`LOCAL_LLM_BASE_URL` / `LOCAL_LLM_MODEL` / `LOCAL_LLM_API_KEY`）並立即啟用 `local` 策略（支援原生 tool calling 並自動退回 JSON 解析 fallback）。
- `POST /api/llm/provider`：執行期切換啟用中的已設定 Provider（`{"provider": "gemini" | "openai" | "anthropic" | "local" | "auto"}`）。

## AI Mentor Research & External Resources（Read-Only Notes）

所有外部資源與摘要皆存於 Mentorion SQLite（`note_resources`），絕不改寫原筆記：

- `POST /api/resources/discover`：透過 Gemini Google Search Grounding 依 `note_id` 或 `topic` 探索真實外部學習連結（非 Gemini 回傳 `403`；無 API Key 回傳 `503`）。
- `GET /api/resources?note_id=<id>`：列出已收藏的參考資源清單。
- `POST /api/resources`：手動或從探索結果收藏外部資源至 SQLite。
- `DELETE /api/resources/{resource_id}`：移除收藏資源。
- `POST /api/resources/{resource_id}/summarize`：使用 `Scraper` 抓取網頁內容並由目前 LLM 生成重點摘要。
- `POST /api/resources/cross-source-quiz`：結合原筆記與勾選的外部資源（含摘要）生成跨來源進階測驗題並去重存入集中題庫。

題目支援選填 1–5 星難度 `difficulty`（整數 `1 | 2 | 3 | 4 | 5`，並向下相容讀取舊字串 `beginner→2`、`medium→3`、`hard→4`）。手動新增可指定，AI 出題會被要求標示；舊題及未標示的題目保留為 null，不會自動推測分級。

`POST /api/quiz/generate` 接受選填 `difficulties?: (1|2|3|4|5)[]`（多選難度目標；空陣列代表不限，並向下相容單選 `difficulty?`）、`avoid_duplicates`（預設 `true`，自動帶入該筆記最多 100 題既有題幹以避免重複出題）、以及選填 `save_standalone?: bool`＋`tags?: string[]`（未綁定筆記時可將生成題目去重後直接存為獨立題目）；回傳標籤由模型提供，並非保證符合目標。未提供或空陣列時讓模型按題目判斷。

### Prompt Bridge（無 API Key 也能 AI 出題）

- `POST /api/quiz/prompt`：`QuizPromptRequest`（`note_id?`、`title`、`content`、`count` 1–100、`question_types`、`language?`、`prompt_language?`、`difficulties?` 多選 / 相容 `difficulty?`、`related_concepts?`、`avoid_duplicates` 預設 `true`）→ `{ "prompt": str }`。`language` 是題目語言；`prompt_language`（`en`／`zh-Hant`，省略時跟 `language`，沒有對應版本則用英文）只決定 Prompt 說明文字的語言，要求回傳的 JSON 範例與欄位名稱在兩種語言下完全相同。出題規則與 `/api/quiz/generate` 共用（`quiz_engine._question_rules`，中英兩版文字在 `_RULES_TEXT`；Function Calling 固定用英文版）；當 `avoid_duplicates=true` 時會自動帶入該筆記最多 100 題既有題目避免重複或換句話說（設為 `false` 則不帶入，方便用不同題型重考同一批概念），但要求模型直接回覆 `{"questions": [...]}` JSON，而非呼叫 Function。內容空白回 `400`。
- `POST /api/quiz/parse`：`QuizParseRequest`（`note_id?`、`text`、`save`、`standalone?`、`tags?`）。`text` 是外部 LLM 的整段回答，可包在 ```` ```json ```` 區塊或前後有說明文字；接受 `{"questions": [...]}` 或直接的題目陣列；填空題除 `___` + `blanks` 外也接受 `{{答案}}` 標記。每題以 `QuizQuestionItem` 驗證（`source` 為 `llm`）。任何一題錯就整批拒絕：`422`，`{ detail: message, code: "validation_error", issues: [{ index, field, message }] }`（`index` 為 1 起算題號，`null` 表示整段回答）。`save=false` 只回傳預覽 `QuizParseResponse { questions }`；`save=true` 需提供 `note_id`（經 `append_questions_for_note` 去重存入）或帶 `standalone=true`＋選填 `tags`（經 `append_standalone_questions` 去重存為獨立題目；兩者皆缺回 `400`、筆記找不到回 `404`），回傳 `{ questions: 新增的題目, added, skipped }`。
- `POST /api/quiz/chat-prompt`：`QuizChatPromptRequest`（`note_id`、`question_types` 至少一種、`difficulties?` 空的代表不限、`count` 1–50、`language` `zh-Hant`／`en`）→ `{ "prompt": str }`。給外部 AI 聊天用：內含整篇筆記，要求一次出一題、答完才給回饋。結果不會回到 Mentorion，所以不要求 JSON。難度與選項規則和出題共用 `_RULES_TEXT`。找不到筆記回 `404`，筆記沒有內容回 `400`。
- `POST /api/quiz/explain-prompt`：`QuestionExplainRequest`（`note_id?`、`title`、`content?`、`question_type`、`prompt`、`options`、`correct_answer`、`user_answer`、`is_correct?`、`existing_explanation`、`followup_question`、`language?`）→ `{ "prompt": str }`。免 API Key 即可組合含題目、所有選項、正答、使用者作答與選填追問／筆記上下文的深度解題 Prompt（當 `content` 留空且帶 `note_id` 時自動由資料庫補入該筆記內容）。
- `POST /api/quiz/explain`：`QuestionExplainRequest` → `{ "explanation": str }`。經由 `BaseLLMProvider.generate_text` 即時生成單題深度解析，支援在前端渲染 Markdown 與 LaTeX；無可用 API Key 回 `503`。
- `POST /api/quiz/grade-essay-prompt`：`EssayGradeRequest`（`note_id?`、`title?`、`content?`、`prompt`、`user_answer`、`reference_answer?`、`reference_points?`、`language?`）→ `{ "prompt": str }`。免 API Key 即可組合含題目、參考答案／要點、學生作答與筆記上下文的 0–5 分制 AI 評比 Prompt（當 `content` 留空且帶 `note_id` 時自動由資料庫補入筆記）。
- `POST /api/quiz/grade-essay`：`EssayGradeRequest` → `EssayGradeResponse`（`score` 0–5 答題品質、`review_grade` 1–4 排程用四級評分（`0–1 → 1`、`2–3 → 2`、`4 → 3`、`5 → 4`，由後端換算）、`is_correct`、`correct_points`、`corrections`、`suggestions`、`summary_feedback`）。透過 `BaseLLMProvider` Tool Calling 即時批改簡答／開放／申論題，以 `review_grade` 寫入複習紀錄；前端把 `review_grade` 當單題 `mastery_rating` 送出。無可用 API Key 回 `503`。
- `POST /api/coach/remediate-prompt`：`RemediateRequest`（`note_id`、`missed_prompt`、`user_answer?`、`gap_notes?`、`count` 1–10、`language?`）→ `{ "prompt": str }`。免 API Key 的弱點補強 Prompt Bridge：載入所屬筆記與最多 100 題既有題目去重，產生要求外部 LLM 回覆 `{"questions": [...]}` JSON 的補強出題 Prompt，回覆可直接經 `POST /api/quiz/parse`（`save=true`）存入題庫。

### 標籤（Tags）

筆記與題目只用 `tags` 分類：每筆 0–3 個，第一個是主要標籤。Schema：`backend/app/schemas/tags.py`；邏輯：`backend/app/domain/tags.py`。規則見 [specs/review-mode-spec.md](specs/review-mode-spec.md) §4.6。

- `GET /api/tags` → `TagListResponse { fixed, max_per_item, tags: [{ id, labels, description, note_count }] }`。`fixed = true` 表示同步來源提供了標籤清單，只接受清單內的標籤；沒有清單時回傳使用中的標籤，任何標籤都接受（轉成 slug）。
- 使用者輸入的標籤不在清單內或超過 3 個 → `422`。LLM 回傳的未知標籤直接略過並附 `warnings`。
- 篩選與統計另有兩個保留鍵：`__untagged__`（沒有標籤）與 `__practice__`（綜合練習時間）。

### 筆記 AI 結構化整理（Note Structuring + Prompt Bridge）

Prompt Bridge、雲端與本機模型共用逐節查漏規則。附上素材時會送出完整內容（包括啟用的查核請求），不再只取前 24,000 字。使用外部服務前確認授權及模型容量，超出容量時分節處理。

Schema 定義於 `backend/app/schemas/note_ai.py`，整理與解析邏輯位於 `backend/app/domain/note_synthesizer.py`：

- `POST /api/library/notes`：`LibraryNoteCreate`（`title`、`content`、`tags?`、選填 `questions: QuizQuestionItem[]`）。建立 `library/<slug>/index.md`、放圖片的 `img/` 與 `DBNote`，自動核發保留命名空間 `mentorion.<slug>_<uuid8>` 作為 `source_doc_id`（`source_id = null`、`is_editable = true`）；若有傳入 `questions`，同步經 `append_questions_for_note` 寫入集中題庫並回傳 `questions_added` / `questions_skipped`。
- `GET /api/notes`：回傳筆記列表並由後端 `is_note_editable()` 計算 `is_editable: bool`（僅 Mentorion 自建筆記為 `true`，外部 Vault 筆記為 `false`），另含 FSRS `stability` / `difficulty`（Pattern C，未評分為 `null`）、`mastery_level`（0–6，6 = 已熟練）與 `status`（`active` / `archived`）；`kind` 是 `wiki`（整理單一來源）或 `synthesis`（整合多個來源），每次讀取時看筆記檔 frontmatter 的 `type`（與 Nexus 相同，`synthesis` 以外都算 `wiki`），不存進資料庫；`question_ids` 為連結到該筆記的題目 ID（讀自 `note_questions`）。
- `PATCH /api/notes/{note_id}/status`：`NoteStatusUpdate { status: "active" | "archived" }`（`backend/app/schemas/task.py`）→ `NoteStatusResponse { id, status, tasks_changed }`。封存時把未完成任務標成 `is_archived = 1`，取消封存改回 `0`（日期不變）；排程保留。規則見 [specs/review-mode-spec.md](specs/review-mode-spec.md) §5。找不到回 `404`。
- `POST /api/library/notes/{note_id}/images?name=圖.png`：把請求本文（一張圖，`Content-Type: image/*`）存進自建筆記的 `img/`，回傳 `201 { path }`，`path` 是相對於筆記的路徑。檔名會整理成安全的字元，撞名時加編號、不覆蓋；副檔名依內容判斷。只收 PNG、JPEG、GIF、WebP、SVG（否則 `415`），上限 20 MB（`413`）；外部唯讀筆記 `403`，不存在 `404`。
- **螢光標記**（Schema 在 `backend/app/schemas/highlight.py`，存在 SQLite `note_highlights`；不改筆記內文，所以外部唯讀筆記也能標）：
  - `GET /api/library/notes/{note_id}/highlights` → `HighlightResponse[]`（`id`、`quote`、`prefix`、`suffix`、`color`），舊的在前。`prefix`／`suffix` 是標記前後的文字，內文小改後靠它找回位置。
  - `PUT /api/library/notes/{note_id}/highlights/{highlight_id}`：新增或修改一個標記，`id` 由前端產生。`color` 只收 `yellow`、`green`、`blue`、`pink`、`bold`（粗體），其他回 `422`；同一段文字又粗又有顏色時是兩筆。一次存一個，兩個開著的畫面才不會互相蓋掉。
  - `DELETE` 同一路徑 → `204`，已經刪掉的也回 `204`。筆記不存在或不是自己的回 `404`；刪除筆記時一併刪除標記。
- `PATCH /api/library/notes/{note_id}`：`LibraryNoteUpdate`（`title?`、`tags?`、`content?`）。僅允許編輯 `is_editable == true` 的自建筆記：同步更新 SQLite 與筆記檔（保留 `id` / `created` frontmatter、`question_ids` 與排程欄位）；對外部唯讀筆記回傳 `403`、空白標題回傳 `400`、不存在回傳 `404`。
- `POST /api/schema-sync/import`：同時同步來源的標籤清單（`tags_file`）與每篇的 `tags`，清單外的標籤回在 `unknown_tags`。每次都掃描整個來源：已複習、不在本次匯入範圍的筆記，搬動檔案後仍會更新 `file_path` 與標籤，任務保留；只有來源真的沒有該筆記時才結束它的任務。禁止外部目錄匯入使用保留前綴 `mentorion.*`，且禁止覆寫既有的 Mentorion 原生筆記（含位於 `LIBRARY_DIR` 內的舊版 `note.*` 筆記）；發生 ID 衝突時改列入 `failed[]` 並略過寫入。同樣地，`GET /api/review/tracked-sources`、`POST /api/review/record-by-source` 與 `POST /api/schema-sync/mark-reviewed` 會略過 Mentorion 原生筆記。
- `POST /api/review/record-by-source`（Nexus 用）：`ExternalReviewRecordRequest { source_doc_id, file_path?, mode: "fsrs"（預設）| "sm2"（舊別名）| "custom_date", grade?: 1–4, rating: 0–5（舊 SM-2 分，沒給 `grade` 時換成四級）, next_review_date?, anchor_option?, actual_date? }`。只更新已有待辦任務的筆記（否則視為 Practice，`scheduled: false`）；以筆記的 Pattern 排程、建立下一筆 Revision。`custom_date` 的日期也夾在基準日 + 180 天內。回應含 `grade`、`interval_days`、`stability`、`difficulty`、`mastery_level`；`ease_factor` 是不再使用的舊值，`graduated` 永遠為 `false`。
- `POST /api/schema-sync/mark-reviewed`（Nexus 用）：`MarkReviewedRequest { source_doc_id, grade: 0–5（舊 SM-2 分，預設 4）, rating?: 1–4, feedback }`。完成該筆記最早的待辦 Revision、依 Pattern 排程並建立下一筆 Revision。
- 2026-12-28 以前的筆記是單一檔案 `library/<slug>.md`，仍可正常使用。要搬成一篇一個資料夾：先停後端，執行 `./venv/bin/python -m backend.app.domain.library_layout` 看會搬哪些，確認後加 `--apply`。只搬檔案與更新路徑，不改內文。
- `GET /api/library/notes/{note_id}/files/{file_path}`：讀取筆記旁邊的圖檔（PNG、JPEG、GIF、WebP、SVG、HTML），供閱讀頁顯示。只讀筆記所在資料夾內的檔案；隱藏檔、其他格式、資料夾外的路徑與指向外部的符號連結一律 `404`。回應帶 `nosniff` 與 sandbox CSP。 這篇沒有該檔時，再找和它共用題目的筆記，因為題目的圖可能放在它連結的另一篇。
- `POST /api/library/notes/ai-prompt`：`NoteAiPromptRequest`（`source_material?` 留空亦可、`title_hint?`、`tags_hint?`、`custom_instructions?`、`include_questions`、`question_count` 1–100、`question_types`、`difficulties?` 多選 / 相容 `difficulty?`、`language?`、`question_language?` 預設跟 `language`、`prompt_language?`、`fact_check` 預設 `true`）→ `{ "prompt": str }`。`fact_check=true` 時 Prompt 會要求外部 LLM 先查核原始素材（先依既有知識、不確定或涉及近期資訊時上網查證），筆記只寫正確版本，有修正則於筆記末附 `## 查核與勘誤`（`原敘述 -> 修正 -> 依據`），無法確認者標 `（待查證）`。不呼叫 LLM，自動帶入可用標籤（有固定清單時要求只能從中選 1–3 個），產生四反引號 ````` ````markdown ````` 外框、YAML frontmatter、因果推導（要求寫成完整句子，不用 `->` 箭頭串）與可選 `<!-- mentorion-questions -->` 題目 JSON 區塊的 Prompt。
- `POST /api/library/notes/ai-parse`：`NoteAiParseRequest`（`text`、`fallback_title?`、`fallback_tags?`）→ `NoteAiStructuredResult`（`title`、`tags`、`content`、`questions`、`warnings`）。支援四反引號／三反引號 Markdown 外框、YAML frontmatter（或 H1 推斷標題）、`<!-- mentorion-questions -->`（及結尾題目 JSON fallback）與純 JSON 回覆；題目沿用 `parse_pasted_questions` 驗證，失敗回 `422` 附 `issues`。
- `POST /api/library/notes/ai-generate`：`NoteAiGenerateRequest`（支援選填 `question_language?`、`custom_instructions?`、`difficulties?` 多選 / 相容 `difficulty?`、`fact_check` 預設 `true`）→ `NoteAiStructuredResult`。`fact_check=true` 時採兩階段：若啟用中的 Provider 支援網路搜尋（Gemini Google Search Grounding）先以 `search_web_grounded` 查核素材，查核報告與來源 URL 再注入結構化呼叫；不支援者僅依模型內建知識校對。查核結果、失敗（不阻擋生成）或無網路查核能力會寫入 `warnings`。透過目前啟用中的 `BaseLLMProvider` 呼叫 `submit_structured_note` tool，並自動注入資料庫既有分類路徑要求沿用完全一致字串；素材空白回 `400`、無可用 API Key 回 `503`、模型回傳格式無效回 `502`。

### 題型：多選題 `multi_select`

`QuizQuestionItem` 支援 `mcq`、`multi_select`、`true_false`、`fill_in_blank`、`short_answer`、`open`、`short_essay`、`essay`。`multi_select` 用於「可能不只一個正確答案」的情境（例：選出所有同義詞）：

```json
{ "type": "multi_select", "prompt": "Which words mean \"big\"?", "options": ["large", "tiny", "huge", "narrow"], "answers": ["large", "huge"] }
```

- `options` 至少 2 個且不可重複；`answers` 至少 1 個，每個都必須是選項之一（也接受選項序號 `"0"`、`"1"`…）。驗證後去重並依選項順序排列。
- LLM 回 `answer`（字串或陣列）時自動轉成 `answers`。
- 判分：前端以集合相等判對錯（全選中且沒有多選）；漏選會標示「漏選」。
- 手動新增題目（`POST /questions/manual` 等）同樣以 `answers` 傳入。
- `multi_select` 只有在 `question_types` 包含它時才會出現在出題規則與範例中。

**可變數字（參數化題目）**：任何題型都可帶選填 `variables`，讓計算題每次練習換一組數字，避免背答案（求值在 `backend/app/core/question_variables.py`）。

```json
{ "type": "mcq", "prompt": "A car travels at {{v}} km/h for {{t}} hours. How far?",
  "options": ["{{v*t}} km", "{{v+t}} km", "{{v*t*2}} km"], "answer": "{{v*t}} km",
  "variables": { "v": { "min": 40, "max": 120, "step": 10 }, "t": { "values": [2, 3, 4] } } }
```

- `variables` 以名稱為 key（英文識別字，最多 6 個）；每個變數給 `values`，或 `min` / `max`（`step` 預設 1）。也接受 LLM 用的陣列形式 `[{ "name": "v", "min": 40, ... }]`。
- `prompt`、`explanation`、`answer`、`options`、`answers`、`blanks`、`rubric`、`reference_points` 裡的 `{{公式}}` 會被代入；公式只允許數字、變數、`+ - * / // % **`、`round`、`abs`、`min`、`max`、`sqrt`、`floor`、`ceil`、`log`、`log10`、`exp`、`pi`（AST 白名單，不用 `eval`）。整數不帶小數點，其他最多 6 位小數。
- 存檔時（出題、貼回解析、`POST /questions/manual`、`PUT /questions/{id}` 等）先試算：公式無法解析、用到未定義的變數、所有抽樣都失敗（例如除以零），或選項代入後總是相同，回 `422`。沒有 `variables` 的題目，文字裡的 `{{` 照原樣保留（例如 LaTeX）。
- 題庫與編輯端點（`GET /questions*`、`GET /notes/{id}/questions`）回傳模板；測驗端點（`POST /quiz/pool`、`/quiz/load`、`/quiz/generate`）每次回傳代入後的副本：`variables: null`、`variable_values` 為這次抽到的數字、`id` 不變，前端照一般題目判分。抽到的選項互相重複時會重抽。
- 出題規則只在要求 `mcq`、`multi_select`、`fill_in_blank` 或 `short_answer` 時說明變數用法，附一個適合（計算題）與不適合（定義、常數、年份、筆記寫明的數值）的例子。

## 適性配題（Adaptive Mix）

規則與預設比例見 [specs/review-mode-spec.md](specs/review-mode-spec.md) §4.7。Schema 在 `backend/app/schemas/quiz_mix.py`，換算在 `backend/app/domain/quiz_mix.py`。

- `GET /api/quiz/adaptive-mix` → `QuizMixSettings { enabled, levels, default_levels }`；`levels` 是熟練度 0–6 各一筆 `{ level, weights: { <題型>: 百分比 } }`，沒列出的題型是 0。預設 `enabled=false`。
- `PUT /api/quiz/adaptive-mix`（`QuizMixSettingsUpdate { enabled?, levels? }`）：`enabled` 是上次有沒有勾選；省略的欄位保留已存的值；有送就要剛好包含 0–6 各一筆，每個百分比是 0–100 的整數、合計 100（全部為 0 也不行），否則回 `422`。存入 SQLite `quiz_mix_settings`（每位使用者一筆）；存的比例和預設相同時 `levels` 欄存 `NULL`，表示跟著預設走。
- `GET /api/quiz/adaptive-mix/preview?note_id=&count=`（`count` 1–100，預設 3）→ `QuizMixPreview { enabled, mastery_level, items: [{ type, count }] }`：這篇筆記出這麼多題時實際使用的題數。關閉時也會算，由 `enabled` 判斷是否套用；筆記不存在回 `404`。
- `POST /api/quiz/adaptive-mix/draw`（`{ note_id, count, available: { <題型>: 可抽題數 } }`）→ `QuizMixPreview`：從既有題目抽題時各題型要抽幾題；不超過可抽題數，合計為 `count`（題目不夠時為全部）。
- `POST /api/quiz/generate`、`/api/quiz/load`、`/api/quiz/prompt` 接受選填 `adaptive_mix`（預設 `false`）。`adaptive_mix=true`、上次為勾選（`enabled`）、而且找得到筆記時，配題結果取代 `question_types`；其他情況照舊使用 `question_types`。

## 每日學習模式（Daily Study Mode）

- `GET /api/daily-mode` → `DailyModeStatus`；`PUT /api/daily-mode`（body `DailyModeSettings`：`enabled`、`start_date`、`end_date?`（`null` = 沒有結束日）、`daily_target` 1–50，預設 `5`；`end_date < start_date` 回 `422`）→ 存入 SQLite `daily_study_settings`（每位使用者一筆）並回傳最新 `DailyModeStatus`。Schema 在 `backend/app/schemas/daily_mode.py`，計算在 `backend/app/domain/daily_mode.py`。
- `DailyModeStatus`：`settings`、`today`、`phase`（`off`／`upcoming`／`active`／`ended`）、`today_completed`／`today_target`／`today_remaining`、`debt`、`debt_days[]`（`{date, completed, target, shortfall}`，只列有缺額的過去日期）、`completed_in_range`。規則見 [specs/review-mode-spec.md](specs/review-mode-spec.md) §4.5。

## 快取（ETag）

所有 `GET` 的 JSON 回應都帶 `ETag` 與 `Cache-Control: private, no-cache`。請求帶著相同的 `If-None-Match` 時回 `304`，沒有內容；瀏覽器會自動處理，前端程式不用改。原因見 [tech/loading-performance.md](tech/loading-performance.md)。

## 快速筆記（Quick Notes）

不需要排進複習的 Markdown 筆記，存在 SQLite `quick_notes`。它和學習筆記 `notes` 是兩張表：不出現在筆記庫、不出題、不排程、不計學分，也不會寫進外部 Vault。Schema 在 `backend/app/schemas/quick_note.py`；所有端點只存取目前使用者的筆記，別人的或不存在的回 `404`。

- `GET /api/quick-notes` → `QuickNoteResponse[]`（`id`、`title`、`content`、`pinned`、`created_at`、`updated_at`，時間為 UTC、不帶時區）；釘選在前，其餘依最近修改排序。
- `POST /api/quick-notes`（`title`、`content?`、`pinned?`）→ `201`。標題會合併多餘空白，空白或超過 200 字回 `422`。
- `PATCH /api/quick-notes/{id}`：只更新有送的欄位；只改釘選不會更新 `updated_at`。送 `content` 時可附 `base_content`（開始編輯時的內文），和目前內文不同就回 `409`、不覆蓋。
- `DELETE /api/quick-notes/{id}` → `204`，永久刪除。

前端 `components/QuickNotes.tsx` 是常駐的彈出視窗（側欄或 `⌘.` / `Ctrl+.`），打開離線使用的裝置會先存在手機再同步。未儲存的草稿在關閉視窗後仍保留，重新整理頁面則會消失（離開前瀏覽器會提醒）。內文用 `renderMentorionMarkdown` 顯示。

## Practice 記錄、單題熟練度與統計

- `POST /api/tasks/from-note`：建立筆記排程時，強制「每篇筆記最多同時存在一筆待辦 Revision」（重複建立非 `practice` 排程回傳 `409`）；`practice` 任務不受限制。封存中的筆記排非 `practice` 任務回 `409`。既有的排程進度沿用，不歸零。
- `POST /api/tasks/{id}/complete`：body `{ rating?: 1–4（四級評分，省略當 3）, nextIntervalDays?: 1–180（僅 Pattern C 指定間隔）, anchorOption?: "A" | "B", actualDate?, gcalEventId? }`。推進 Pattern A（`2ⁿ`）、Pattern B（`3ⁿ`）或 Pattern C（FSRS-5），間隔最長 180 天、不畢業，永遠建立下一筆 `revision`（已有待辦時不重複），回傳 `{ success, nextInterval, nextReviewDate, masteryLevel }`；`practice` 任務僅標記完成，不衍生下一筆 `revision`（`nextInterval` 為 `null`）。規則見 [specs/review-mode-spec.md](specs/review-mode-spec.md) §2。
- `GET /api/tasks`：每筆另含所屬筆記的 `stability`、`difficulty`、`note_status` 與 `mastery_level`（0–6）。
- `PATCH /api/tasks/{task_id}/date`：`TaskDateUpdate { scheduled_date }`（`backend/app/schemas/task.py`）把一筆**未完成**的 task 移到任何一天，過去或未來都可以（例如補每日學習模式的欠債）；非 `practice` 時同步 `note.next_review_date`，筆記還沒有任何完成紀錄的 `new` task 也同步 `note.first_date`。已完成的回 `409`（先取消完成），找不到回 `404`，日期格式錯回 `422`。建立 task 時的 `first_date`（`POST /api/notes`、`POST /api/tasks/from-note`）本來就接受過去日期。
- `POST /api/tasks/{id}/uncomplete`：取消完成、撤銷 `study_completions` 對應完成紀錄（唯一會扣回統計與每日學習模式完成數的操作），並刪除衍生排程與對應 `ReviewLog`，依 `study_completions` 剩餘完成歷史重播評分，回滾 `note` 的階級或 FSRS 記憶狀態與 `next_review_date`。
- `POST /api/tasks/clear-completed`：先確保已完成任務已同步寫入 `study_completions`，再直接硬刪除 `is_completed == 1` 的 `tasks` 列；統計數據與每日學習模式歷史紀錄完整保留。
- `DELETE /api/notes/{id}`、`DELETE /api/library/notes/{note_id}` 與 `DELETE /api/tasks/{task_id}`：移除筆記或行事曆 `tasks` 列，同時將對應 `study_completions` 的 `task_id` / `note_id` 設為 `null` 以保留所有歷史完成統計；刪除筆記時亦自動將其名下題目移入未連結題目區（`owner_note_id = null`，保留 `former_note_title` / `former_source_doc_id` 與熟練度），回傳含 `unlinked_questions` 數量。
- `GET / PUT / DELETE /api/notes/{note_id}/questions`、`POST /api/notes/{note_id}/questions/{question_id}/unlink`：以單篇筆記為範圍管理題庫題目（題目不屬於該筆記時回 `404`）；刪除題目時同步清理對應 `question_mastery`（保留作答統計），`unlink` 則只移除與這篇筆記的連結並保留熟練度（沒有其他連結時成為未連結題目）。
- `GET /api/notes/{note_id}/questions/export?format=csv|md&answers=true|false`：匯出單篇筆記的題目。`csv` 欄位 `id,type,difficulty,front,back,options,explanation`（`front` 含帶字母的選項，可直接匯入試算表或 Anki 的「匯入文字檔」）；`md` 是考卷（多選題用 `[ ]`、單選與是非用 `( )`），`answers=false` 不附解答。不支援 `.apkg`（需新依賴）。其他 `format` 回 `422`，筆記不存在 `404`。
- `GET /api/questions/unlinked`、`POST /api/questions/unlinked/reassign`、`POST /api/questions/unlinked/delete`：列出未連結題目（含 `mastery_score`）、批次指派到一篇筆記，或永久刪除未連結題目。前端改用下方題庫端點；這三條保留作相容。
- `POST /api/questions/manual` 與 `PUT /api/questions/{question_id}/links`：`POST /api/questions/manual` 支援傳入 `note_ids`（0..N 篇筆記，亦可只傳 `note_id` 或空陣列建立獨立題目）與 `tags`（只在沒有連結筆記時有效）；`PUT /api/questions/{question_id}/links` 可直接更新任意題目所連結的 `note_ids` 與 `tags`，並把 `question_mastery` / `question_attempts` 的 `note_id` 跟到新的 owner 筆記。
- **題庫（不綁筆記的管理端點，`backend/app/schemas/quiz.py` 的 `QuestionBank*` / `QuestionBatch*` / `QuestionContentUpdateRequest`）**：
  - `GET /api/questions`：`QuestionBankListResponse { total, count, items: QuestionBankEntry[], facets }`。篩選（皆可省略）：重複 `tag`（符合任一即可；已連結的題目用 owner 筆記的標籤，未連結的用自己的，`__untagged__` = 沒有標籤）、重複 `note_id`、`link=all|linked|unlinked`、重複 `type`、重複 `difficulty`、`mastery=all|unseen|weak|fair|mastered|learned`（0／1–2／3／4–5／6，與前端熟練度分級相同）、`status=all|active|archived`（預設 `all`）、`q`（比對題幹、選項、解析）、`sort=newest|oldest|mastery_asc|mastery_desc`。`facets`（標籤、筆記、題型計數、`unlinked_count` 與 `archived_count`）永遠以整個題庫計算。每筆 `QuestionBankEntry` 含 `question.status` 與 `next_review_date`。
  - `GET /api/questions/{question_id}`、`PUT /api/questions/{question_id}`、`DELETE /api/questions/{question_id}`：讀取、編輯內容（`QuestionContentUpdateRequest` = 手動出題欄位 + 選填 `tags`；保留 `id`、連結、`source` 與 `former_*` 來源）、永久刪除（連同連結與 `question_mastery`）。已連結或未連結題目皆可；找不到回 `404`，內容不合法回 `422`。
  - `POST /api/questions/batch/update`：`QuestionBatchUpdateRequest { question_ids, tags?, note_ids?, link_mode: set|add|remove }`，至少要給 `tags` 或 `note_ids`（否則 `422`）；`note_ids` 不存在回 `404`。標籤只套用到沒有連結筆記的題目，略過的題數回在 `tags_skipped_count`；也可以對多題設定／加入／移除筆記連結（移到沒有連結時保留 `former_note_title`）。
  - `POST /api/questions/batch/status`：`QuestionStatusUpdateRequest { question_ids, status: "active" | "archived" }` 單筆或批次切換複習中／封存，回 `updated_count`（狀態沒變或不存在的 ID 不計）。封存的題目不進任何題目池，熟練度與到期日保留。規則見 [specs/review-mode-spec.md](specs/review-mode-spec.md) §5。
  - `POST /api/questions/batch/delete`：`{ question_ids }` 永久刪除多題（不存在的 ID 略過），回 `deleted_count`。
  - `GET /api/questions/export?format=json|csv|md&answers=true|false`：匯出整個題庫；`json`（`version: 2`）供 Vault 備份，`csv` / `md` 格式同單篇筆記匯出。
- `POST /api/tasks/practice-log`：於閱讀頁或「綜合強化練習」完成測驗後，依使用者確認記錄一筆當日已完成 `practice` 任務（+1 pt Study Load；`note_id` 可為 `null` 以寫入跨筆記綜合練習），不動既有 `revision` 排程。
- `POST /api/quiz/pool`：依選定多篇 `note_ids`（及選填 `include_unlinked`、`tags`），或直接給 `question_ids`（題庫「練習所選」，此時只回這些題目、忽略 `note_ids` / `include_unlinked`）回傳去重後的題目池、各題連結筆記資訊（`note_ids`、`linked_note_titles`）、目前有效 Revision Pattern 與 `question_mastery` 狀態（含 `stability`、`difficulty`、`next_review_date`）。封存的題目與封存筆記的題目不進題目池（題目同時連結到複習中的筆記時，仍經由那篇筆記進來）。
- `POST /api/questions/attempt` 與 `POST /api/questions/attempts/batch`：每完成一題即透過 `/api/questions/attempt` 即時寫入單題作答（`QuestionAttemptRequest`：`question_id`、`note_id?`、`difficulty_stars?`、`is_correct?`、`mastery_rating?` 四級評分 1–4（超出回 `422`）、`mode`、`update_only`；`attempts/batch` 保留作未寫入項目補送與相容端點）。後端以 FSRS-5 更新 `question_mastery`：評分 = `mastery_rating`，否則答對 3、答錯 1；存 `stability`、`difficulty`、熟練度 `mastery_score`（0–6）與到期日 `next_review_date`（規則見 [review-mode-spec.md](specs/review-mode-spec.md) §3）；整輪任務／練習結算與統計僅於點擊「完成本次測驗」後才執行。
- `POST /api/questions/{question_id}/blanks/accept`：填空題於揭曉後由使用者確認「算我答對並加入答案」時，將尚未匹配的作答以 `|` 附加至 `blanks` 作為可接受別名，並把最後一筆答錯改成答對、從那次作答前的 FSRS 狀態重算成評分 3（舊欄位 `previous_mastery_score` 已移除，送了也會被忽略）。題目有 `variables` 時只更正作答，不新增別名（作答是這次抽到的數字，不能寫進模板）。
- `GET /api/questions/mastery?note_id=<id>`：取得使用者各題熟練度（0–6）、`stability`、`difficulty`、`last_practiced_at` 與 `next_review_date`。
- `GET /api/stats`：支援重複 `?tags=<id>` 多選過濾（符合任一）；回傳 `completedSeries`（目前熟練度 6 的筆記數，加上舊版畢業紀錄保留的歷史數）、`todayDueRevisionsCompleted`／`todayDueRevisionsTotal`（到期複習清空率）、`todayStudyLoad`（`{ points, newCount, revisionCount, practiceCount }`，由後端 `study_completions` 依實際完成日計算：`New +2`、`Revision +1`、`Practice +1`）、`availableTags`、`selectedTags`、`tagStats`、`timeByTag`（每篇計入它的每個標籤，加總可能大於總數；篩選時只列所選標籤）、`totalQuestionsAnswered`、`questionsByType`（各題型的作答數，題目已刪除的算在 `unknown`；前端乘上設定裡各題型的秒數，顯示估計的總做題時間）、`questionsByDifficulty`（`1`–`5` 星各完成題數）與近一年 `activityHeatmap`、`activeDays`、`currentStreak`、`maxStreak`。

## 離線同步（Offline sync）

規則見 [phone-access-spec.md](specs/phone-access-spec.md)，Schema 在 `backend/app/schemas/sync.py`。

- `GET /api/sync` → `{ version }`：確認連得到，而且兩邊版本相同。
- `POST /api/sync`：`{ version, library_hash?, batch?: { id, ops[] } }`。`ops` 依發生順序，每筆有 `kind`（`attempt`、`accept_blanks`、`complete_task`、`practice_log`、`quick_note_save`、`quick_note_pin`、`quick_note_delete`）與 `at`（沒有時區的當地時間）；`payload` 和對應的線上端點相同；快速筆記的三種沒有 `payload`，用 `created_at` 指定是哪一則。
  - 整批在一個交易裡套用；`batch.id` 送過就不再套用，回傳當時的 `skipped`。
  - 回傳 `{ version, skipped[], library_hash, library, state }`。`library`（筆記內文、題目、圖片清單）只在內容和 `library_hash` 不同時才有，否則是 `null`。
  - 版本不同回 `409`（`code: "sync_version"`）；任何一筆不合法整批回 `422`，不寫入。

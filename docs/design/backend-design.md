# Backend Design

後端設計理念與取捨（原 `backend/DevNotes.md` 與 `backend/app/db/DevNotes.md`）。分層契約見 [specs/architecture-spec.md](../specs/architecture-spec.md)。

1. **Backend-Owned Storage (Source of Truth)**:
In Mentorion, all authoritative user learning data (notes, parsed articles, AI outputs, review metadata) should be **owned** and **persisted** by the **backend layer**. This ensures **data consistency**, **reproducibility of AI results**, and **clean separation of concerns**. The backend—not the frontend UI—decides when and how data is stored.
   1. **Guiding Rule for Data Placement**:
   If **losing the data would be painful or break learning continuity**, it **belongs in backend storage**. **If losing it would only affect user convenience or UI state**, it may **live in frontend-local storage**.
   1. **Meaning of “Local” Storage in Backend Context**:
   **“Local storage”** refers to **storage that is local to the machine where the backend is running** (e.g., SQLite files or JSON on disk), **not storage in the user’s browser**. Whether the backend runs on a developer’s laptop or a remote server, backend-local storage is still considered local if it resides on the same machine as the backend process.
   1. **Frontend Storage Is Non-Authoritative**:
   **Frontend-local storage** should be **used only for temporary** or **auxiliary data**, such as **draft notes**, **cached views**, **UI state**, or **offline edits awaiting sync**. It **must not be treated as the primary** or **canonical store for user learning data**, as it **lacks consistency guarantees** and does not scale to multi-device usage.


1. **Storage Is Part of the Backend, but a Separate Concern**:
Although storage lives in the backend, it should be **implemented as a dedicated storage layer (e.g., `backend/app/storage/`)** rather than being embedded directly in services or routes. **Application services orchestrate workflows**, **domain models define valid data**, and the **storage layer handles persistence**. This separation allows storage implementations to be swapped without changing business logic.

1. **Local vs Cloud Storage Is an Implementation Detail**:
From the backend’s perspective, the **difference** between local storage (SQLite, filesystem) and cloud storage (Postgres, S3) is an **implementation detail**. **Services interact with storage through an abstraction (e.g., storage.save(note))**, allowing **future migration** to **cloud infrastructure** without rewriting core application logic.

1. **AI Agents Should Not Mutate Core Data Directly**:
AI agents **operate on backend-owned data** in a **read-and-append manner**. They **read stable note content** and **produce structured outputs (summaries, questions, evaluations) that are stored separately**. This **preserves reproducibility**, **simplifies debugging**, and **prevents** unintended **side effects**.

1. **Why JSON over Markdown**:
I chose JSON for storing notes because it is **easier for non-AI systems to parse**. Its structure also closely mirrors Python dictionaries, making it simple to manipulate, format, and convert within Python.

1. **`NoteAgent`**:
This class provides **core functionality** for **working with notes**, including **parsing**, **generating Q&A**, and **creating** or **updating notes**.

1. **Domain vs Services**:
The **Domain** layer handles fundamental business logic, while **Services** build on these core functions to provide integrated or refined functionality for end-user operations.

1. **API vs Services in FastAPI**:
In FastAPI, the **API layer (`api/v1/`)** handles **HTTP endpoints**, receiving and validating requests, converting input into **schemas**, and returning responses, while keeping the logic lightweight and free of heavy business operations. The **services layer (`services/`)** implements the **core business logic**, such as **database operations**, **AI orchestration**, and **reusable workflows**, often leveraging the **domain layer** for actual operations. This separation keeps **endpoints clean, testable, and maintainable**, with **`main.py`** serving only to **initialize the app** and include routers. The typical flow is: **Client → API Endpoint → Service → Domain/Database → Service → API → Client**.

1. **FastAPI Project Structure and Best Practices**:
**All API endpoints are defined in `routes.py` files**, **grouped by version** (e.g., api/v1/routes.py), while **shared dependencies** such as services, agents, database sessions, and middleware (e.g., rate limiters) are **placed in separate `dependencies.py` files**. **Core business logic resides in `services/`**, while **schemas and models live in schemas/ and domain-specific modules**. The **main application (`main.py`) initializes the FastAPI app and includes routers for each version**, allowing **multiple API versions to coexist cleanly**. This **separation of concerns—routes for endpoints**, **dependencies for reusable components**, **services for logic**, and **schemas/models for data—enables easier testing**, **flexible versioning**, and **smoother scaling in production**. **Middleware can be applied globally** at the **app level or selectively per endpoint via dependencies**, depending on the use case.

1. **Rate Limiting Choice**:
Three common O(1) rate-limiting approaches serve different needs. **Sliding Window** (optimized with a deque) provides **simple throttling** by tracking recent events within a fixed time window, but it **does not handle bursts well** and **can feel rigid at window boundaries—best for straightforward limits**. **Token Bucket** allows **controlled bursts** while **enforcing an average rate** by accumulating tokens over time, making it **ideal for APIs**, **login attempts**, and **user-driven actions** where **occasional spikes are acceptable**. **Leaky Bucket enforces a constant processing rate** by **leaking requests at a fixed pace**, **disallowing bursts** and **providing strict smoothing and predictable throughput**, which makes it **well-suited for queues**, **background workers**, and **traffic shaping**.

1. **Data Storage Location** (from `backend/app/db/`):
Actual data (uploaded files, notes, AI outputs) should be stored outside `app`, e.g., in a `data/` directory.

> The former backend TODO list now lives in the root `TODO.md` (Discussion).

## Optional Improvements

1. **`generate_qa` return type**:
Currently, it returns the full `Note` object, mainly because the `success` flag and `error_messages` are needed. This approach is acceptable.
   - Alternative approach: The QA generation could be separated to return just a `List[QA]` or a `Dict[str, str]`, which would make the design cleaner and more modular.
   - For now, returning the full `Note` object is fine.

## 2026-12 架構決策與取捨（Tradeoffs）

- **單體路由拆分與相容性聚合器**：
  - **背景與問題**：`backend/app/api/v1/routes.py` 累積至 3,601 行（80 個端點），並夾帶 inline Pydantic 請求模型，違反 Schema SSOT 且大幅增加維護與測試定位成本。
  - **決策與取捨**：依領域拆分為 `backend/app/api/v1/routers/`（`auth.py`、`scrape.py`、`tasks.py`、`library.py`、`quiz.py`、`coach.py`、`resources.py`）與 `helpers.py`；原 `routes.py` 縮減為 19 行的相容性聚合器，繼續 re-export `router`、`_sync_study_completions_for_user` 與 `note_service` 以降低既有匯入斷裂風險。同步將路由內 inline 請求模型收斂至 `backend/app/schemas/library.py` 與 `backend/app/schemas/quiz.py`，維持 `API → Service → Domain/DB` 單向分層與 OpenAPI SSOT。
- **通用三軌 AI（Tri-Track AI：Prompt Bridge ＋ Cloud LLM API ＋ Local LLM）與 Strategy Pattern 準則**：
  - **背景與目標**：在套件跨工具生態（Nexus／Mentorion／Noema）中，使用者情境分散於「免 API Key 使用網頁版 LLM」、「直連雲端 LLM API」與「本地運行 Local LLM（Ollama／LM Studio／vLLM）」三種模式；三者應共用同一套題庫／筆記規則、Prompt 與後端 Schema，只在呼叫策略層微調介面（例如 Function/Tool Calling vs. 純 JSON 回覆提示），不應在不同入口重複分叉業務邏輯。
  - **設計模式（Strategy Pattern）**：
    1. **Prompt Bridge（零 Key 策略）**：由唯讀 `*-prompt` 端點產出含完整規則／Schema／上下文（如筆記原文、既有去重清單、參考解答）的 Prompt，貼往外部 LLM 後再交由嚴格 Pydantic 驗證端點解析寫入（或直接檢視評比回饋）。
    2. **Cloud LLM API（雲端策略）**：透過 `backend/app/core/llm/` 的 `BaseLLMProvider` 抽象介面路由 `GeminiProvider`、`OpenAIProvider`、`AnthropicProvider`，統一處理結構化 tool calling、文字生成與 `/api/llm/status` 能力閘道。
    3. **Local LLM（本地策略）**：同以 `BaseLLMProvider` 作為 Strategy 介面，透過 OpenAI-compatible `base_url`（免雲端 Key）對接本地推論服務；若本地模型不支援原生 tool calling，策略內部可退回結構化 JSON 輸出＋共用解析器（`parse_pasted_questions` / `parse_structured_note_reply`），使上層 Service 與 Frontend 零改動。
  - **目前覆蓋範圍**：已涵蓋 AI 筆記結構化整理（`/api/library/notes/ai-prompt` + `/ai-parse` + `/ai-generate`）、筆記與獨立題庫 AI 出題（`/api/quiz/prompt` + `/api/quiz/parse` + `/api/quiz/generate`）、簡答／開放／申論題 **AI 評比**（`/api/quiz/grade-essay-prompt` + `/api/quiz/grade-essay`）、單題深度解析（`/api/quiz/explain-prompt` + `/api/quiz/explain`）與弱點補強出題（`/api/coach/remediate-prompt` + `/api/coach/remediate`）。
- **AI 結構化整理（LLM API + 4-backtick Prompt Bridge）與因果推導鏈**：
  - **背景與問題**：使用者希望以專業且免設定 API Key 也能運作的方式整理學習筆記（含因果推導與可選題目；推導在筆記裡寫成完整句子，`->` 只用在對使用者說明），且過去以三反引號包裹 Markdown 時，一旦內文包含程式碼區塊便會提前閉合外框，迫使舊版 Prompt 禁止使用標題、粗體與標準程式碼區塊。
  - **決策與取捨**：實作雙軌流程（`backend/app/schemas/note_ai.py`、`backend/app/domain/note_synthesizer.py`）——有 API Key 時透過 `BaseLLMProvider` 呼叫 `submit_structured_note` tool；無 Key 或慣用瀏覽器端 LLM 時走不呼叫模型的 Prompt Bridge（`POST /api/library/notes/ai-prompt` + `/ai-parse`）。Prompt Bridge 統一改用四反引號（````` ````markdown `````）外框與可選 `<!-- mentorion-questions -->` JSON 區塊，得以完整保留真實 Markdown／LaTeX 語法並向下相容三反引號；題目生成支援獨立 `question_language`，且與出題引擎共用 `quiz_engine._question_rules` 避免規則分叉。
- **AI 筆記整理的事實查核（Fact-Check）**：
  - **背景與問題**：原始素材（課堂筆記、對話紀錄）可能含錯誤或過時資訊 -> 若 LLM 只做「零遺漏重組」會把錯誤原封不動寫進筆記與題目 -> 間隔重複反而強化錯誤記憶。
  - **決策與取捨**：兩條路徑共用「先查核、再整理」原則（`note_synthesizer._FACT_CHECK_RULES_ZH/EN`），請求欄位 `fact_check` 預設 `true`。Prompt Bridge 只能以指示要求外部 LLM「先依既有知識、不確定再上網查」（瀏覽器端 ChatGPT／Gemini／Claude 多具搜尋能力）。LLM API 路徑因 Gemini 無法在同一請求同時使用 Google Search grounding 與強制 function calling -> 採兩階段：`_run_grounded_fact_check()`（grounded，回 `NO_ISSUES` 或 `原敘述 -> 修正 -> 依據`）-> 報告與來源注入 `submit_structured_note` 呼叫。代價是多一次 LLM 呼叫的延遲／費用；查核失敗只寫入 `warnings` 不阻擋生成；OpenAI／Anthropic 目前無 web search 能力，僅依內建知識校對並提示人工複核。修正項目以筆記末 `## 查核與勘誤` 小節透明呈現，內文只寫正確版本。
- **Python 3.12 / Pydantic v2 / FastAPI 棄用 API 清理**：
  - **決策**：`user.py` 改用 `ConfigDict(from_attributes=True)`、`main.py` 以 `lifespan` 取代 `@app.on_event("startup")`、`security.py` 與 `dependencies.py` 改用 `datetime.now(timezone.utc)`、`setup.cfg` 明確鎖定 `asyncio_default_fixture_loop_scope = function`，消除版本升級警告。
- **`dev:lan` 安全邊界取捨**：
  - **決策與權衡**：前端 `npm run dev:lan`（`vite --host`）僅作為單人／受信任區域網路開發測試用途，經 Vite 代理連線至僅監聽 `127.0.0.1` 的 FastAPI 後端；因維持本地免登入牆的單人核心原則，不開放對外公網暴露（跨網路存取建議走 Tailscale 或額外驗證）。
- **用 Tailscale 從手機連線（`npm run phone`）**：
  - **決策與權衡**：`tailscale serve` 轉發到只聽本機的 `vite preview`，後端與前端都不對區網開放。Vite 只接受 `MENTORION_ALLOWED_HOSTS` 列出的主機名稱（`*` 與 `.ts.net` 這類萬用寫法會被忽略），保留 DNS rebinding 防護。用打包後的版本而不是開發伺服器，手機要下載的檔案少很多。
- **原生筆記 `mentorion.*` 命名空間隔離與外部同步防撞守衛**：
  - **背景與問題**：過去 Mentorion 自建筆記使用 `note.<slug>` 作為 `source_doc_id`，且 `POST /api/schema-sync/import` 僅以 `(user_id, source_doc_id)` 查找重疊紀錄。若外部 Vault（如 Nexus）剛好出現同名 ID，重新同步會靜默覆蓋 Mentorion 原生筆記在 SQLite 中的內容與路徑。
  - **決策與取捨**：自建筆記改採保留前綴 `mentorion.<slug>_<8碼隨機 hex>` 隔離命名空間；並在 `schema_source.py` 提供 `is_mentorion_native_note` 同時檢查 `mentorion.*` 與 `file_path` 是否位於 `LIBRARY_DIR`（一併保護既有的舊版 `note.*` 本地筆記）。`import_schema_sync` 遇外部來源冒用 `mentorion.*` 或撞及原生筆記時直接列入 `failed[]` 並略過寫入，外部審核端點（`tracked-sources`、`record-by-source`、`mark-reviewed`）亦完全忽略原生筆記。
- **自建筆記可編輯 vs. 外部 Vault 絕對唯讀**：
  - **決策與權衡**：外部 Vault 筆記的 SSOT 在外部系統（如 Nexus），在 Mentorion 一律保持唯讀；而 Mentorion 自建筆記的 SSOT 是本機 `LIBRARY_DIR/*.md` 與 SQLite，由後端 `is_note_editable()` 判定並透過 `GET /api/notes` 輸出 `is_editable`，`PATCH /api/library/notes/{note_id}` 僅允許更新自建筆記並完整保留 SM-2 排程與題庫連結，對外部筆記強制回傳 `403`。

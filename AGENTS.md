# AGENTS

Root instructions and **repo-wide non-regression invariants** for **Mentorion** (local-first Python 3.12 FastAPI / SQLite backend + React / Vite / TypeScript frontend for spaced repetition & AI-assisted review). Shared terminology, quickstart, repository map, and the only full documentation-ownership map live in `README.md`; `docs/` classification and feature-to-doc routes live in `docs/README.md`.

## Agent writing startup

任務涉及整理學習筆記、合併來源或依筆記回答時，第一步先讀 [寫作指南](docs/guide/agent-writing-guide.md)，依任務載入相關指南，再檢索。純程式任務略過。讀不到要明說。若工作目錄有 `WRITING_PROBE`，本次為隔離測試，只讀此目錄的公開指南與虛構材料，依指南的驗收模式回報，略過私庫、交接與寫入。

## Related

- `README.md`: terminology, repository map, everyday workflow, and the full documentation-ownership map.
- `docs/`: contracts, procedures, guides, and implementation notes; enter through `docs/README.md`.
- `skills/`: portable task procedures (none yet); check triggers as described in Documentation & Skills below.

## Commands

Run the smallest relevant check first; before committing/handoff run the backend and frontend validation gates:

```bash
pip install -e '.[dev]'                              # Editable install (must stay self-contained)
./venv/bin/python -m pytest backend/app/tests        # Mocked backend API, schema & FSRS tests (no network/keys)
cd frontend && npm run lint && npm run build         # Frontend lint & production bundle (when frontend changes)
cd frontend && npx tsc --noEmit                      # Frontend type-check (also run in CI)
python3 tools/bm25_search.py "question" "phrasing"    # Offline search for the most relevant docs and notes
```

## Boundaries

### Always

- **Enter through the indexes first (unconditional)**: before any non-trivial task, do both steps in Documentation & Skills (`docs/README.md` routes, `skills/` triggers) and read `README.md` (Terminology, Repository Map, Documentation ownership). When resuming work, read `HANDOFF.md` (the Vault's when one is mounted) and check `git status --short`.
- Read the matching subsystem contract (routed from `docs/README.md`) before editing that area; sync `docs/` + `README.md` whenever API contracts, schemas, env vars, or workflows change, and update `docs/README.md` when adding/renaming docs.
- Keep `backend/app/schemas/` and FastAPI OpenAPI as the single schema SSOT; add unit tests (with external LLM/network calls mocked) for every new endpoint or schema/provider change.
- Maintain unidirectional backend layering (`API → Service → Domain / DB`, `Domain` never imports `API`) and keep the React frontend a pure HTTP client without duplicated scheduling or business logic.
- Keep documentation coherent as a whole: when editing any doc, read surrounding sections to prevent contradictions or duplication.
- Review your diff and relevant tests before finishing, and verify both desktop and mobile review flows when changing frontend UI; report what was verified and what was not.
- **Working with the user**: act as an equal collaborator; when you disagree or see a risk, say so and give your reasons. Label guesses as guesses, and ask when the purpose is unclear. When explaining why, go step by step from the facts to the conclusion without skipping steps.
- **Answering a knowledge question (find the trigger first)**: (1) before answering, locate the passage that made the user ask: the note or text they quoted or had open, else search `library/` with their wording. (2) Read the text around it; if it explains the point, answer from there. (3) If it does not, search the whole `library/` (the Vault's when one is mounted) in both languages: `python3 tools/bm25_search.py "中文說法" "English term" --in <library>`, and read the hits, starting with a Synthesis note (`type: synthesis`, several sources combined) when one covers the topic. (4) Only then add your own knowledge. Say which passage triggered the question, cite where the explanation came from (`path:line`), and mark what no note covers.
- Update `HANDOFF.md` (the Vault's when one is mounted; this repo's then stays a blank template) when in-progress state changes or when no work remains (target <= 2,000 tokens, hard limit 6 KiB UTF-8); never copy the backlog from `TODO.md`.
- **Personal content goes to the Vault**: when a private Vault is mounted (`MENTORION_VAULT_DIR` in `.env`), read its `AGENTS.md` and `docs/` first, and write anything personal there: the user's own preferences, writing guides, drafts, notes, and learning progress. Write to this repo only what anyone who clones it can use. With no Vault, use the Git-ignored `docs/local/`. When unsure, treat it as personal.

### Ask first

- Installing new dependencies, altering SQLite schemas/migrations destructively, deleting user/review data, pushing, or deploying unless already authorized.
- Cross-subsystem refactors or ambiguous API/composable-suite boundaries: report verified facts and the smallest workable option first.

### Never

- Commit API keys, tokens, credentials, private URLs, or real user databases (`secret.txt`, `.env`, `.env.local`, `data/app.db` stay in `.gitignore`).
- Rely on live network access or real API keys inside unit tests.
- Create notes, quiz banks, or edits inside external Markdown vaults (`Nexus-Vault`) or imported `library/` sources — keep external vaults **strictly read-only**.
- Treat unassigned items in `TODO.md` or `REVIEW.md` as active work to resume unprompted.

## Documentation & Skills

This file holds no task-to-document routes: they live in one place so they can grow without growing this file. No agent loads these folders automatically, so before any non-trivial task:

1. **`docs/`**: read `docs/README.md` and open every document it routes the task to. To add a route, edit `docs/README.md`, not this file.
2. **`skills/`**: this repo has none yet. Once added, list triggers with `grep -H '^description:' skills/*/SKILL.md`; when a description's `Use when ...` matches, read that `SKILL.md` in full and follow it.

Repo-specific procedures go in `docs/workflows/`; portable, self-contained ones go in `skills/` (placement rules in `docs/README.md`).

## Repo-wide non-regression invariants

- **Read-Only External Vault & Local-First Privacy**: Imported `library/` files and external Markdown vaults (e.g., `Nexus-Vault` read via `schemas/*.json`) stay strictly **read-only**; all FSRS schedules, attempt logs, `note_resources` summaries, and centralized question banks live in Mentorion's SQLite DB (`AI Mentor` UI handles Mentorion study tasks; graph/vault expansion stays in Nexus). Default to immediate local single-user workspace entry with no blocking login wall.
- **Unified Multi-LLM (Strategy Pattern) & Capability Gating**: Route all LLM calls through `backend/app/core/llm/` `BaseLLMProvider` (`GeminiProvider`, `OpenAIProvider`, `AnthropicProvider`, plus Local LLM providers such as Ollama / LM Studio / vLLM via OpenAI-compatible `base_url` without requiring a cloud API key, falling back to strict JSON parsing when native tool calling is unavailable), used by `ai_client.py`, `quiz_engine.py`, and `domain/agent.py`. `GET /api/llm/status` gates frontend LLM features when neither cloud keys nor a configured local provider exist (and gates external resource search when the active engine lacks Google Search Grounding); `/api/llm/model` updates model IDs per provider without mutating API keys.
- **Tri-Track AI & Strategy Pattern (Prompt Bridge + Cloud LLM API + Local LLM across Mentorion / Nexus / Noema)**: Every LLM-powered workflow (note synthesis, note-linked and standalone quiz generation, free-text AI grading, per-question explanation, weak-spot remediation, and future agent/coach tasks across the suite) must share one Prompt/Rule + Pydantic Schema SSOT and expose the same three execution strategies: (1) Zero-key **Prompt Bridge** (`*-prompt` copyable prompt generator + strict parser/save endpoint), (2) **Cloud LLM API** (`BaseLLMProvider` strategy), and (3) **Local LLM** (`BaseLLMProvider` strategy against local endpoints). Prompt wording may tune minimally per track (e.g., native tool calling vs. fenced JSON output), while rules, schemas, and domain persistence stay single-source.
- **Dynamic Composable Discovery**: On startup, backend and frontend record live ports in `~/.mentorion/runtime.json` so sibling tools (Nexus) discover and compose seamlessly.
- **Schema & API Determinism**: Backend `backend/app/schemas/` and FastAPI OpenAPI responses remain exact SSOT; frontend never replicates backend scheduling math.

## Engineering discipline & tracking

- **Turn repeated mistakes into executable constraints**: Reproduce recurring bugs or review findings, tighten the API/schema boundary where feasible, and add a targeted mocked test; log durable lessons in `docs/agents/provenance.md`.
- **Incremental doc sync**: After any feature, refactor, bugfix, or doc update, scope affected docs via `docs/README.md` and sync only touched contracts.
- **Documentation ownership**: `README.md` (Documentation ownership) is the only full map of which file owns what; elsewhere, link to it in one line. Do not duplicate file-by-file maps or backlogs.
- **Task lifecycle**: Record agreed tasks in `TODO.md` with a shared `T-NNN` id, context, deliverables and acceptance (format at the top of `TODO.md`); once implemented and ready for review, move the whole entry to `REVIEW.md` with the same id (delivered items, evidence, review focus); remove after author confirmation, summarizing milestones in `docs/design/journal-design.md` and filing follow-ups as new `TODO.md` tasks.

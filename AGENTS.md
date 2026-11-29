# AGENTS

Root instructions and **repo-wide non-regression invariants** for **Mentorion** (local-first FastAPI / SQLite backend + React / Vite frontend for spaced repetition & AI-assisted review). Check `README.md` for quickstart and `docs/doc-map.md` for incremental document routing.

## Commands

Run the smallest relevant check first; before committing/handoff run the backend and frontend validation gates:

```bash
pip install -e '.[dev]'                              # Editable install (must stay self-contained)
./venv/bin/python -m pytest backend/app/tests        # Mocked backend API, schema & SM-2 tests (no network/keys)
cd frontend && npm run lint && npm run build         # Frontend lint & production bundle (when frontend changes)
```

## Boundaries

### Always

- Inspect `docs/doc-map.md` before editing to locate the minimal set of specs/docs to read and keep synchronized; sync `docs/` + `README.md` whenever API contracts, schemas, env vars, or workflows change, and keep `docs/doc-map.md` current when adding/renaming docs.
- Keep `backend/app/schemas/` and FastAPI OpenAPI as the single schema SSOT; add unit tests (with external LLM/network calls mocked) for every new endpoint or schema/provider change.
- Maintain unidirectional backend layering (`API → Service → Domain / DB`, `Domain` never imports `API`) and keep the React frontend a pure HTTP client without duplicated scheduling or business logic.
- Verify both desktop and mobile review flows when changing frontend UI.

### Ask first

- Installing new dependencies, altering SQLite schemas/migrations destructively, deleting user/review data, pushing, or deploying unless already authorized.
- Cross-subsystem refactors or ambiguous API/composable-suite boundaries: report verified facts and the smallest workable option first.

### Never

- Commit API keys, tokens, credentials, private URLs, or real user databases.
- Rely on live network access or real API keys inside unit tests.
- Create notes, quiz banks, or edits inside external Markdown vaults (`Nexus-Vault`) or imported `library/` sources — keep external vaults **strictly read-only**.
- Treat unassigned items in `TODO.md` as active work to resume unprompted.

## On-demand subsystem contracts

Delegate detailed API specs, AI provider integration, review UX, and doc-sync indexing to `docs/` so this root file stays concise:

| Subsystem | Scope | Contract |
| --- | --- | --- |
| Architecture & Boundaries | System layers, composable suite discovery (`~/.mentorion/runtime.json`) | `docs/architecture.md`, `docs/collaboration.md` |
| Backend API & Schemas | FastAPI OpenAPI contracts, data models & custom JSON schemas | `docs/api.md`, `docs/custom-schema-guide.md`, `schemas/*.json` |
| AI Mentor & LLM Providers | `BaseLLMProvider`, `/api/llm/status` gating, `/api/llm/model` & quiz schemas | `docs/llm-api-guide.md`, `backend/app/schemas/quiz.py` |
| Review & Scheduling UX | SM-2 backend scheduling, Review Mode & Calendar / Review Journal | `docs/review-mode.md`, `docs/review-journal.md` |
| Agent Engineering & Docs | Guardrails, provenance, evals, dev notes & incremental doc sync map | `docs/agents/` (`guardrails.md`, `provenance.md`, `evals.md`, `workflows.md`), `docs/doc-map.md`, `docs/dev-notes.md` |

## Repo-wide non-regression invariants

- **Read-Only External Vault & Local-First Privacy**: Imported `library/` files and external Markdown vaults (e.g., `Nexus-Vault` read via `schemas/*.json`) stay strictly **read-only**; all SM-2 schedules, attempt logs, `note_resources` summaries, and centralized question banks live in Mentorion's SQLite DB (`AI Mentor` UI handles Mentorion study tasks; graph/vault expansion stays in Nexus). Default to immediate local single-user workspace entry with no blocking login wall.
- **Unified Multi-LLM & Capability Gating**: Route all LLM calls through `backend/app/core/llm/` `BaseLLMProvider` (`GeminiProvider`, `OpenAIProvider`, `AnthropicProvider`), used by `ai_client.py`, `quiz_engine.py`, and `domain/agent.py`. `GET /api/llm/status` gates frontend LLM features when no keys exist (and gates external resource search when the active engine lacks Google Search Grounding); `/api/llm/model` updates model IDs per provider without mutating API keys.
- **Dynamic Composable Discovery**: On startup, backend and frontend record live ports in `~/.mentorion/runtime.json` so sibling tools (Nexus) discover and compose seamlessly.
- **Schema & API Determinism**: Backend `backend/app/schemas/` and FastAPI OpenAPI responses remain exact SSOT; frontend never replicates backend scheduling math.

## Engineering discipline & tracking

- **Incremental doc sync (`docs/doc-map.md`)**: After any feature, refactor, bugfix, or doc update, scope affected docs via `docs/doc-map.md` (CLI/outputs/pipelines/layout/filenames) and sync only touched contracts incrementally across turns; update `docs/doc-map.md` whenever doc roles change.
- **Documentation & task ownership**: Maintain role boundaries across `AGENTS.md`, `README.md` (quickstart & endpoints), `docs/doc-map.md`, `docs/`, and `TODO.md` (remove or move completed tasks to `docs/decisions` once verified).

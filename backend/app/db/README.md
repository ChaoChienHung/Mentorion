# Storage

## Folder Structure

```bash
db/
├─ __init__.py
├─ base.py                     # Abstract interface
├─ models.py
├─ README.md
└─ session.py
```

## Question bank tables

- `questions`: one row per question; `payload` holds the validated `QuizQuestionItem` body (`schemas/quiz.py`), with `type`, `prompt`, `category`, `difficulty`, `source` as columns for filtering.
- `note_questions(note_id, question_id, position)`: the only place note links live; the lowest `position` is the owner note. `Note.question_ids` is a read-only property derived from it. The legacy `notes.question_ids` column is unused and stays (as `Note.legacy_question_ids`) only because existing databases declare it `NOT NULL`.

## Adaptive question mix

- `quiz_mix_settings`: one row per user with the last checkbox state (`enabled`) and the percentages per mastery level (`levels` is `NULL` while they equal the defaults); contract in `docs/api.md`.

## Note highlights

- `note_highlights(note_id, id, quote, prefix, suffix, color, created_at)`: text a reader marked in a note, kept apart from the note and deleted with it; contract in `docs/api.md`.

## Offline sync

- `sync_batches(id, user_id, applied_at, result)`: batches of offline work already applied, so a resend changes nothing; contract in `docs/specs/phone-access-spec.md` (§6).

## Quick notes

- `quick_notes`: loose Markdown notes per user. Unrelated to the study `notes` table and never scheduled; contract in `docs/api.md`.

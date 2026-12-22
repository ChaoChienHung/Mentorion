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
- `note_questions(note_id, question_id, position)`: the only place note links live; the lowest `position` is the owner note. `Note.question_ids` is a read-only property derived from it. The legacy `notes.question_ids` column is kept (as `Note.legacy_question_ids`) only for the one-time `questions.json` import in `domain/question_bank.py`.

## Quick notes

- `quick_notes`: loose Markdown notes per user. Unrelated to the study `notes` table and never scheduled; contract in `docs/api.md`.

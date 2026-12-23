# Custom Schema Guide (`Mentorion/schemas/`)

Mentorion decouples spaced repetition from any single note-taking app by reading external Markdown folders through **file-driven Schema definitions** stored in `Mentorion/schemas/*.json`.

Instead of configuring cryptic field names in the UI, each folder path is paired with a named schema from `Mentorion/schemas/`.

---

## Built-In Schemas

- `nexus.json` — Matches Nexus Document Bundles (any `index.md` folder, YAML frontmatter `id`/`title`/`summary`/`tags`/`review`, tag list `data/ontology/tags.json`, optional sibling `questions.json`).
- `obsidian.json` — Matches Obsidian vaults (`*.md`, frontmatter `title`/`description`/`status`, H1 fallback).
- `plain-markdown.json` — Matches any plain Markdown folder with or without frontmatter.

---

## Creating a Custom Schema

1. Add a new JSON file under `Mentorion/schemas/<your-schema>.json`:

```json
{
  "name": "course-notes",
  "label": "University Course Notes",
  "description": "Lecture notes with custom frontmatter keys.",
  "filename_pattern": "*.md",
  "id_field": "uid",
  "title_field": "lecture_title",
  "summary_field": "tldr",
  "tags_field": "topics",
  "review_field": "studied",
  "fresh_values": ["no", "false", ""],
  "reviewed_values": ["yes", "true", "done"],
  "questions_sidecar": "{stem}.questions.json"
}
```

2. Field resolution rules:
   - **`id_field`**: Reads that YAML frontmatter key first; falls back to a slugified ID derived from the folder/file name.
   - **`title_field`**: Reads that YAML frontmatter key first; falls back to the first `# H1` Markdown heading, then filename.
   - **`tags_field`**: YAML frontmatter key holding 1–3 tags (dash list, `[a, b]` or `a, b`); the first is the main tag. Notes without it keep the tags they already have in Mentorion. Folder names are never used.
   - **`tags_file`** (optional, default `data/ontology/tags.json`): the source's tag list, `{"tags": [{"id", "labels", "description"}]}`, searched in the source folder and its parents. When present, only listed tags are accepted.
   - **`review_field`**: Matches against `reviewed_values` (`reviewed`) or defaults to `fresh`.
   - **`filename_pattern`**: Glob pattern such as `index.md` (bundle folders) or `*.md` (flat/nested files).

3. Reload Mentorion's **Schema Source** tab — your new schema appears automatically in the Schema dropdown.

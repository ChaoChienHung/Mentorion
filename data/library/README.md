# Mentorion Vault Library (`data/library/`)

This directory stores demo wiki bundles (the matching sample questions in `data/questions.json` are reference data only; Mentorion does not load them), as well as native Markdown notes created directly inside Mentorion (`+ New Note` / `POST /api/library/notes`). When `MENTORION_VAULT_DIR` is set (for example to `../Mentorion-Vault`), Mentorion reads and writes `<VAULT_DIR>/library/` instead.

- Every native note is stored as a plain-text `<slug>.md` file with YAML frontmatter (`id`, `title`, `category`, `created`, `updated`).
- External vaults (such as `Nexus-Vault`) imported via `Import Notes` remain **strictly read-only** in their original paths and are never duplicated here.

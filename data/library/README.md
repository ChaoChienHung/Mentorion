# Mentorion Vault Library (`data/library/`)

This directory stores demo wiki bundles, as well as native Markdown notes created directly inside Mentorion (`+ New Note` / `POST /api/library/notes`). When `MENTORION_VAULT_DIR` is set (for example to `../Mentorion-Vault`), Mentorion reads and writes `<VAULT_DIR>/library/` instead.

- Every native note is a plain-text `<slug>/index.md` with its pictures in `<slug>/img/`; notes written before 2026-12-28 may still be flat `<slug>.md` files. It starts with YAML frontmatter (`id`, `title`, `tags`, `created`, `updated`).
- External vaults (such as `Nexus-Vault`) imported via `Import Notes` remain **strictly read-only** in their original paths and are never duplicated here.

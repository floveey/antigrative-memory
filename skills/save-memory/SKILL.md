---
name: save-memory
description: Summarize the current session's progress, modified formal files, durable decisions, and next steps into .ai-memory/ using absolute dates and file path pointers without duplicating formal prose.
---

# Save Session Memory

When invoked via `/save-memory` or when the user asks to save progress:

1. Review actual formal files modified outside `.ai-memory/` (code, proposals, papers, patents, diagrams), verified outcomes, unresolved issues, and key decisions.
2. Call `memory_write` (`project_dir: "<workspace>"`, `target: "handoff"`, `mode: "overwrite"`) with a concise summary (<= 25 lines):
   - Absolute date (`YYYY-MM-DD`)
   - Completed work (with exact workspace-relative file paths)
   - Unresolved issues / pending sections or data
   - Recommended first step for the next session
3. Call `memory_write` (`project_dir: "<workspace>"`, `target: "archive"`, `mode: "append"`) with a 1–2 line entry prefixed with `YYYY-MM-DD`.
4. If durable rationale, terminology conventions, constraints, or pitfalls emerged:
   - Read the existing topic file via `memory_read` first (check `INDEX.md`) and **update in place** rather than creating duplicate topic files.
   - Store **only concise meta-notes with file path pointers** (never paste long formal prose, patent drafts, or full code) via `memory_write` (`target: "topic"`), and keep `INDEX.md` (`target: "index"`, <= 120 lines / <= 12 KB) in sync.
5. Briefly report which memory files were updated.

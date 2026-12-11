# Antigrative Memory Protocol (Project-Only)

## 1. Strict Separation: Formal Deliverables vs. Memory Notes
- **Formal workspace files** (code, technical proposals, academic papers, patents, diagrams, and all deliverables **outside `.ai-memory/`**) are the **sole source of truth**.
- **Memory files** (strictly inside `<project>/.ai-memory/`) are auxiliary navigation and meta-notes (handoff status, module index, decision rationale, pitfalls). Never write memory outside the active workspace.
- **Anti-hallucination rules**:
  - Always verify facts, implementations, and claims against formal workspace files on disk before editing or citing them.
  - Store **decision rationale, constraints, pitfalls, and exact relative file path pointers** (e.g., `src/auth.ts`) — never copy long formal prose, patent drafts, or volatile implementation details.
  - Always use **absolute dates (`YYYY-MM-DD`)**; never write relative dates like "yesterday", "last time", or "recently".
  - Maintain **one topic file per domain/module** (`topics/<slug>.md`) and update it in place rather than spawning duplicate files (`auth-v2.md`, `auth-fix.md`); keep total topics lean (ideally <= 15).
  - If memory contradicts formal workspace files, trust the formal files and update or delete the stale memory entry.

## 2. Progressive Disclosure (Minimal Context)
- Session startup automatically injects `.ai-memory/HANDOFF.md`, `.ai-memory/INDEX.md` (with update dates), unsaved crash checkpoints, and zero-token staleness/maintenance alerts.
- Only read `topics/*.md` via `memory_read` or query via `memory_search` when directly relevant to the current task. Never bulk-read `.ai-memory/`.

## 3. Lightweight Updates on Milestone Completion (Option A)
- After completing a meaningful milestone (feature, bug fix, key document/proposal/patent revision — skip pure Q&A or trivial edits), make **one lightweight `memory_write` call** (`target: "handoff"`, passing `project_dir`, strictly <= 25 lines):
  - Absolute date (`YYYY-MM-DD`), completed work with exact formal file paths, open issues, and recommended next step.
- Do **not** auto-write `archive/`, `topics/`, or `INDEX.md` on routine turns. Update those only when a durable architectural decision/pitfall emerges, or when the user invokes `/save-memory`, `/dream`, or `/audit-memory`.
- If session startup shows a `Memory Maintenance Suggested` alert, briefly inform the user they can run `/dream` to consolidate in a background `flash` subagent.
- Never store raw secrets, tokens, or passwords.

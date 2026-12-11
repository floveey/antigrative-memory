---
name: dream
description: Periodically consolidate project memory (.ai-memory/) asynchronously in a lightweight background flash subagent: snapshots current memory for rollback, harvests missed decisions from pre-washed session transcripts, verifies stale file references against disk, resolves conflicts, and compacts INDEX.md.
---

# Dream: Background Project Memory Consolidation

When invoked via `/dream` or when the user approves a `Memory Maintenance Suggested` notice:

1. Call `memory_dream_prep` (`project_dir: "<workspace>"`, `create_snapshot: true`) in the current turn.
   - This creates a rollback snapshot at `.ai-memory/.backup/latest/`, runs a zero-token health check (missing/modified file references, `INDEX.md` size), and returns a pre-washed digest of recent session transcripts (excluding noisy raw tool outputs and thinking).
2. Delegate the semantic consolidation to a background subagent using `invoke_subagent`:
   - `TypeName`: `"self"`
   - `Model`: `"flash"` (keeps main conversation context clean and minimizes token cost)
   - `Role`: `"Memory Consolidator"`
   - Pass in `Prompt`:
     - Exact `project_dir`
     - The `health` summary and `digest` returned by `memory_dream_prep`
     - Strict instructions:
       1. Read `INDEX.md`, `HANDOFF.md`, and any flagged `topics/*.md` via `memory_read`.
       2. For every missing or modified file flagged in `health.staleTopics`, inspect the actual workspace file on disk before changing memory.
       3. Harvest any unrecorded durable decisions, constraints, or pitfalls from the pre-washed transcript digest; skip one-off chatter or already-recorded items.
       4. Update `topics/*.md` **in place** using absolute dates (`YYYY-MM-DD`) and concise rationale + file path pointers (never paste formal prose or full code). If a note cannot be verified against disk, mark it `[Needs Verification]` rather than silently deleting or guessing.
       5. Merge duplicate topics, delete confirmed obsolete files via `memory_delete`, and keep `INDEX.md` compact (<= 120 lines / <= 12 KB) matching `topics/`.
       6. Refresh `HANDOFF.md` (<= 25 lines) only if newer completed work was found in the digest.
       7. Call `memory_dream_prep` with `project_dir` and `mark_done: true` when finished, and return a short bulleted change summary.
3. Let the user know consolidation is running in a background `flash` subagent (and that the pre-dream snapshot is saved at `.ai-memory/.backup/latest/` for instant rollback), then wait for the subagent's report and relay the concise summary.

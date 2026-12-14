---
name: save-memory
description: 保存当前会话进度到项目 .ai-memory/：更新交接单 HANDOFF.md、月度归档及专题笔记，只记绝对日期、决策理由与文件路径指针，不抄正式正文。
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

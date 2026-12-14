---
name: audit-memory
description: 审计清理项目记忆（/audit-memory）：通过确定性路径/过期体检对照工作区真实文件，删除失效条目、替换相对时间并防止记忆漂移。
---

# Audit Project Memory

When invoked via `/audit-memory` or when the user asks for a memory audit:

1. Call `memory_health` (`project_dir: "<workspace>"`) and `memory_list` (`project_dir: "<workspace>"`) to identify topics referencing missing or recently modified workspace files, plus `INDEX.md` size.
2. Read `INDEX.md` and inspect flagged or relevant files under `topics/` via `memory_read`.
3. Cross-check entries against the real formal workspace files outside `.ai-memory/`:
   - Remove entries referencing deleted files, outdated configs, abandoned drafts, or one-off debugging noise.
   - Replace any relative time phrases ("yesterday", "recently") with absolute dates (`YYYY-MM-DD`).
   - Strip out any accidental long formal prose or full code blocks; replace them with concise rationale + workspace-relative file path pointers.
   - Update superseded decisions in place (or mark uncertain items `[Needs Verification]` instead of guessing).
   - Merge duplicate topics so each module/domain has a single file.
4. Apply changes via `memory_write`, remove obsolete files via `memory_delete`, and ensure `INDEX.md` matches the exact files under `topics/` (<= 120 lines / <= 12 KB).
5. Summarize what was verified, updated, merged, or deleted.

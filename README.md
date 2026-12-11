# Antigrative Memory

**English** | **[简体中文](./README.zh-CN.md)**

Zero-dependency **project-level memory** plugin built natively for **Google Antigravity** (Desktop App, IDE, and CLI). Strictly workspace-contained inside `<project>/.ai-memory/` — never writes global state outside your workspace and never conflicts with your global `AGENTS.md`.

- **Zero dependencies & workspace-contained**: Pure Node.js (ESM), no background daemon, no open ports, no external API keys, and zero writes outside `<project>/.ai-memory/`.
- **Constant context budget**: `SessionStart` injects only `.ai-memory/HANDOFF.md`, `.ai-memory/INDEX.md` (with update dates), unsaved crash checkpoints, and zero-token staleness alerts — hard-capped at **200 lines / 25 KB** (whichever comes first, whole-line truncation, matching Claude Code's `MEMORY.md` ceiling).
- **Anti-drift & weighted local search**: Local stdio MCP server with category-weighted (`topics/` > `HANDOFF`/`INDEX` > `archive/`) + recency-weighted English/CJK search, automatic secret redaction, and zero-token path/staleness checks (`memory_health`).
- **Background `/dream` consolidation**: `SessionStart` / `Stop` / `PostToolUse` hooks record session `transcriptPath` references at 0 tokens; `/dream` snapshots `.ai-memory/.backup/latest/`, pre-washes ~90% of noisy tool outputs out of `transcript.jsonl`, and delegates consolidation to an independent `flash` subagent.
- **Lightweight milestone handoff**: After meaningful milestones, updates `HANDOFF.md` in 1 call; `topics/` and `archive/` update on demand or via `/save-memory` and `/dream`.

## Install

### Option 1: Antigravity CLI
```bash
agy plugin install https://github.com/floveey/antigrative-memory
```

### Option 2: Manual Install (Windows / macOS / Linux)
Copy this folder to:
- **Global install (applies per workspace)**: `~/.gemini/config/plugins/antigrative-memory`
- **Single workspace**: `<project>/.agents/plugins/antigrative-memory`

Restart Antigravity and verify **Antigrative Memory** is enabled under **Customizations > Installed**.

## Slash Commands

- `/save-memory` — Summarize current session progress into `HANDOFF.md`, append to `archive/YYYY-MM.md`, and update relevant `topics/*.md` in place.
- `/dream` — Snapshot `.ai-memory/`, pre-wash recent session transcripts, and run background consolidation in a `flash` subagent (harvest missed decisions, verify stale paths, resolve conflicts, compact `INDEX.md`).
- `/audit-memory` — Run deterministic `memory_health` checks and manually audit `.ai-memory/` against real files on disk.

## Storage Location

- All memory lives strictly inside `<project>/.ai-memory/`:
  - `HANDOFF.md` — Latest handoff summary (<= 25 lines)
  - `INDEX.md` — Compact topic index
  - `topics/<slug>.md` — Module/domain rationale and pointers (one file per domain, updated in place)
  - `archive/YYYY-MM.md` — Dated milestone log
  - `.checkpoint.json` / `.state.json` / `.backup/latest/` — Crash recovery, session tracking, and pre-dream rollback snapshot

## Development & Tests

```bash
npm test
agy plugin validate --strict .
```

# Antigrative Memory

**English** | **[简体中文](./README.zh-CN.md)**

Zero-dependency **project-level memory** plugin built natively for **Google Antigravity** (Desktop App, IDE, and CLI). Strictly workspace-contained inside `<project>/.ai-memory/` — never writes global state outside your workspace and never conflicts with your global `AGENTS.md`.

## Key Features

- **Zero dependencies & workspace-contained**: Pure Node.js (ESM), no background daemon, no open ports, no external API keys, and zero writes outside `<project>/.ai-memory/`. Read-only browsing never creates `.ai-memory/` in untouched repos.
- **Constant context budget**: `SessionStart` injects only `.ai-memory/HANDOFF.md`, `.ai-memory/INDEX.md` (with update dates), unsaved crash checkpoints, and zero-token staleness alerts — hard-capped at **200 lines / 25 KB** (whichever comes first, whole-line truncation, matching Claude Code's `MEMORY.md` ceiling, while prioritizing handoff and alerts).
- **Anti-drift & weighted local search**: Local stdio MCP server with category-weighted (`topics/` > `HANDOFF`/`INDEX` > `archive/`) + recency-weighted English/CJK search, automatic secret redaction, and zero-token path/staleness checks (`memory_health`).
- **Background `/dream` consolidation**: Hooks track top-level session `transcriptPath` references at 0 tokens (skipping child subagents to prevent recursive loops). `/dream` snapshots `.ai-memory/.backup/latest/`, pre-washes ~90% of noisy tool outputs out of `transcript.jsonl`, and delegates consolidation to an independent `flash` subagent.
- **Lightweight milestone handoff**: After meaningful milestones, updates `HANDOFF.md` in 1 call; `topics/` and `archive/` update on demand or via `/save-memory` and `/dream`.

## Install

### Option 1: Antigravity CLI
```bash
agy plugin install https://github.com/floveey/antigrative-memory
```

### Option 2: Manual Install (Windows / macOS / Linux)
Copy this folder to:
- **Global install (recommended, isolated per workspace)**: `~/.gemini/config/plugins/antigrative-memory`
- **Single workspace**: `<project>/.agents/plugins/antigrative-memory`

Restart Antigravity and verify **Antigrative Memory** is enabled under **Customizations > Installed**. No per-project setup is needed afterward.

## Usage Guide

### 1. New Projects (Starting from Scratch)
- **Start working immediately**: Merely opening a folder to read code will not create `.ai-memory/`. Once you edit files, `PostToolUse` tracks modified paths and milestone completions automatically refresh `HANDOFF.md`.
- **Capture durable decisions**: After settling architecture choices, module boundaries, or environment gotchas, run `/save-memory` to store rationale and file path pointers in `topics/<slug>.md` and sync `INDEX.md`.
- **Git recommendation**: Add `.ai-memory/` to `.gitignore` for public repositories; for private projects or cross-machine sync, you can commit `.ai-memory/` alongside your code.

### 2. Existing Projects (Onboarding a Repo Mid-Way)
- **Run a 30-second cold-start pass**: On your first session in an existing project, ask the agent:
  > "Briefly survey this project's structure, core modules, and key configs, then run `/save-memory` to initialize `.ai-memory/` with concise rationale and file path pointers (no copied source code or long prose)."
- **Subsequent sessions**: `SessionStart` automatically injects `HANDOFF.md` and `INDEX.md` so new sessions resume immediately without repeating project background.
- **Manual code edits**: If you edit or delete workspace files outside the agent, the zero-token health check detects modified/missing references on the next session start and suggests running `/dream`.

### 3. Day-to-Day Rhythm & Slash Commands
- **Routine work**: Hands-off (`HANDOFF.md` refreshes after milestones; `.checkpoint.json` protects against abrupt closes).
- **`/save-memory`**: Run after major decisions or phase wrap-ups to update `HANDOFF.md`, append a dated entry to `archive/YYYY-MM.md`, and update relevant `topics/*.md` in place.
- **`/dream`**: Run when `Memory Maintenance Suggested` appears or after big refactors. Snapshots `.ai-memory/.backup/latest/`, pre-washes recent transcripts, and consolidates asynchronously in a background `flash` subagent without cluttering your main context.
- **`/audit-memory`**: Run deterministic `memory_health` checks and manually audit `.ai-memory/` against real files on disk in the current session.

## Storage Structure & Core Files

All memory lives strictly inside `<project>/.ai-memory/`. Formal workspace deliverables outside `.ai-memory/` remain the sole source of truth:

| File / Directory | Role | Update Pattern |
| :--- | :--- | :--- |
| `HANDOFF.md` | **Short-term handoff**: recent work, exact file paths, open issues, next step (<= 25 lines) | Overwritten after milestones or `/save-memory` |
| `INDEX.md` | **Long-term topic map**: one-line directory of `topics/*.md` for fast session orientation (<= 120 lines recommended) | Updated when topics are added, merged, or removed |
| `topics/<slug>.md` | **Module/domain notes**: design rationale, constraints, pitfalls, and workspace-relative file pointers (one file per domain) | Updated in place |
| `archive/YYYY-MM.md` | **Monthly milestone log**: 1–2 line entries with absolute dates (`YYYY-MM-DD`) | Appended monthly |
| `.checkpoint.json` / `.state.json` | Crash recovery modified-file list and top-level session `transcriptPath` index | Maintained by hooks at 0 tokens |
| `.backup/latest/` | Full Markdown snapshot taken right before the latest `/dream` run for instant rollback | Overwritten before each `/dream` |

## Privacy & Safety

- 100% local storage and retrieval — no external memory service and no network upload.
- Automatic secret redaction (`[REDACTED]`) for common API keys, tokens, Bearer headers, and PEM private keys on both `memory_write` and transcript pre-washing.
- If your global `AGENTS.md` enforces pre-approval and `.bak` backups on all file edits, consider adding a narrow exemption scoped strictly to `<workspace>/.ai-memory/` for smooth memory updates.

## Development & Tests

```bash
npm test
agy plugin validate --strict .
```

import fs from "node:fs";
import path from "node:path";
import {
  getProjectMemoryDir,
  readTextIfExists,
  truncateByLinesAndBytes,
  extractProjectDirFromEvent,
  isSubagentEvent,
  recordSessionTranscript,
  inspectMemoryHealth
} from "./lib/storage.mjs";

const MAX_TOTAL_LINES = 200;
const MAX_TOTAL_BYTES = 25 * 1024;
const MAX_HANDOFF_LINES = 50;
const MAX_HANDOFF_BYTES = 6 * 1024;

async function readStdin() {
  if (process.stdin.isTTY) return "";
  const chunks = [];
  for await (const chunk of process.stdin) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function getFileAgeLabel(filePath) {
  try {
    const mtime = fs.statSync(filePath).mtime;
    const dateStr = mtime.toISOString().slice(0, 10);
    const ageDays = Math.floor(Math.max(0, (Date.now() - mtime.getTime()) / 86400000));
    return { dateStr, ageDays };
  } catch {
    return null;
  }
}

function getCrashCheckpointNotice(projectMemDir) {
  const cpPath = path.join(projectMemDir, ".checkpoint.json");
  if (!fs.existsSync(cpPath)) return "";
  try {
    const cp = JSON.parse(fs.readFileSync(cpPath, "utf8"));
    if (!cp || !Array.isArray(cp.modifiedFiles) || cp.modifiedFiles.length === 0) {
      return "";
    }
    const handoffPath = path.join(projectMemDir, "HANDOFF.md");
    if (fs.existsSync(handoffPath)) {
      const handoffMtime = fs.statSync(handoffPath).mtimeMs;
      const cpTime = Date.parse(cp.updatedAt || "") || fs.statSync(cpPath).mtimeMs;
      if (handoffMtime >= cpTime) {
        return "";
      }
    }
    const files = cp.modifiedFiles.slice(-10).map((f) => `- ${f}`).join("\n");
    return `### Unsaved Session Checkpoint (${(cp.updatedAt || "recent").slice(0, 16)})\nThe previous session may have closed before updating HANDOFF.md. Recently modified files:\n${files}`;
  } catch {
    return "";
  }
}

function countLines(str) {
  return str ? str.split(/\r?\n/).length : 0;
}

async function main() {
  try {
    const raw = await readStdin();
    let evt = {};
    if (raw.trim()) {
      try {
        evt = JSON.parse(raw);
      } catch {
        evt = {};
      }
    }

    const projectDir = extractProjectDirFromEvent(evt);
    const projectMemDir = getProjectMemoryDir(projectDir);

    if (!projectMemDir || !fs.existsSync(projectMemDir)) {
      process.stdout.write("{}\n");
      process.exit(0);
    }

    // Track this session's transcript path for future /dream consolidation
    recordSessionTranscript(projectDir, evt, { onlyIfMemoryExists: true });

    let handoffSection = "";
    const handoffPath = path.join(projectMemDir, "HANDOFF.md");
    const handoffRaw = readTextIfExists(handoffPath, 0);
    if (handoffRaw) {
      const age = getFileAgeLabel(handoffPath);
      const staleNote = age && age.ageDays > 14 ? " [STALE: verify against workspace files]" : "";
      const tag = age ? ` (updated ${age.dateStr}, ${age.ageDays}d ago${staleNote})` : "";
      const capped = truncateByLinesAndBytes(handoffRaw, MAX_HANDOFF_LINES, MAX_HANDOFF_BYTES);
      const body = capped.truncated
        ? `${capped.text}\n...[HANDOFF.md truncated; use memory_read for full file]`
        : capped.text;
      handoffSection = `### Project Handoff (.ai-memory/HANDOFF.md)${tag}\n${body}`;
    }

    const cpNotice = getCrashCheckpointNotice(projectMemDir);

    let maintenanceSection = "";
    const health = inspectMemoryHealth(projectDir);
    if (!isSubagentEvent(evt) && health.dreamDue) {
      const staleList = health.staleTopics
        .slice(0, 5)
        .map((s) => {
          const details = [];
          if (s.missingRefs.length) details.push(`missing: ${s.missingRefs.slice(0, 3).join(", ")}`);
          if (s.outdatedRefs.length) details.push(`modified: ${s.outdatedRefs.slice(0, 3).join(", ")}`);
          return `- ${s.topic} (${details.join("; ")})`;
        })
        .join("\n");
      const summary = health.reasons.join("; ");
      const detailBlock = staleList ? `\n${staleList}` : "";
      maintenanceSection = `### Memory Maintenance Suggested\n${summary}.${detailBlock}\nRun /dream to consolidate project memory asynchronously in a background flash subagent.`;
    }

    // Reserve budget for high-priority sections first so INDEX.md never crowds them out
    const prioritySections = [handoffSection, cpNotice, maintenanceSection].filter(Boolean);
    const priorityLines = prioritySections.reduce((acc, s) => acc + countLines(s) + 1, 0);
    const priorityBytes = prioritySections.reduce((acc, s) => acc + Buffer.byteLength(s, "utf8") + 2, 0);

    let indexSection = "";
    const indexPath = path.join(projectMemDir, "INDEX.md");
    const indexRaw = readTextIfExists(indexPath, 0);
    if (indexRaw) {
      const age = getFileAgeLabel(indexPath);
      const tag = age ? ` (updated ${age.dateStr})` : "";
      const header = `### Project Memory Index (use memory_read / memory_search on demand)${tag}`;
      const footer = "...[INDEX.md truncated at 200-line / 25 KB cap; use memory_search or memory_read for remaining topics]";
      const overheadLines = 3; // header + separator + optional footer
      const overheadBytes = Buffer.byteLength(header + "\n\n" + footer + "\n", "utf8");
      const remLines = Math.max(5, MAX_TOTAL_LINES - priorityLines - overheadLines);
      const remBytes = Math.max(512, MAX_TOTAL_BYTES - priorityBytes - overheadBytes);

      const capped = truncateByLinesAndBytes(indexRaw, remLines, remBytes);
      const body = capped.truncated ? `${capped.text}\n${footer}` : capped.text;
      indexSection = `${header}\n${body}`;
    }

    const sections = [handoffSection, indexSection, cpNotice, maintenanceSection].filter(Boolean);
    if (sections.length === 0) {
      process.stdout.write("{}\n");
      process.exit(0);
    }

    let message = sections.join("\n\n").trim();
    const finalCheck = truncateByLinesAndBytes(message, MAX_TOTAL_LINES, MAX_TOTAL_BYTES);
    if (finalCheck.truncated) {
      message = finalCheck.text;
    }

    process.stdout.write(
      JSON.stringify({
        injectSteps: [
          {
            systemMessage: {
              systemMessage: message
            }
          }
        ]
      }) + "\n"
    );
  } catch {
    // Fail open: never block session startup
    process.stdout.write("{}\n");
  }
  process.exit(0);
}

main();

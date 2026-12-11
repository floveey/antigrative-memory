import fs from "node:fs";
import path from "node:path";
import {
  getProjectMemoryDir,
  writeTextAtomic,
  extractProjectDirFromEvent,
  recordSessionTranscript
} from "./lib/storage.mjs";

const MUTATION_TOOL_RE = /(write|edit|replace|patch|create|modify|save|delete|remove)/i;

async function readStdin() {
  if (process.stdin.isTTY) return "";
  const chunks = [];
  for await (const chunk of process.stdin) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function extractTargetPath(evt) {
  const args = evt.toolCall?.args || evt.tool_input || evt.toolInput || evt.arguments || evt.input || {};
  if (!args || typeof args !== "object") return "";
  const keys = [
    "TargetFile", "target_file", "file_path", "filePath",
    "AbsolutePath", "path", "Path", "filename"
  ];
  for (const k of keys) {
    if (typeof args[k] === "string" && args[k].trim()) {
      return args[k].trim();
    }
  }
  return "";
}

async function main() {
  try {
    const raw = await readStdin();
    if (!raw.trim()) return;
    const evt = JSON.parse(raw);

    // Do not record failed tool calls
    if (evt.error) return;

    const toolName = String(evt.toolCall?.name || evt.tool_name || evt.toolName || evt.name || "");
    if (!toolName || !MUTATION_TOOL_RE.test(toolName)) {
      return;
    }
    // Ignore memory plugin's own MCP writes
    if (toolName.includes("memory_")) {
      return;
    }

    const projectDir = extractProjectDirFromEvent(evt);
    const projectMemDir = getProjectMemoryDir(projectDir);
    if (!projectMemDir) return;

    const targetPath = extractTargetPath(evt);
    if (!targetPath) return;

    // Ignore edits to .ai-memory files themselves
    const normalizedTarget = targetPath.replace(/\\/g, "/");
    if (normalizedTarget.includes("/.ai-memory/") || normalizedTarget.startsWith(".ai-memory/")) {
      return;
    }

    let displayPath = normalizedTarget;
    if (projectDir) {
      const resolvedProj = path.resolve(projectDir);
      const resolvedTarget = path.resolve(projectDir, targetPath);
      const prefix = resolvedProj.endsWith(path.sep) ? resolvedProj : resolvedProj + path.sep;
      const inProject = process.platform === "win32"
        ? resolvedTarget.toLowerCase().startsWith(prefix.toLowerCase())
        : resolvedTarget.startsWith(prefix);
      if (inProject) {
        displayPath = path.relative(resolvedProj, resolvedTarget).replace(/\\/g, "/");
      }
    }

    const cpPath = path.join(projectMemDir, ".checkpoint.json");
    let cp = { updatedAt: new Date().toISOString(), modifiedFiles: [] };
    if (fs.existsSync(cpPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(cpPath, "utf8"));
        if (parsed && Array.isArray(parsed.modifiedFiles)) {
          cp.modifiedFiles = parsed.modifiedFiles;
        }
      } catch {
        // reset corrupt checkpoint
      }
    }

    cp.modifiedFiles = cp.modifiedFiles.filter((f) => f !== displayPath);
    cp.modifiedFiles.push(displayPath);
    if (cp.modifiedFiles.length > 30) {
      cp.modifiedFiles = cp.modifiedFiles.slice(-30);
    }
    cp.updatedAt = new Date().toISOString();

    writeTextAtomic(cpPath, JSON.stringify(cp, null, 2) + "\n");
    // Ensure edited projects also record this session's transcript for /dream
    recordSessionTranscript(projectDir, evt, { onlyIfMemoryExists: false });
  } catch {
    // Fail open: never block tool execution
  } finally {
    process.stdout.write("{}\n");
  }
  process.exit(0);
}

main();

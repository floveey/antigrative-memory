import fs from "node:fs";
import path from "node:path";
import {
  getProjectMemoryDir,
  safeResolveUnder,
  sanitizeSlug,
  redactSecrets,
  readTextIfExists,
  writeTextAtomic,
  listMarkdownFiles,
  searchInDir,
  inspectMemoryHealth,
  digestTranscripts,
  createMemorySnapshot,
  markConsolidated
} from "./lib/storage.mjs";

const SERVER_INFO = {
  name: "antigrative-memory",
  version: "0.2.0"
};

const TOOLS = [
  {
    name: "memory_search",
    description: "Search project memory (.ai-memory/) with category-weighted (topics > handoff/index > archive) and recency-weighted local English/CJK scoring.",
    inputSchema: {
      type: "object",
      properties: {
        project_dir: {
          type: "string",
          description: "Absolute path of the current project directory."
        },
        query: { type: "string", description: "Search keywords or phrase." },
        limit: {
          type: "integer",
          description: "Maximum number of results to return (1-10, default: 5)."
        }
      },
      required: ["project_dir", "query"]
    }
  },
  {
    name: "memory_read",
    description: "Read a specific Markdown file inside the project's .ai-memory/ directory.",
    inputSchema: {
      type: "object",
      properties: {
        project_dir: {
          type: "string",
          description: "Absolute path of the current project directory."
        },
        relative_path: {
          type: "string",
          description: "Relative path inside .ai-memory/, e.g. 'topics/architecture.md' or 'HANDOFF.md'."
        }
      },
      required: ["project_dir", "relative_path"]
    }
  },
  {
    name: "memory_write",
    description: "Write or append to project memory (.ai-memory/) with automatic secret redaction. Writing 'handoff' clears .checkpoint.json.",
    inputSchema: {
      type: "object",
      properties: {
        project_dir: {
          type: "string",
          description: "Absolute path of the current project directory."
        },
        target: {
          type: "string",
          enum: ["handoff", "index", "topic", "archive"],
          description: "Target memory category inside .ai-memory/."
        },
        name: {
          type: "string",
          description: "File slug when target is 'topic' (e.g. 'architecture')."
        },
        content: {
          type: "string",
          description: "Markdown content to write (use absolute dates YYYY-MM-DD)."
        },
        mode: {
          type: "string",
          enum: ["overwrite", "append"],
          description: "Write mode (default: 'append' for archive, 'overwrite' for others)."
        }
      },
      required: ["project_dir", "target", "content"]
    }
  },
  {
    name: "memory_list",
    description: "List available Markdown memory files in the project's .ai-memory/ directory.",
    inputSchema: {
      type: "object",
      properties: {
        project_dir: {
          type: "string",
          description: "Absolute path of the current project directory."
        }
      },
      required: ["project_dir"]
    }
  },
  {
    name: "memory_delete",
    description: "Delete an obsolete Markdown memory file inside the project's .ai-memory/ directory.",
    inputSchema: {
      type: "object",
      properties: {
        project_dir: {
          type: "string",
          description: "Absolute path of the current project directory."
        },
        relative_path: {
          type: "string",
          description: "Relative Markdown path inside .ai-memory/, e.g. 'topics/old-topic.md'."
        }
      },
      required: ["project_dir", "relative_path"]
    }
  },
  {
    name: "memory_health",
    description: "Run a zero-token deterministic health check on .ai-memory/: checks missing or modified referenced workspace files, INDEX.md size, and sessions since last consolidation.",
    inputSchema: {
      type: "object",
      properties: {
        project_dir: {
          type: "string",
          description: "Absolute path of the current project directory."
        }
      },
      required: ["project_dir"]
    }
  },
  {
    name: "memory_dream_prep",
    description: "Prepare or finish a /dream consolidation cycle. By default creates a rollback snapshot at .ai-memory/.backup/latest/, runs memory_health, and returns a pre-washed digest of recent session transcripts. Pass mark_done=true after consolidation finishes.",
    inputSchema: {
      type: "object",
      properties: {
        project_dir: {
          type: "string",
          description: "Absolute path of the current project directory."
        },
        max_sessions: {
          type: "integer",
          description: "Maximum number of recent sessions to digest (1-12, default: 6)."
        },
        max_chars: {
          type: "integer",
          description: "Maximum character budget for transcript digest (default: 15000)."
        },
        create_snapshot: {
          type: "boolean",
          description: "Whether to snapshot .ai-memory/ before consolidation (default: true)."
        },
        mark_done: {
          type: "boolean",
          description: "When true, records lastConsolidatedAt in .state.json instead of preparing a digest."
        }
      },
      required: ["project_dir"]
    }
  }
];

function requireProjectRoot(projectDir) {
  const dir = getProjectMemoryDir(projectDir);
  if (!dir) throw new Error("project_dir is required.");
  return dir;
}

function handleToolCall(name, args = {}) {
  if (name === "memory_list") {
    const pDir = requireProjectRoot(args.project_dir);
    const files = listMarkdownFiles(pDir).map(({ relativePath, size, updatedAt }) => ({
      path: relativePath,
      size,
      updatedAt
    }));
    return { content: [{ type: "text", text: JSON.stringify({ project: files }, null, 2) }] };
  }

  if (name === "memory_search") {
    const pDir = requireProjectRoot(args.project_dir);
    const query = String(args.query || "").trim();
    if (!query) throw new Error("query must not be empty.");
    const limit = Number.isInteger(args.limit) ? args.limit : 5;
    const results = searchInDir(pDir, query, limit);
    return { content: [{ type: "text", text: JSON.stringify({ query, count: results.length, results }, null, 2) }] };
  }

  if (name === "memory_read") {
    const root = requireProjectRoot(args.project_dir);
    const full = safeResolveUnder(root, args.relative_path);
    const text = readTextIfExists(full, 12000);
    if (!text) {
      return { content: [{ type: "text", text: `File not found or empty: ${args.relative_path}` }] };
    }
    return { content: [{ type: "text", text }] };
  }

  if (name === "memory_write") {
    const root = requireProjectRoot(args.project_dir);
    const target = args.target;

    let relPath = "";
    if (target === "handoff") {
      relPath = "HANDOFF.md";
    } else if (target === "index") {
      relPath = "INDEX.md";
    } else if (target === "topic") {
      relPath = `topics/${sanitizeSlug(args.name)}.md`;
    } else if (target === "archive") {
      const ym = new Date().toISOString().slice(0, 7);
      relPath = `archive/${ym}.md`;
    } else {
      throw new Error(`Unsupported target '${target}' (use 'handoff', 'index', 'topic', or 'archive').`);
    }

    const full = safeResolveUnder(root, relPath);
    const { text: sanitized, redactedCount } = redactSecrets(args.content);
    const mode = args.mode || (target === "archive" ? "append" : "overwrite");

    let finalContent = sanitized.trimEnd() + "\n";
    if (mode === "append" && fs.existsSync(full)) {
      const existing = fs.readFileSync(full, "utf8").trimEnd();
      finalContent = existing ? `${existing}\n\n${finalContent}` : finalContent;
    }

    writeTextAtomic(full, finalContent);

    // Clear crash checkpoint when handoff is cleanly saved
    if (target === "handoff") {
      const cpPath = path.join(root, ".checkpoint.json");
      try {
        if (fs.existsSync(cpPath)) fs.unlinkSync(cpPath);
      } catch {
        // ignore
      }
    }

    return {
      content: [
        {
          type: "text",
          text: JSON.stringify({
            status: "ok",
            path: relPath,
            mode,
            redactedSecrets: redactedCount
          })
        }
      ]
    };
  }

  if (name === "memory_delete") {
    const root = requireProjectRoot(args.project_dir);
    const rel = String(args.relative_path || "").trim();
    if (!rel.toLowerCase().endsWith(".md")) {
      throw new Error("Only .md memory files can be deleted.");
    }
    const full = safeResolveUnder(root, rel);
    let deleted = false;
    if (fs.existsSync(full) && fs.statSync(full).isFile()) {
      fs.unlinkSync(full);
      deleted = true;
    }
    return {
      content: [
        {
          type: "text",
          text: JSON.stringify({
            status: "ok",
            path: rel,
            deleted
          })
        }
      ]
    };
  }

  if (name === "memory_health") {
    requireProjectRoot(args.project_dir);
    const health = inspectMemoryHealth(args.project_dir);
    return { content: [{ type: "text", text: JSON.stringify(health, null, 2) }] };
  }

  if (name === "memory_dream_prep") {
    requireProjectRoot(args.project_dir);
    if (args.mark_done === true) {
      const ts = markConsolidated(args.project_dir);
      return {
        content: [{ type: "text", text: JSON.stringify({ status: "ok", lastConsolidatedAt: ts }) }]
      };
    }
    const snapshot = args.create_snapshot === false ? null : createMemorySnapshot(args.project_dir);
    const health = inspectMemoryHealth(args.project_dir);
    const digest = digestTranscripts(args.project_dir, {
      maxSessions: Number.isInteger(args.max_sessions) ? args.max_sessions : 6,
      maxChars: Number.isInteger(args.max_chars) ? args.max_chars : 15000
    });
    return {
      content: [
        {
          type: "text",
          text: JSON.stringify({ snapshot, health, digest }, null, 2)
        }
      ]
    };
  }

  throw new Error(`Unknown tool: ${name}`);
}

let framingMode = "jsonl"; // "jsonl" or "lsp"

function sendResponse(obj) {
  const body = JSON.stringify(obj);
  if (framingMode === "lsp") {
    const bytes = Buffer.byteLength(body, "utf8");
    process.stdout.write(`Content-Length: ${bytes}\r\n\r\n${body}`);
  } else {
    process.stdout.write(body + "\n");
  }
}

function handleMessage(msg) {
  if (!msg || typeof msg !== "object") return;
  const { id, method, params } = msg;

  // Notifications have no id
  if (id === undefined || id === null) {
    return;
  }

  try {
    if (method === "initialize") {
      sendResponse({
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: params?.protocolVersion || "2024-11-05",
          capabilities: { tools: {} },
          serverInfo: SERVER_INFO
        }
      });
      return;
    }

    if (method === "ping") {
      sendResponse({ jsonrpc: "2.0", id, result: {} });
      return;
    }

    if (method === "tools/list") {
      sendResponse({ jsonrpc: "2.0", id, result: { tools: TOOLS } });
      return;
    }

    if (method === "tools/call") {
      const result = handleToolCall(params?.name, params?.arguments || {});
      sendResponse({ jsonrpc: "2.0", id, result });
      return;
    }

    sendResponse({
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: `Method not found: ${method}` }
    });
  } catch (err) {
    sendResponse({
      jsonrpc: "2.0",
      id,
      result: {
        isError: true,
        content: [{ type: "text", text: `Error: ${err.message}` }]
      }
    });
  }
}

let buffer = Buffer.alloc(0);

process.stdin.on("data", (chunk) => {
  buffer = Buffer.concat([buffer, chunk]);
  while (buffer.length > 0) {
    // Check for Content-Length framing
    const strHead = buffer.slice(0, Math.min(buffer.length, 64)).toString("utf8");
    if (strHead.startsWith("Content-Length:")) {
      framingMode = "lsp";
      const headerEnd = buffer.indexOf("\r\n\r\n");
      if (headerEnd === -1) break;
      const header = buffer.slice(0, headerEnd).toString("utf8");
      const m = header.match(/Content-Length:\s*(\d+)/i);
      if (!m) {
        buffer = buffer.slice(headerEnd + 4);
        continue;
      }
      const len = Number(m[1]);
      const total = headerEnd + 4 + len;
      if (buffer.length < total) break;
      const payload = buffer.slice(headerEnd + 4, total).toString("utf8");
      buffer = buffer.slice(total);
      try {
        handleMessage(JSON.parse(payload));
      } catch {
        // ignore malformed message
      }
    } else {
      const nl = buffer.indexOf("\n");
      if (nl === -1) break;
      const line = buffer.slice(0, nl).toString("utf8").trim();
      buffer = buffer.slice(nl + 1);
      if (!line) continue;
      framingMode = "jsonl";
      try {
        handleMessage(JSON.parse(line));
      } catch {
        // ignore malformed line
      }
    }
  }
});

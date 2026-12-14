import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const STATE_FILE = ".state.json";
const MAX_SESSIONS = 20;
const MUTATION_TOOL_RE = /(write|edit|replace|patch|create|modify|save|delete|remove)/i;
const PATH_EXT_RE = /\.(ts|tsx|js|jsx|mjs|cjs|py|go|rs|java|kt|cs|cpp|cc|c|h|hpp|md|json|yaml|yml|toml|ini|sql|sh|ps1|bat|docx|xlsx|pptx|pdf|png|jpg|jpeg|svg|html|css|scss|vue|svelte|dart)$/i;
const IGNORED_TECH_NAMES = new Set([
  "node.js", "next.js", "vue.js", "nuxt.js", "react.js", "express.js",
  "three.js", "d3.js", "chart.js", "electron.js", "alpine.js", "svelte.js",
  "angular.js", "nest.js", "bun.js", "deno.js", "vite.js"
]);
const INTERNAL_MEMORY_NAMES = new Set(["handoff.md", "index.md"]);

export function getProjectMemoryDir(projectDir) {
  if (!projectDir || !String(projectDir).trim()) return null;
  const resolved = path.resolve(String(projectDir).trim());
  return path.join(resolved, ".ai-memory");
}

export function safeResolveUnder(rootDir, relPath) {
  const root = path.resolve(rootDir);
  const cleaned = String(relPath || "").replace(/\\/g, "/").replace(/^\/+/, "");
  if (!cleaned || cleaned.includes("..")) {
    throw new Error(`Invalid relative path: ${relPath}`);
  }
  const full = path.resolve(root, cleaned);
  if (full !== root && !full.startsWith(root + path.sep)) {
    throw new Error(`Path escapes memory root: ${relPath}`);
  }
  return full;
}

export function sanitizeSlug(name) {
  const slug = String(name || "")
    .trim()
    .toLowerCase()
    .replace(/\.md$/i, "")
    .replace(/[^a-z0-9\u4e00-\u9fff_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (!slug) {
    throw new Error("Invalid topic name.");
  }
  return slug;
}

const SECRET_PATTERNS = [
  // PEM private keys
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
  // Common provider tokens
  /\b(sk-[A-Za-z0-9_-]{20,})\b/g,
  /\b(sk-ant-[A-Za-z0-9_-]{20,})\b/g,
  /\b(ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g,
  /\b(AIza[0-9A-Za-z\-_]{30,})\b/g,
  /\b(AKIA[0-9A-Z]{16})\b/g,
  /\b(xox[baprs]-[0-9A-Za-z-]{10,})\b/g,
  // Bearer headers
  /(Authorization\s*:\s*Bearer\s+)[^\s"'`]+/gi,
  // Env-style secrets: FOO_API_KEY=..., TOKEN=..., PASSWORD=...
  /(\b[A-Z0-9_]*(?:API_KEY|SECRET|TOKEN|PASSWORD|PASSWD)\b\s*[:=]\s*["']?)[^\s"'`\r\n]{8,}(["']?)/gi
];

export function redactSecrets(text) {
  let out = String(text ?? "");
  let redactedCount = 0;
  for (const re of SECRET_PATTERNS) {
    out = out.replace(re, (...args) => {
      redactedCount += 1;
      const match = args[0];
      const g1 = args[1];
      const g2 = args[2];
      // Preserve key/prefix for key=value and Authorization header rules
      if (typeof g1 === "string" && match.startsWith(g1) && g1 !== match) {
        const suffix = typeof g2 === "string" && g2.length <= 1 ? g2 : "";
        return `${g1}[REDACTED]${suffix}`;
      }
      return "[REDACTED]";
    });
  }
  return { text: out, redactedCount };
}

export function readTextIfExists(filePath, maxChars = 0) {
  try {
    if (!filePath || !fs.existsSync(filePath)) return "";
    const content = fs.readFileSync(filePath, "utf8").trim();
    if (maxChars > 0 && content.length > maxChars) {
      return content.slice(0, maxChars) + "\n...[truncated]";
    }
    return content;
  } catch {
    return "";
  }
}

export function truncateByLinesAndBytes(text, maxLines = 200, maxBytes = 25 * 1024) {
  const raw = String(text || "").trim();
  if (!raw) {
    return { text: "", truncated: false, originalLines: 0, keptLines: 0, originalBytes: 0 };
  }
  const lines = raw.split(/\r?\n/);
  const originalBytes = Buffer.byteLength(raw, "utf8");
  const kept = [];
  let usedBytes = 0;
  let truncated = false;

  for (let i = 0; i < lines.length; i++) {
    if (kept.length >= maxLines) {
      truncated = true;
      break;
    }
    const line = lines[i];
    const lineBytes = Buffer.byteLength(line, "utf8") + (kept.length > 0 ? 1 : 0);
    if (usedBytes + lineBytes > maxBytes) {
      // If even the very first line exceeds maxBytes, slice safely on UTF-8 char boundary
      if (kept.length === 0 && maxBytes > 16) {
        let out = "";
        for (const ch of line) {
          if (Buffer.byteLength(out + ch, "utf8") > maxBytes) break;
          out += ch;
        }
        if (out) kept.push(out);
      }
      truncated = true;
      break;
    }
    kept.push(line);
    usedBytes += lineBytes;
  }

  return {
    text: kept.join("\n"),
    truncated,
    originalLines: lines.length,
    keptLines: kept.length,
    originalBytes
  };
}

const WINDOWS_TRANSIENT_RENAME_CODES = new Set(["EPERM", "EBUSY", "EACCES"]);
const RENAME_RETRY_DELAYS_MS = [10, 20, 40, 80];
const SLEEP_BUFFER = typeof SharedArrayBuffer === "function" ? new Int32Array(new SharedArrayBuffer(4)) : null;

function sleepSyncMs(ms) {
  if (SLEEP_BUFFER && typeof Atomics?.wait === "function") {
    try {
      Atomics.wait(SLEEP_BUFFER, 0, 0, ms);
      return;
    } catch {
      // Fallback to bounded spin below
    }
  }
  const end = Date.now() + ms;
  while (Date.now() < end) {
    // Short bounded fallback spin
  }
}

export function renameSyncWithRetry(srcPath, dstPath) {
  let lastErr = null;
  for (let attempt = 0; attempt <= RENAME_RETRY_DELAYS_MS.length; attempt += 1) {
    try {
      fs.renameSync(srcPath, dstPath);
      return;
    } catch (err) {
      lastErr = err;
      const retryable = Boolean(err && WINDOWS_TRANSIENT_RENAME_CODES.has(err.code));
      if (!retryable || attempt === RENAME_RETRY_DELAYS_MS.length) {
        throw err;
      }
      sleepSyncMs(RENAME_RETRY_DELAYS_MS[attempt]);
    }
  }
  if (lastErr) throw lastErr;
}

export function writeTextAtomic(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const unique = `${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString("hex")}`;
  const tmp = `${filePath}.tmp.${unique}`;
  try {
    fs.writeFileSync(tmp, content, "utf8");
    renameSyncWithRetry(tmp, filePath);
  } catch (err) {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch {
      // Preserve original error
    }
    throw err;
  }
}

export function listMarkdownFiles(rootDir) {
  const results = [];
  if (!rootDir || !fs.existsSync(rootDir)) return results;

  function walk(dir) {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (ent.name.startsWith(".")) continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        walk(full);
      } else if (ent.isFile() && ent.name.toLowerCase().endsWith(".md")) {
        const rel = path.relative(rootDir, full).replace(/\\/g, "/");
        let stat = null;
        try {
          stat = fs.statSync(full);
        } catch {
          // ignore
        }
        results.push({
          relativePath: rel,
          fullPath: full,
          size: stat ? stat.size : 0,
          mtimeMs: stat ? stat.mtimeMs : 0,
          updatedAt: stat ? stat.mtime.toISOString() : null
        });
      }
    }
  }
  walk(rootDir);
  results.sort((a, b) => a.relativePath.localeCompare(b.relativePath));
  return results;
}

const EN_STOPWORDS = new Set([
  "a", "an", "the", "and", "or", "but", "if", "so", "as", "at", "by", "for", "from",
  "in", "into", "of", "on", "to", "with", "about", "is", "am", "are", "was", "were",
  "be", "been", "being", "do", "does", "did", "have", "has", "had", "will", "would",
  "shall", "should", "can", "could", "may", "might", "not", "no", "it", "its", "this",
  "that", "these", "those", "we", "our", "you", "your", "they", "their", "my", "me",
  "what", "which", "who", "when", "where", "why", "how", "then", "than", "just", "also"
]);

const CJK_PARTICLE_SPLIT_RE = /[的了吗呢吧啊呀哦嘛啦哈嗯着过]+/;

const ZH_STOP_BIGRAMS = new Set([
  "这个", "那个", "一下", "什么", "怎么", "如何", "可以", "需要", "问题", "进行",
  "使用", "已经", "我们", "你们", "他们", "没有", "不是", "就是", "应该", "相关"
]);

export function tokenize(query) {
  const lower = String(query || "").toLowerCase();
  const filtered = new Set();
  const raw = new Set();

  // Latin / numeric / path tokens, plus split sub-parts for hyphen/underscore identifiers
  for (const m of lower.matchAll(/[a-z0-9_./-]{2,}/g)) {
    const whole = m[0];
    raw.add(whole);
    if (!EN_STOPWORDS.has(whole)) {
      filtered.add(whole);
    }
    if (whole.includes("-") || whole.includes("_")) {
      for (const part of whole.split(/[-_]+/)) {
        if (part.length >= 2) {
          raw.add(part);
          if (!EN_STOPWORDS.has(part)) {
            filtered.add(part);
          }
        }
      }
    }
  }

  // Split CJK runs on common particles before extracting bigrams
  const cjkRuns = lower.match(/[\u4e00-\u9fff]+/g) || [];
  for (const run of cjkRuns) {
    const segments = run.split(CJK_PARTICLE_SPLIT_RE).filter(Boolean);
    for (const seg of segments) {
      if (seg.length === 1) {
        raw.add(seg);
        filtered.add(seg);
      } else {
        for (let i = 0; i < seg.length - 1; i++) {
          const bg = seg.slice(i, i + 2);
          raw.add(bg);
          if (!ZH_STOP_BIGRAMS.has(bg)) {
            filtered.add(bg);
          }
        }
        if (seg.length <= 6) {
          raw.add(seg);
          if (!ZH_STOP_BIGRAMS.has(seg)) {
            filtered.add(seg);
          }
        }
      }
    }
  }

  return Array.from(filtered.size > 0 ? filtered : raw);
}

function getCategoryWeight(relativePath) {
  const p = String(relativePath || "").toLowerCase();
  if (p.startsWith("topics/")) return 1.5;
  if (p === "handoff.md" || p === "index.md") return 1.2;
  if (p.startsWith("archive/")) return 0.6;
  return 1.0;
}

export function searchInDir(rootDir, query, limit = 5) {
  const files = listMarkdownFiles(rootDir);
  const terms = tokenize(query);
  if (terms.length === 0 || files.length === 0) return [];

  const now = Date.now();
  const hits = [];
  for (const f of files) {
    let raw = "";
    try {
      raw = fs.readFileSync(f.fullPath, "utf8");
    } catch {
      continue;
    }
    const lines = raw.split(/\r?\n/);
    const lowerAll = raw.toLowerCase();
    const pathLower = f.relativePath.toLowerCase();

    let rawScore = 0;
    const matchedLines = [];

    for (const term of terms) {
      if (pathLower.includes(term)) rawScore += 4;
      let idx = 0;
      let count = 0;
      while ((idx = lowerAll.indexOf(term, idx)) !== -1 && count < 10) {
        count += 1;
        idx += term.length;
      }
      rawScore += count;
    }

    if (rawScore <= 0) continue;

    // Apply category weight (topics > handoff/index > archive) and recency decay
    const ageDays = f.mtimeMs > 0 ? Math.max(0, (now - f.mtimeMs) / 86400000) : 0;
    const recencyFactor = 0.5 + 0.5 / (1 + ageDays / 60);
    const score = Math.round(rawScore * getCategoryWeight(f.relativePath) * recencyFactor * 100) / 100;

    for (let i = 0; i < lines.length; i++) {
      const lineLower = lines[i].toLowerCase();
      if (terms.some((t) => lineLower.includes(t))) {
        const start = Math.max(0, i - 1);
        const end = Math.min(lines.length, i + 3);
        const snippet = lines.slice(start, end).join("\n").trim();
        matchedLines.push({ line: i + 1, snippet: snippet.slice(0, 400) });
        if (matchedLines.length >= 2) break;
      }
    }

    hits.push({
      path: f.relativePath,
      score,
      updatedAt: f.updatedAt,
      matches: matchedLines
    });
  }

  hits.sort((a, b) => b.score - a.score);
  return hits.slice(0, Math.max(1, Math.min(limit, 10)));
}

export function extractProjectDirFromEvent(evt) {
  if (!evt || typeof evt !== "object") return "";
  const candidates = [
    evt.cwd,
    Array.isArray(evt.workspacePaths) ? evt.workspacePaths[0] : "",
    Array.isArray(evt.workspace_paths) ? evt.workspace_paths[0] : "",
    evt.workspacePath,
    evt.workspace_path,
    evt.projectRoot,
    evt.project_root,
    Array.isArray(evt.workspaceRoots) ? evt.workspaceRoots[0] : "",
    Array.isArray(evt.workspace_roots) ? evt.workspace_roots[0] : ""
  ];
  for (const c of candidates) {
    if (typeof c === "string" && c.trim()) return c.trim();
  }
  return "";
}

export function readMemoryState(projectMemDir) {
  const empty = { lastConsolidatedAt: null, sessions: [] };
  if (!projectMemDir) return empty;
  const statePath = path.join(projectMemDir, STATE_FILE);
  if (!fs.existsSync(statePath)) return empty;
  try {
    const parsed = JSON.parse(fs.readFileSync(statePath, "utf8"));
    return {
      lastConsolidatedAt: typeof parsed?.lastConsolidatedAt === "string" ? parsed.lastConsolidatedAt : null,
      sessions: Array.isArray(parsed?.sessions) ? parsed.sessions : []
    };
  } catch {
    return empty;
  }
}

export function isSubagentEvent(evt) {
  if (!evt || typeof evt !== "object") return false;
  const convId = String(evt.conversationId || evt.conversation_id || "").trim();
  const rootId = String(evt.rootConversationId || evt.root_conversation_id || "").trim();
  return Boolean(convId && rootId && rootId !== convId);
}

export function recordSessionTranscript(projectDir, evt, options = {}) {
  const { onlyIfMemoryExists = true } = options;
  // Never record child subagent sessions (prevents /dream from digesting its own runs)
  if (isSubagentEvent(evt)) return false;
  const projectMemDir = getProjectMemoryDir(projectDir);
  if (!projectMemDir) return false;
  if (onlyIfMemoryExists && !fs.existsSync(projectMemDir)) return false;

  const convId = String(evt?.conversationId || evt?.conversation_id || "").trim();
  const transcriptPath = String(evt?.transcriptPath || evt?.transcript_path || "").trim();
  if (!convId || !transcriptPath) return false;

  const state = readMemoryState(projectMemDir);
  const nowIso = new Date().toISOString();
  const filtered = state.sessions.filter((s) => s && s.id !== convId);
  filtered.push({ id: convId, transcriptPath, updatedAt: nowIso });
  state.sessions = filtered.slice(-MAX_SESSIONS);

  writeTextAtomic(path.join(projectMemDir, STATE_FILE), JSON.stringify(state, null, 2) + "\n");
  return true;
}

export function markConsolidated(projectDir) {
  const projectMemDir = getProjectMemoryDir(projectDir);
  if (!projectMemDir) throw new Error("project_dir is required.");
  const state = readMemoryState(projectMemDir);
  state.lastConsolidatedAt = new Date().toISOString();
  writeTextAtomic(path.join(projectMemDir, STATE_FILE), JSON.stringify(state, null, 2) + "\n");
  return state.lastConsolidatedAt;
}

export function extractReferencedPaths(markdownText) {
  const found = new Set();
  const text = String(markdownText || "");

  const candidates = [];
  // Inline code spans: `src/auth.ts` or `src/auth.ts#L10-L20`
  for (const m of text.matchAll(/`([^`\r\n]{3,180})`/g)) {
    candidates.push(m[1].trim());
  }
  // Markdown links: [label](src/auth.ts)
  for (const m of text.matchAll(/\]\(([^)\r\n]{3,200})\)/g)) {
    candidates.push(m[1].trim());
  }

  for (let raw of candidates) {
    // Strip optional line anchor or query string
    raw = raw.split("#")[0].split("?")[0].trim();
    if (!raw || /\s/.test(raw)) continue;
    if (/^(https?:|file:|mailto:|sidecar:|customization:|conversation:)/i.test(raw)) continue;
    if (/[*<>{}$|"]/.test(raw)) continue;

    const norm = raw.replace(/\\/g, "/").replace(/^\.\//, "");
    const lowerNorm = norm.toLowerCase();
    if (!norm || norm.startsWith("/") || /^[A-Za-z]:\//.test(norm) || norm.includes("..")) continue;
    if (lowerNorm.startsWith(".ai-memory/") || lowerNorm.includes("/.ai-memory/")) continue;
    if (INTERNAL_MEMORY_NAMES.has(lowerNorm) || lowerNorm.startsWith("topics/") || lowerNorm.startsWith("archive/")) continue;
    if (IGNORED_TECH_NAMES.has(lowerNorm)) continue;
    if (/YYYY|MM|<slug>|example\./i.test(norm)) continue;
    if (!PATH_EXT_RE.test(norm)) continue;
    // Require a directory separator for generic extensions to avoid matching plain words
    if (!norm.includes("/") && !/\.(json|yaml|yml|toml|md|mjs|cjs|ts|js|py|go|rs)$/i.test(norm)) continue;

    found.add(norm);
  }
  return Array.from(found);
}

export function inspectMemoryHealth(projectDir) {
  const projectMemDir = getProjectMemoryDir(projectDir);
  if (!projectMemDir || !fs.existsSync(projectMemDir)) {
    return {
      exists: false,
      handoffAgeDays: null,
      indexLines: 0,
      indexChars: 0,
      topicCount: 0,
      staleTopics: [],
      lastConsolidatedAt: null,
      daysSinceConsolidation: null,
      sessionsSinceConsolidation: 0,
      dreamDue: false,
      reasons: []
    };
  }

  const now = Date.now();
  const resolvedProj = path.resolve(projectDir);

  const handoffPath = path.join(projectMemDir, "HANDOFF.md");
  let handoffAgeDays = null;
  if (fs.existsSync(handoffPath)) {
    try {
      handoffAgeDays = Math.floor(Math.max(0, (now - fs.statSync(handoffPath).mtimeMs) / 86400000));
    } catch {
      // ignore
    }
  }

  const indexPath = path.join(projectMemDir, "INDEX.md");
  let indexLines = 0;
  let indexChars = 0;
  let indexBytes = 0;
  if (fs.existsSync(indexPath)) {
    try {
      const idxText = fs.readFileSync(indexPath, "utf8");
      indexChars = idxText.length;
      indexBytes = Buffer.byteLength(idxText, "utf8");
      indexLines = idxText.trim() ? idxText.trim().split(/\r?\n/).length : 0;
    } catch {
      // ignore
    }
  }

  const allFiles = listMarkdownFiles(projectMemDir);
  const topicFiles = allFiles.filter((f) => f.relativePath.startsWith("topics/"));
  const staleTopics = [];

  for (const tf of topicFiles) {
    let content = "";
    try {
      content = fs.readFileSync(tf.fullPath, "utf8");
    } catch {
      continue;
    }
    const refs = extractReferencedPaths(content);
    const missingRefs = [];
    const outdatedRefs = [];

    for (const rel of refs) {
      let targetFull = "";
      try {
        targetFull = safeResolveUnder(resolvedProj, rel);
      } catch {
        continue;
      }
      if (!fs.existsSync(targetFull)) {
        // Only flag missingRefs for explicit relative paths (with '/') to avoid bare-name false positives
        if (rel.includes("/")) {
          missingRefs.push(rel);
        }
      } else {
        try {
          const stat = fs.statSync(targetFull);
          if (stat.isFile() && stat.mtimeMs > tf.mtimeMs + 60_000) {
            outdatedRefs.push(rel);
          }
        } catch {
          // ignore
        }
      }
    }

    if (missingRefs.length > 0 || outdatedRefs.length > 0) {
      staleTopics.push({
        topic: tf.relativePath,
        topicUpdatedAt: tf.updatedAt,
        missingRefs,
        outdatedRefs
      });
    }
  }

  const state = readMemoryState(projectMemDir);
  const lastMs = state.lastConsolidatedAt ? Date.parse(state.lastConsolidatedAt) : 0;
  const daysSinceConsolidation = lastMs > 0 ? Math.floor(Math.max(0, (now - lastMs) / 86400000)) : null;
  const sessionsSinceConsolidation = state.sessions.filter((s) => {
    const t = Date.parse(s.updatedAt || "") || 0;
    return lastMs === 0 || t > lastMs;
  }).length;

  const reasons = [];
  if (staleTopics.length > 0) {
    reasons.push(`${staleTopics.length} topic(s) reference missing or modified workspace files`);
  }
  if (indexLines > 150 || indexBytes > 16 * 1024) {
    reasons.push(`INDEX.md is approaching the 200-line / 25 KB cap (${indexLines} lines, ${Math.ceil(indexBytes / 1024)} KB)`);
  }
  if ((daysSinceConsolidation === null || daysSinceConsolidation >= 3) && sessionsSinceConsolidation >= 5) {
    reasons.push(`${sessionsSinceConsolidation} session(s) recorded since last consolidation`);
  } else if (sessionsSinceConsolidation >= 10) {
    reasons.push(`${sessionsSinceConsolidation} session(s) recorded since last consolidation`);
  }

  return {
    exists: true,
    handoffAgeDays,
    indexLines,
    indexChars,
    indexBytes,
    topicCount: topicFiles.length,
    staleTopics,
    lastConsolidatedAt: state.lastConsolidatedAt,
    daysSinceConsolidation,
    sessionsSinceConsolidation,
    dreamDue: reasons.length > 0,
    reasons
  };
}

export function createMemorySnapshot(projectDir) {
  const projectMemDir = getProjectMemoryDir(projectDir);
  if (!projectMemDir || !fs.existsSync(projectMemDir)) {
    return { snapshotDir: null, copiedFiles: 0 };
  }
  const snapshotDir = path.join(projectMemDir, ".backup", "latest");
  if (fs.existsSync(snapshotDir)) {
    fs.rmSync(snapshotDir, { recursive: true, force: true });
  }
  const files = listMarkdownFiles(projectMemDir);
  let copiedFiles = 0;
  for (const f of files) {
    const dest = path.join(snapshotDir, f.relativePath);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(f.fullPath, dest);
    copiedFiles += 1;
  }
  return { snapshotDir: ".ai-memory/.backup/latest", copiedFiles };
}

function extractUserRequestText(rawContent) {
  const text = String(rawContent || "");
  const m = text.match(/<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/i);
  return (m ? m[1] : text).trim();
}

function extractEditedPathsFromToolCalls(toolCalls) {
  if (!Array.isArray(toolCalls)) return [];
  const paths = [];
  const keys = ["Path", "path", "TargetFile", "target_file", "file_path", "filePath", "AbsolutePath"];
  for (const tc of toolCalls) {
    const name = String(tc?.name || tc?.function?.name || "");
    if (!MUTATION_TOOL_RE.test(name) || name.includes("memory_")) continue;
    const args = tc?.args || tc?.arguments || tc?.input || {};
    if (args && typeof args === "object") {
      for (const k of keys) {
        if (typeof args[k] === "string" && args[k].trim()) {
          paths.push(args[k].trim());
          break;
        }
      }
    }
  }
  return paths;
}

export function digestSingleTranscript(transcriptPath, maxCharsPerSession = 3000) {
  if (!transcriptPath || !fs.existsSync(transcriptPath)) return "";
  let raw = "";
  try {
    raw = fs.readFileSync(transcriptPath, "utf8");
  } catch {
    return "";
  }
  const lines = raw.split(/\r?\n/);
  const items = [];
  const editedFiles = new Set();

  for (const line of lines) {
    if (!line.trim()) continue;
    let obj;
    try {
      obj = JSON.parse(line);
    } catch {
      continue;
    }
    const ts = typeof obj.created_at === "string" ? obj.created_at.slice(0, 16) : "";
    if (obj.type === "USER_INPUT") {
      const req = extractUserRequestText(obj.content);
      if (req) {
        items.push(`[USER ${ts}] ${req.slice(0, 500)}`);
      }
    } else if (obj.type === "PLANNER_RESPONSE") {
      for (const p of extractEditedPathsFromToolCalls(obj.tool_calls)) {
        editedFiles.add(p);
      }
      if (typeof obj.content === "string" && obj.content.trim()) {
        items.push(`[ASSISTANT ${ts}] ${obj.content.trim().slice(0, 700)}`);
      }
    }
    // Intentionally skip GENERIC tool outputs and thinking to cut ~90% noise
  }

  const parts = [];
  if (editedFiles.size > 0) {
    parts.push(`Edited files: ${Array.from(editedFiles).slice(0, 20).join(", ")}`);
  }
  parts.push(items.join("\n"));

  let combined = redactSecrets(parts.join("\n")).text.trim();
  if (combined.length > maxCharsPerSession) {
    combined = "...[earlier turns omitted]\n" + combined.slice(-maxCharsPerSession);
  }
  return combined;
}

export function digestTranscripts(projectDir, options = {}) {
  const { maxSessions = 6, maxChars = 15000 } = options;
  const projectMemDir = getProjectMemoryDir(projectDir);
  if (!projectMemDir) {
    return { sessionCount: 0, digestedSessions: [], digestText: "" };
  }

  const state = readMemoryState(projectMemDir);
  const lastMs = state.lastConsolidatedAt ? Date.parse(state.lastConsolidatedAt) : 0;
  const eligible = state.sessions.filter((s) => {
    const t = Date.parse(s.updatedAt || "") || 0;
    return (lastMs === 0 || t > lastMs) && s.transcriptPath && fs.existsSync(s.transcriptPath);
  });

  const selected = eligible.slice(-Math.max(1, Math.min(maxSessions, 12)));
  const perSessionBudget = Math.max(1500, Math.floor(maxChars / Math.max(1, selected.length)));
  const blocks = [];
  const digestedSessions = [];

  for (const s of selected) {
    const text = digestSingleTranscript(s.transcriptPath, perSessionBudget);
    if (!text) continue;
    digestedSessions.push({ id: s.id, updatedAt: s.updatedAt });
    blocks.push(`=== Session ${s.id} (${(s.updatedAt || "").slice(0, 10)}) ===\n${text}`);
  }

  let digestText = blocks.join("\n\n");
  if (digestText.length > maxChars) {
    digestText = "...[older session digest truncated]\n" + digestText.slice(-maxChars);
  }

  return {
    sessionCount: digestedSessions.length,
    digestedSessions,
    digestText
  };
}

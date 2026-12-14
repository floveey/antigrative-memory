import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import {
  redactSecrets,
  tokenize,
  searchInDir,
  writeTextAtomic,
  inspectMemoryHealth,
  digestSingleTranscript
} from "../scripts/lib/storage.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

test("plugin manifests, skills, and JSON configs are valid (project-only)", () => {
  const plugin = JSON.parse(fs.readFileSync(path.join(ROOT, "plugin.json"), "utf8"));
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  assert.match(plugin.name, /^[a-z0-9]+(-[a-z0-9]+)*$/);
  assert.ok(!/^(Antigravity|Gemini|Claude|Cursor)/i.test(plugin.displayName));
  assert.ok(!/(Plugin|MCP)$/i.test(plugin.displayName));
  assert.equal(plugin.version, pkg.version);
  assert.equal(typeof plugin.homepage, "string");
  assert.ok(plugin.homepage.startsWith("https://"));
  assert.ok(!plugin.suggestedPrompts.includes("/global-memory"));
  assert.ok(plugin.suggestedPrompts.includes("/dream"));

  const hooks = JSON.parse(fs.readFileSync(path.join(ROOT, "hooks.json"), "utf8"));
  assert.ok(hooks["antigrative-memory"].SessionStart.length > 0);
  assert.equal(hooks["antigrative-memory"].SessionStart[0].timeout, 5);
  assert.ok(hooks["antigrative-memory"].Stop.length > 0);
  assert.equal(hooks["antigrative-memory"].Stop[0].timeout, 5);
  const postToolUse = hooks["antigrative-memory"].PostToolUse;
  assert.ok(postToolUse.length > 0);
  assert.equal(typeof postToolUse[0].matcher, "string");
  assert.ok(Array.isArray(postToolUse[0].hooks) && postToolUse[0].hooks.length > 0);
  assert.equal(postToolUse[0].hooks[0].type, "command");
  assert.equal(postToolUse[0].hooks[0].timeout, 5);

  const mcp = JSON.parse(fs.readFileSync(path.join(ROOT, "mcp_config.json"), "utf8"));
  assert.ok(mcp.mcpServers["antigrative-memory"]);
  assert.equal(mcp.mcpServers["antigrative-memory"].env, undefined);

  assert.equal(fs.existsSync(path.join(ROOT, "skills/dream/SKILL.md")), true);
  assert.equal(fs.existsSync(path.join(ROOT, "skills/global-memory/SKILL.md")), false);
});

test("secret redaction masks tokens and API keys", () => {
  const sample = "API_KEY=supersecretvalue12345\nAuthorization: Bearer my-secret-token-xyz\nAIzaSyD-1234567890abcdefghijklmnopqrs";
  const { text, redactedCount } = redactSecrets(sample);
  assert.ok(redactedCount >= 3);
  assert.ok(!text.includes("supersecretvalue12345"));
  assert.ok(!text.includes("my-secret-token-xyz"));
  assert.ok(!text.includes("AIzaSyD-1234567890"));
});

test("search prioritizes topics over archives and newer notes over older notes", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agy-search-test-"));
  const memDir = path.join(tmp, ".ai-memory");
  const topicPath = path.join(memDir, "topics", "auth.md");
  const archivePath = path.join(memDir, "archive", "2026-01.md");

  writeTextAtomic(topicPath, "# Auth\nJWT token validation strategy in `src/auth.ts`.");
  writeTextAtomic(archivePath, "- 2026-01-01: JWT token validation discussion and notes.");

  // Backdate archive by 120 days
  const oldDate = new Date(Date.now() - 120 * 86400000);
  fs.utimesSync(archivePath, oldDate, oldDate);

  const hits = searchInDir(memDir, "JWT token validation", 5);
  assert.equal(hits.length, 2);
  assert.equal(hits[0].path, "topics/auth.md");
  assert.ok(hits[0].score > hits[1].score);

  // Tokenizer strips EN/ZH stopwords, splits compound identifiers, and splits CJK particles
  const enTokens = tokenize("How to fix the session-start user_id bug?");
  assert.ok(enTokens.includes("session-start"));
  assert.ok(enTokens.includes("session"));
  assert.ok(enTokens.includes("start"));
  assert.ok(enTokens.includes("user_id"));
  assert.ok(enTokens.includes("user"));
  assert.ok(!enTokens.includes("the"));
  assert.ok(!enTokens.includes("how"));

  const zhTokens = tokenize("如何修复一下这个配置的问题");
  assert.ok(zhTokens.includes("修复"));
  assert.ok(zhTokens.includes("配置"));
  assert.ok(!zhTokens.includes("如何"));
  assert.ok(!zhTokens.includes("这个"));
  assert.ok(!zhTokens.includes("一下"));
  assert.ok(!zhTokens.includes("问题"));
  assert.ok(!zhTokens.includes("的问"));

  // Fallback keeps raw tokens when a query consists solely of stopwords
  assert.deepEqual(tokenize("the"), ["the"]);

  // writeTextAtomic replaces content cleanly without leaving .tmp files behind
  writeTextAtomic(topicPath, "# Auth\nUpdated content.\n");
  const topicDirEntries = fs.readdirSync(path.dirname(topicPath));
  assert.equal(topicDirEntries.some((f) => f.includes(".tmp.")), false);

  fs.rmSync(tmp, { recursive: true, force: true });
});

test("hooks track sessions, detect stale/missing topic refs, and stay strictly project-only", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agy-hooks-test-"));
  const projectDir = path.join(tmp, "my-app");
  fs.mkdirSync(path.join(projectDir, "src"), { recursive: true });
  const liveFile = path.join(projectDir, "src", "auth.ts");
  writeTextAtomic(liveFile, "export const auth = true;\n");

  // Clean workspace without .ai-memory should not be polluted by SessionStart
  const cleanRes = spawnSync("node", [path.join(ROOT, "scripts/session-start.mjs")], {
    input: JSON.stringify({ workspacePaths: [projectDir], conversationId: "conv-0", transcriptPath: "/tmp/t0.jsonl" }),
    encoding: "utf8"
  });
  assert.equal(cleanRes.status, 0);
  assert.deepEqual(JSON.parse(cleanRes.stdout), {});
  assert.equal(fs.existsSync(path.join(projectDir, ".ai-memory")), false);

  // Seed topic referencing one existing file, one missing explicit path, plus internal/runtime/bare names that must NOT false-positive
  const pkgFile = path.join(projectDir, "package.json");
  writeTextAtomic(pkgFile, '{"name":"my-app"}\n');
  const topicPath = path.join(projectDir, ".ai-memory", "topics", "auth.md");
  writeTextAtomic(
    topicPath,
    "# Auth (2026-12-01)\nBuilt on `node.js` and `vue.js`; see `src/auth.ts`, `src/removed.ts`, `package.json`, `old-config.json`, `HANDOFF.md`, and `topics/other.md`."
  );
  const past = new Date(Date.now() - 3600_000);
  fs.utimesSync(topicPath, past, past);
  // Touch liveFile and pkgFile so they are newer than topic note
  const now = new Date();
  fs.utimesSync(liveFile, now, now);
  fs.utimesSync(pkgFile, now, now);

  // Failed tool call should be ignored by PostToolUse
  const failedRes = spawnSync("node", [path.join(ROOT, "scripts/checkpoint.mjs")], {
    input: JSON.stringify({
      workspacePaths: [projectDir],
      error: "permission denied",
      toolCall: { id: "t1", name: "write_file", args: { Path: path.join(projectDir, "src/fail.ts") } }
    }),
    encoding: "utf8"
  });
  assert.equal(failedRes.status, 0);
  assert.deepEqual(JSON.parse(failedRes.stdout), {});

  // Successful PostToolUse records modified file and session transcript
  const fakeTranscript = path.join(tmp, "transcript.jsonl");
  writeTextAtomic(fakeTranscript, "");
  const cpRes = spawnSync("node", [path.join(ROOT, "scripts/checkpoint.mjs")], {
    input: JSON.stringify({
      cwd: projectDir,
      workspacePaths: [projectDir],
      conversationId: "conv-1",
      transcriptPath: fakeTranscript,
      toolCall: { id: "t2", name: "write_file", args: { Path: path.join(projectDir, "src/index.ts") } }
    }),
    encoding: "utf8"
  });
  assert.equal(cpRes.status, 0);
  assert.deepEqual(JSON.parse(cpRes.stdout), {});

  // Stop hook records top-level session cleanly and never blocks stop
  const stopRes = spawnSync("node", [path.join(ROOT, "scripts/session-stop.mjs")], {
    input: JSON.stringify({
      workspacePaths: [projectDir],
      conversationId: "conv-2",
      rootConversationId: "conv-2",
      transcriptPath: fakeTranscript
    }),
    encoding: "utf8"
  });
  assert.equal(stopRes.status, 0);
  assert.deepEqual(JSON.parse(stopRes.stdout), {});

  // Subagent Stop hook must NOT be recorded into .state.json (prevents /dream self-loop)
  const subStopRes = spawnSync("node", [path.join(ROOT, "scripts/session-stop.mjs")], {
    input: JSON.stringify({
      workspacePaths: [projectDir],
      conversationId: "subagent-dream-99",
      rootConversationId: "conv-2",
      transcriptPath: fakeTranscript
    }),
    encoding: "utf8"
  });
  assert.equal(subStopRes.status, 0);
  // Stop hook ignores continuation handoffs and non-NO_TOOL_CALL terminations
  const contStopRes = spawnSync("node", [path.join(ROOT, "scripts/session-stop.mjs")], {
    input: JSON.stringify({
      workspacePaths: [projectDir],
      conversationId: "conv-cont-skip",
      rootConversationId: "conv-cont-skip",
      continuationActive: true,
      terminationReason: "NO_TOOL_CALL",
      transcriptPath: fakeTranscript
    }),
    encoding: "utf8"
  });
  assert.equal(contStopRes.status, 0);

  const errStopRes = spawnSync("node", [path.join(ROOT, "scripts/session-stop.mjs")], {
    input: JSON.stringify({
      workspacePaths: [projectDir],
      conversationId: "conv-err-skip",
      rootConversationId: "conv-err-skip",
      continuationActive: false,
      terminationReason: "ERROR",
      transcriptPath: fakeTranscript
    }),
    encoding: "utf8"
  });
  assert.equal(errStopRes.status, 0);

  const savedState = JSON.parse(fs.readFileSync(path.join(projectDir, ".ai-memory", ".state.json"), "utf8"));
  assert.ok(!savedState.sessions.some((s) => s.id === "subagent-dream-99"));
  assert.ok(!savedState.sessions.some((s) => s.id === "conv-cont-skip"));
  assert.ok(!savedState.sessions.some((s) => s.id === "conv-err-skip"));
  assert.ok(savedState.sessions.some((s) => s.id === "conv-2"));

  // Subagent SessionStart must NOT receive maintenance alert
  const subStartRes = spawnSync("node", [path.join(ROOT, "scripts/session-start.mjs")], {
    input: JSON.stringify({
      workspacePaths: [projectDir],
      conversationId: "subagent-dream-99",
      rootConversationId: "conv-2",
      transcriptPath: fakeTranscript
    }),
    encoding: "utf8"
  });
  assert.equal(subStartRes.status, 0);
  const subMsg = JSON.parse(subStartRes.stdout).injectSteps[0].systemMessage.systemMessage;
  assert.ok(!subMsg.includes("Memory Maintenance Suggested"));

  // SessionStart injects checkpoint + stale/missing reference alert via nested systemMessage
  const startRes = spawnSync("node", [path.join(ROOT, "scripts/session-start.mjs")], {
    input: JSON.stringify({ workspacePaths: [projectDir], conversationId: "conv-3", rootConversationId: "conv-3", transcriptPath: fakeTranscript }),
    encoding: "utf8"
  });
  assert.equal(startRes.status, 0);
  const out = JSON.parse(startRes.stdout);
  const msg = out.injectSteps[0].systemMessage.systemMessage;
  assert.ok(msg.includes("src/index.ts"));
  assert.ok(!msg.includes("src/fail.ts"));
  assert.ok(msg.includes("Memory Maintenance Suggested"));
  assert.ok(msg.includes("src/removed.ts"));
  assert.ok(msg.includes("src/auth.ts"));

  const health = inspectMemoryHealth(projectDir);
  assert.equal(health.dreamDue, true);
  assert.equal(health.staleTopics.length, 1);
  assert.deepEqual(health.staleTopics[0].missingRefs, ["src/removed.ts"]);
  assert.deepEqual(health.staleTopics[0].outdatedRefs.sort(), ["package.json", "src/auth.ts"]);

  fs.rmSync(tmp, { recursive: true, force: true });
});

test("session-start enforces 200-line and 25 KB caps on whole lines without dropping handoff or alerts", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agy-cap-test-"));
  const projectDir = path.join(tmp, "big-app");
  fs.mkdirSync(path.join(projectDir, ".ai-memory"), { recursive: true });

  writeTextAtomic(
    path.join(projectDir, ".ai-memory", "HANDOFF.md"),
    "# Handoff (2026-12-11)\n- Finished core refactor in `src/core.ts`."
  );

  // Case 1: 260 lines in INDEX.md should trigger the 200-line cap cleanly
  const manyLines = Array.from({ length: 260 }, (_, i) => `- topics/mod-${i + 1}.md: Module ${i + 1} summary`).join("\n");
  writeTextAtomic(path.join(projectDir, ".ai-memory", "INDEX.md"), manyLines);

  const resLines = spawnSync("node", [path.join(ROOT, "scripts/session-start.mjs")], {
    input: JSON.stringify({ workspacePaths: [projectDir] }),
    encoding: "utf8"
  });
  assert.equal(resLines.status, 0);
  const msgLines = JSON.parse(resLines.stdout).injectSteps[0].systemMessage.systemMessage;
  assert.ok(msgLines.split(/\r?\n/).length <= 200);
  assert.ok(Buffer.byteLength(msgLines, "utf8") <= 25 * 1024);
  assert.ok(msgLines.includes("Finished core refactor"));
  assert.ok(msgLines.includes("Memory Maintenance Suggested"));
  assert.ok(msgLines.includes("INDEX.md truncated at 200-line / 25 KB cap"));

  // Case 2: 100 very long UTF-8 lines (> 35 KB) should trigger the 25 KB byte cap cleanly
  const heavyLines = Array.from({ length: 100 }, (_, i) => `- topics/cn-${i + 1}.md: ${"中文模块决策说明与路径指针".repeat(12)}`).join("\n");
  writeTextAtomic(path.join(projectDir, ".ai-memory", "INDEX.md"), heavyLines);

  const resBytes = spawnSync("node", [path.join(ROOT, "scripts/session-start.mjs")], {
    input: JSON.stringify({ workspacePaths: [projectDir] }),
    encoding: "utf8"
  });
  assert.equal(resBytes.status, 0);
  const msgBytes = JSON.parse(resBytes.stdout).injectSteps[0].systemMessage.systemMessage;
  assert.ok(msgBytes.split(/\r?\n/).length <= 200);
  assert.ok(Buffer.byteLength(msgBytes, "utf8") <= 25 * 1024);
  assert.ok(msgBytes.includes("Finished core refactor"));
  assert.ok(msgBytes.includes("Memory Maintenance Suggested"));

  fs.rmSync(tmp, { recursive: true, force: true });
});

test("transcript pre-washer strips GENERIC outputs and thinking while redacting secrets", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agy-digest-test-"));
  const tf = path.join(tmp, "transcript.jsonl");
  const rows = [
    {
      type: "USER_INPUT",
      created_at: "2026-12-11T01:00:00Z",
      content: "<USER_REQUEST>\nSwitch auth to JWT using API_KEY=supersecretvalue12345\n</USER_REQUEST>\n<ADDITIONAL_METADATA>ignored</ADDITIONAL_METADATA>"
    },
    {
      type: "PLANNER_RESPONSE",
      created_at: "2026-12-11T01:00:05Z",
      thinking: "INTERNAL_THINKING_SHOULD_NOT_APPEAR",
      tool_calls: [{ name: "edit_file", args: { Path: "src/auth.ts" } }],
      content: "Updated JWT flow in src/auth.ts."
    },
    {
      type: "GENERIC",
      created_at: "2026-12-11T01:00:06Z",
      content: "HUGE_RAW_TOOL_OUTPUT_SHOULD_BE_DROPPED"
    }
  ];
  writeTextAtomic(tf, rows.map((r) => JSON.stringify(r)).join("\n") + "\n");

  const digest = digestSingleTranscript(tf, 3000);
  assert.ok(digest.includes("Switch auth to JWT"));
  assert.ok(digest.includes("Updated JWT flow in src/auth.ts."));
  assert.ok(digest.includes("src/auth.ts"));
  assert.ok(!digest.includes("supersecretvalue12345"));
  assert.ok(!digest.includes("INTERNAL_THINKING_SHOULD_NOT_APPEAR"));
  assert.ok(!digest.includes("HUGE_RAW_TOOL_OUTPUT_SHOULD_BE_DROPPED"));

  fs.rmSync(tmp, { recursive: true, force: true });
});

test("MCP server supports all 7 project-only tools, dream snapshot/mark_done, and enforces project_dir", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agy-mcp-test-"));
  const projectDir = path.join(tmp, "repo");
  fs.mkdirSync(path.join(projectDir, "src"), { recursive: true });
  writeTextAtomic(path.join(projectDir, "src", "auth.ts"), "export const ok = 1;\n");

  // Seed checkpoint + recorded transcript
  const cpPath = path.join(projectDir, ".ai-memory", ".checkpoint.json");
  writeTextAtomic(cpPath, JSON.stringify({ updatedAt: new Date().toISOString(), modifiedFiles: ["src/auth.ts"] }));
  const tf = path.join(tmp, "t.jsonl");
  writeTextAtomic(
    tf,
    JSON.stringify({ type: "USER_INPUT", created_at: "2026-12-11T02:00:00Z", content: "<USER_REQUEST>\nUse SQLite WAL mode\n</USER_REQUEST>" }) + "\n"
  );
  writeTextAtomic(
    path.join(projectDir, ".ai-memory", ".state.json"),
    JSON.stringify({ lastConsolidatedAt: null, sessions: [{ id: "c1", transcriptPath: tf, updatedAt: new Date().toISOString() }] })
  );

  const child = spawn("node", [path.join(ROOT, "scripts/mcp-server.mjs")], {
    stdio: ["pipe", "pipe", "pipe"]
  });

  const responses = [];
  let buf = "";
  child.stdout.on("data", (d) => {
    buf += d.toString("utf8");
    const lines = buf.split("\n");
    buf = lines.pop();
    for (const line of lines) {
      if (line.trim()) responses.push(JSON.parse(line));
    }
  });

  const send = (obj) => child.stdin.write(JSON.stringify(obj) + "\n");

  send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05" } });
  send({ jsonrpc: "2.0", id: 2, method: "tools/list" });
  send({
    jsonrpc: "2.0",
    id: 3,
    method: "tools/call",
    params: {
      name: "memory_write",
      arguments: {
        target: "topic",
        name: "auth",
        project_dir: projectDir,
        content: "# 鉴权架构 (2026-12-11)\n改用 JWT 替代 Session，实现见 `src/auth.ts`。"
      }
    }
  });
  send({
    jsonrpc: "2.0",
    id: 4,
    method: "tools/call",
    params: {
      name: "memory_search",
      arguments: {
        query: "鉴权 JWT",
        project_dir: projectDir
      }
    }
  });
  send({
    jsonrpc: "2.0",
    id: 5,
    method: "tools/call",
    params: {
      name: "memory_write",
      arguments: {
        target: "handoff",
        project_dir: projectDir,
        content: "# Handoff (2026-12-11)\nDone auth in `src/auth.ts`."
      }
    }
  });
  send({
    jsonrpc: "2.0",
    id: 6,
    method: "tools/call",
    params: {
      name: "memory_dream_prep",
      arguments: { project_dir: projectDir }
    }
  });
  send({
    jsonrpc: "2.0",
    id: 7,
    method: "tools/call",
    params: {
      name: "memory_dream_prep",
      arguments: { project_dir: projectDir, mark_done: true }
    }
  });
  send({
    jsonrpc: "2.0",
    id: 8,
    method: "tools/call",
    params: {
      name: "memory_delete",
      arguments: {
        relative_path: "topics/auth.md",
        project_dir: projectDir
      }
    }
  });
  send({
    jsonrpc: "2.0",
    id: 9,
    method: "tools/call",
    params: {
      name: "memory_write",
      arguments: {
        target: "handoff",
        content: "Missing project_dir should fail"
      }
    }
  });

  await new Promise((r) => setTimeout(r, 500));
  child.kill();

  assert.equal(responses.length, 9);
  assert.equal(responses[0].result.serverInfo.version, "0.2.0");
  assert.equal(responses[1].result.tools.length, 7);
  const searchPayload = JSON.parse(responses[3].result.content[0].text);
  assert.equal(searchPayload.count, 1);
  assert.equal(searchPayload.results[0].path, "topics/auth.md");
  assert.equal(fs.existsSync(cpPath), false);

  const dreamPrep = JSON.parse(responses[5].result.content[0].text);
  assert.equal(dreamPrep.snapshot.snapshotDir, ".ai-memory/.backup/latest");
  assert.ok(dreamPrep.snapshot.copiedFiles >= 2);
  assert.equal(dreamPrep.digest.sessionCount, 1);
  assert.ok(dreamPrep.digest.digestText.includes("Use SQLite WAL mode"));
  assert.equal(fs.existsSync(path.join(projectDir, ".ai-memory", ".backup", "latest", "topics", "auth.md")), true);

  const dreamDone = JSON.parse(responses[6].result.content[0].text);
  assert.equal(dreamDone.status, "ok");
  assert.ok(dreamDone.lastConsolidatedAt);

  const delPayload = JSON.parse(responses[7].result.content[0].text);
  assert.equal(delPayload.deleted, true);
  assert.equal(responses[8].result.isError, true);

  fs.rmSync(tmp, { recursive: true, force: true });
});

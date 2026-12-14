import {
  extractProjectDirFromEvent,
  recordSessionTranscript
} from "./lib/storage.mjs";

async function readStdin() {
  if (process.stdin.isTTY) return "";
  const chunks = [];
  for await (const chunk of process.stdin) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function main() {
  try {
    const raw = await readStdin();
    if (raw.trim()) {
      const evt = JSON.parse(raw);
      // Skip continuation handoffs and abnormal terminations when host provides these fields
      if (evt.continuationActive === true) {
        return;
      }
      const reason = typeof evt.terminationReason === "string" ? evt.terminationReason.trim() : "";
      if (reason && reason !== "NO_TOOL_CALL") {
        return;
      }
      const projectDir = extractProjectDirFromEvent(evt);
      if (projectDir) {
        recordSessionTranscript(projectDir, evt, { onlyIfMemoryExists: true });
      }
    }
  } catch {
    // Fail open: never block stop
  } finally {
    process.stdout.write("{}\n");
  }
  process.exit(0);
}

main();

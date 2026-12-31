#!/usr/bin/env node
/**
 * Deterministic Claude Code CLI shim for adapter integration tests.
 * Emits chunked stream-json NDJSON; supports --resume and a hang mode.
 */
import { setTimeout as delay } from "node:timers/promises";

const args = process.argv.slice(2);
const resumeIdx = args.indexOf("--resume");
const resumeId = resumeIdx >= 0 ? args[resumeIdx + 1] : undefined;
const prompt = (() => {
  const pIdx = args.indexOf("-p");
  return pIdx >= 0 ? args[pIdx + 1] ?? "" : args[args.length - 1] ?? "";
})();

function writeChunked(line, size = 11) {
  const payload = `${line}\n`;
  for (let i = 0; i < payload.length; i += size) {
    process.stdout.write(payload.slice(i, i + size));
  }
}

if (prompt.includes("__HANG__")) {
  // Stay alive until SIGTERM / SIGKILL from the adapter.
  setInterval(() => {}, 60_000);
} else if (prompt.includes("__PERM__")) {
  writeChunked(
    JSON.stringify({
      type: "system",
      subtype: "init",
      session_id: resumeId || "sess_perm_1",
    }),
  );
  writeChunked(
    JSON.stringify({
      type: "control_request",
      request_id: "perm_1",
      tool_name: "Bash",
      input: { command: "echo hi" },
      reason: "shell",
    }),
  );
  writeChunked(
    JSON.stringify({
      type: "result",
      subtype: "success",
      result: "perm-flow",
      session_id: resumeId || "sess_perm_1",
      usage: { input_tokens: 1, output_tokens: 1 },
    }),
  );
  process.exit(0);
} else if (prompt.includes("__BAD_JSON__")) {
  writeChunked(
    JSON.stringify({
      type: "system",
      subtype: "init",
      session_id: "sess_bad",
    }),
  );
  process.stdout.write("{not-valid-json\n");
  writeChunked(
    JSON.stringify({
      type: "result",
      subtype: "success",
      result: "recovered",
      session_id: "sess_bad",
      usage: { input_tokens: 2, output_tokens: 1 },
    }),
  );
  process.exit(0);
} else {
  const sessionId = resumeId || "sess_live_shim_1";
  writeChunked(
    JSON.stringify({
      type: "system",
      subtype: "init",
      session_id: sessionId,
    }),
  );
  // Mid-line split across an await boundary.
  process.stdout.write('{"type":"assistant","message":{"content":[{"type":"text","text":"hel');
  await delay(5);
  process.stdout.write('lo from shim"}]}}\n');
  writeChunked(
    JSON.stringify({
      type: "result",
      subtype: "success",
      result: resumeId ? `resumed:${resumeId}` : "hello from shim",
      session_id: sessionId,
      usage: { input_tokens: 3, output_tokens: 2, cache_read_input_tokens: 1 },
      total_cost_usd: 0.002,
    }),
  );
  // Echo scrubbed-env markers for assertions (never print secret-looking values).
  if (process.env.LEAKED_SECRET) {
    process.stderr.write("LEAKED\n");
  }
  if (process.env.PROJECTOS_TEST_FLAG === "1") {
    process.stderr.write("TEST_FLAG_OK\n");
  }
  process.exit(0);
}

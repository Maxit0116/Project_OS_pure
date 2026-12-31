#!/usr/bin/env node
/**
 * Deterministic Codex CLI shim for adapter integration tests.
 * Supports `exec --json …` and `exec resume --json <thread_id> …`.
 */
import { setTimeout as delay } from "node:timers/promises";

const args = process.argv.slice(2);
const isResume = args[0] === "exec" && args[1] === "resume";
const threadId = isResume ? args[3] : undefined;
const prompt = isResume ? args[4] ?? "" : args[args.length - 1] ?? "";

function writeChunked(line, size = 13) {
  const payload = `${line}\n`;
  for (let i = 0; i < payload.length; i += size) {
    process.stdout.write(payload.slice(i, i + size));
  }
}

if (prompt.includes("__HANG__")) {
  setInterval(() => {}, 60_000);
} else {
  const id = threadId || "thread_shim_1";
  writeChunked(JSON.stringify({ type: "thread.started", thread_id: id }));
  process.stdout.write(
    '{"type":"item.completed","item":{"id":"i1","type":"agent_message","text":"cod',
  );
  await delay(5);
  process.stdout.write(
    threadId ? `ex resumed ${threadId}"}}\n` : 'ex ok"}}\n',
  );
  writeChunked(
    JSON.stringify({
      type: "item.completed",
      item: {
        id: "i2",
        type: "file_change",
        status: "completed",
        changes: [{ path: "a.ts", kind: "update", diff: "+x" }],
      },
    }),
  );
  writeChunked(
    JSON.stringify({
      type: "turn.completed",
      usage: { input_tokens: 5, output_tokens: 3 },
    }),
  );
  process.exit(0);
}

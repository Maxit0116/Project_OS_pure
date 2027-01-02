#!/usr/bin/env node
/**
 * Deterministic ACP JSON-RPC stdio shim for adapter integration tests.
 * Speaks newline-delimited JSON-RPC 2.0 on stdin/stdout.
 */
import readline from "node:readline";

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
let sessionId = `acp_sess_${process.pid}`;
let loadedSessionId;

function respond(id, result) {
  process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id, result })}\n`);
}

function notify(method, params) {
  process.stdout.write(
    `${JSON.stringify({ jsonrpc: "2.0", method, params })}\n`,
  );
}

rl.on("line", (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let message;
  try {
    message = JSON.parse(trimmed);
  } catch {
    // Malformed inbound — ignore (client owns framing).
    return;
  }

  const { id, method, params } = message;
  if (method === "initialize") {
    respond(id, {
      protocolVersion: 1,
      serverInfo: { name: "fake-acp", version: "0.0.0" },
      capabilities: {},
    });
    return;
  }
  if (method === "initialized") return;

  if (method === "session/new") {
    sessionId = `acp_sess_${Date.now()}`;
    respond(id, { sessionId });
    return;
  }
  if (method === "session/load" || method === "session/resume") {
    loadedSessionId = params?.sessionId ?? params?.session_id;
    sessionId = loadedSessionId || sessionId;
    respond(id, { sessionId });
    return;
  }

  if (method === "session/prompt") {
    const textParts = Array.isArray(params?.prompt)
      ? params.prompt.map((p) => p?.text ?? "").join("")
      : "";

    notify("session/update", {
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text: "acp-" },
    });
    notify("session/update", {
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text: loadedSessionId ? `resume:${loadedSessionId}` : "ok" },
    });

    if (textParts.includes("__PERM__")) {
      // Ask for permission and wait for the client's JSON-RPC response.
      process.stdout.write(
        `${JSON.stringify({
          jsonrpc: "2.0",
          id: 9001,
          method: "session/request_permission",
          params: {
            requestId: "acp_perm_1",
            toolCall: { title: "Bash", rawInput: { command: "ls" } },
            reason: "shell",
          },
        })}\n`,
      );
      // Permission response arrives as a separate JSON-RPC response with id 9001.
      // We do not block the prompt result — the adapter responds asynchronously.
    }

    if (textParts.includes("__HANG__")) {
      setInterval(() => {}, 60_000);
      return;
    }

    respond(id, { stopReason: "end_turn" });
    return;
  }

  // Client responses to our permission request (id 9001).
  if (id === 9001 && (message.result !== undefined || message.error)) {
    return;
  }
});

rl.on("close", () => {
  process.exit(0);
});

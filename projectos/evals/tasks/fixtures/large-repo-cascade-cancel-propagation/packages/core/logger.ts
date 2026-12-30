import type { Clock } from "./clock.ts";
import { systemClock } from "./clock.ts";
import { redactSensitive } from "./redact.ts";

export type LogLevel = "debug" | "info" | "warn" | "error";

export type LogRecord = {
  level: LogLevel;
  at: number;
  message: string;
  data?: Record<string, unknown>;
};

export type Logger = {
  child(bindings: Record<string, unknown>): Logger;
  debug(message: string, data?: Record<string, unknown>): void;
  info(message: string, data?: Record<string, unknown>): void;
  warn(message: string, data?: Record<string, unknown>): void;
  error(message: string, data?: Record<string, unknown>): void;
  records(): readonly LogRecord[];
};

export function createLogger(options?: {
  clock?: Clock;
  redact?: boolean;
}): Logger {
  const clock = options?.clock ?? systemClock();
  const doRedact = options?.redact !== false;
  const lines: LogRecord[] = [];
  return createBoundLogger(lines, clock, doRedact, {});
}

function createBoundLogger(
  lines: LogRecord[],
  clock: Clock,
  doRedact: boolean,
  bindings: Record<string, unknown>,
): Logger {
  function write(
    level: LogLevel,
    message: string,
    data?: Record<string, unknown>,
  ): void {
    const merged = { ...bindings, ...(data ?? {}) };
    const safe = doRedact ? redactSensitive(merged) : deepCopyNoRedact(merged);
    const payload = doRedact ? safe : merged;
    const record: LogRecord = {
      level,
      at: clock.now(),
      message,
    };
    if (Object.keys(payload).length > 0) {
      record.data = payload;
    }
    lines.push(record);
  }
  return {
    child(more) {
      return createBoundLogger(lines, clock, doRedact, {
        ...bindings,
        ...more,
      });
    },
    debug: (m, d) => write("debug", m, d),
    info: (m, d) => write("info", m, d),
    warn: (m, d) => write("warn", m, d),
    error: (m, d) => write("error", m, d),
    records: () => lines,
  };
}

function deepCopyNoRedact(
  value: Record<string, unknown>,
): Record<string, unknown> {
  return { ...value };
}

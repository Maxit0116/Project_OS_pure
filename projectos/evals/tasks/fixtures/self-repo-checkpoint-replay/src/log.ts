import type { Backend, EventRecord } from "./types.ts";

export function createMemoryBackend(): Backend & { _buf: string } {
  const o = {
    _buf: "",
    read() {
      return o._buf;
    },
    append(line: string) {
      o._buf += line;
    },
    appendRaw(chunk: string) {
      o._buf += chunk;
    },
    replace(text: string) {
      o._buf = text;
    },
    bytes() {
      return o._buf.length;
    },
  };
  return o;
}

/** BUG: does not append newline — compact/recover break on glued records. */
export function appendEvent(backend: Backend, record: EventRecord): void {
  backend.append(JSON.stringify(record));
}

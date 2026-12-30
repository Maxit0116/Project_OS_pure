export type Token =
  | { kind: "flag"; name: string; value?: string }
  | { kind: "arg"; value: string };

/** BUG: treats --flag=value incorrectly (keeps '=') and merges short flags wrong. */
export function tokenize(argv: readonly string[]): Token[] {
  const out: Token[] = [];
  for (const raw of argv) {
    if (raw.startsWith("--")) {
      const body = raw.slice(2);
      const eq = body.indexOf("=");
      if (eq >= 0) {
        out.push({ kind: "flag", name: body.slice(0, eq), value: body.slice(eq) }); // BUG: includes '='
      } else {
        out.push({ kind: "flag", name: body });
      }
    } else if (raw.startsWith("-") && raw.length > 1) {
      out.push({ kind: "flag", name: raw.slice(1) });
    } else {
      out.push({ kind: "arg", value: raw });
    }
  }
  return out;
}

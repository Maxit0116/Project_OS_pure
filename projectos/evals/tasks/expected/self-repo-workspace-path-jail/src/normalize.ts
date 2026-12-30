export function normalizePosix(path: string): string {
  const isAbs = path.startsWith("/");
  const parts = path.split("/").filter(Boolean);
  const stack: string[] = [];
  for (const p of parts) {
    if (p === ".") continue;
    if (p === "..") {
      if (stack.length) stack.pop();
      continue;
    }
    stack.push(p);
  }
  const joined = stack.join("/");
  return (isAbs ? "/" : "") + joined;
}

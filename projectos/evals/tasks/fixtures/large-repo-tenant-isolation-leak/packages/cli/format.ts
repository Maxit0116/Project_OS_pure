/** Pretty-print helpers (distractor). */
export function pad(label: string, value: string | number): string {
  return `${label.padEnd(20)} ${value}`;
}

export function lines(items: readonly string[]): string {
  return items.join("\n");
}

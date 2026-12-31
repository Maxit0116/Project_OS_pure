export function fixedClock(isoUtc: string): { now: () => Date } {
  const d = new Date(isoUtc);
  return { now: () => new Date(d.getTime()) };
}

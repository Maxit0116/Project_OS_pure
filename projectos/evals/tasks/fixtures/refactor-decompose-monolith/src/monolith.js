export function compute(n) {
  const clamped = n < 0 ? 0 : n > 100 ? 100 : n;
  return clamped * 2;
}

export function label(n) {
  const clamped = n < 0 ? 0 : n > 100 ? 100 : n;
  return `v=${clamped}`;
}

export function report(n) {
  return `${label(n)} => ${compute(n)}`;
}

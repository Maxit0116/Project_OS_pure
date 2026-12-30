export function clamp(n, min, max) {
  if (n < min) return min;
  if (n > max) return max;
  return n;
}

export function compute(n) {
  return clamp(n, 0, 100) * 2;
}

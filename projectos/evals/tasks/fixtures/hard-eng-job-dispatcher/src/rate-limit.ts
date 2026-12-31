export function createTokenBucket(_rate: number, _perMs: number) {
  return { async take(): Promise<void> {} };
}

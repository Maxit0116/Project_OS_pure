/** BUG: always allows — incomplete deliverable. */
export class RateLimiter {
  allow(_key: string, _cost = 1): boolean {
    return true;
  }
}

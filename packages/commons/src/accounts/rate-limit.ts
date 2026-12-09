/** Counts a try and says whether it's allowed. `forgive` takes back a try that turned out good. */
export type RateLimiter = ((key: string, now?: Date) => boolean) & {
  forgive: (key: string, now?: Date) => void;
};

/**
 * At most `max` tries a key in each window of `windowMs`, kept in memory: one server process serves
 * the admin app. Windows are fixed, starting on the minute, so a key can make up to twice its most
 * across the edge of two, which still slows guessing a password (as Truman 3's).
 */
export function rateLimiter({ max, windowMs }: { max: number; windowMs: number }): RateLimiter {
  const counts = new Map<string, { window: number; count: number }>();
  const allow = (key: string, now = new Date()) => {
    const window = Math.floor(now.getTime() / windowMs);
    // Old windows are dropped as they pass, so the map holds only this one's keys.
    for (const [each, seen] of counts) if (seen.window !== window) counts.delete(each);
    const seen = counts.get(key) ?? { window, count: 0 };
    seen.count += 1;
    counts.set(key, seen);
    return seen.count <= max;
  };
  const forgive = (key: string, now = new Date()) => {
    const seen = counts.get(key);
    if (seen && seen.window === Math.floor(now.getTime() / windowMs) && seen.count > 0) {
      seen.count -= 1;
    }
  };
  return Object.assign(allow, { forgive });
}

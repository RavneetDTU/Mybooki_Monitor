/** Fixed-window in-memory limiter. Per process; adequate for a single admin dashboard. */
export class RateLimiter {
    private readonly hits = new Map<string, { count: number; resetAt: number }>();

    constructor(private readonly limit: number, private readonly windowMs: number, private readonly now: () => number = Date.now) {}

    take(key: string): { allowed: boolean; retryAfterSec: number } {
        const now = this.now();
        if (this.hits.size > 10_000) this.sweep(now);
        const entry = this.hits.get(key);
        if (!entry || entry.resetAt <= now) {
            this.hits.set(key, { count: 1, resetAt: now + this.windowMs });
            return { allowed: true, retryAfterSec: 0 };
        }
        entry.count += 1;
        return { allowed: entry.count <= this.limit, retryAfterSec: Math.ceil((entry.resetAt - now) / 1000) };
    }

    private sweep(now: number) {
        for (const [key, entry] of this.hits) if (entry.resetAt <= now) this.hits.delete(key);
    }
}

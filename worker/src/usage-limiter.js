/**
 * Counts usage so the bot can never outgrow its free allowances.
 *
 * One Durable Object handles every request in order, so the counts are exact
 * (KV, used before, is eventually consistent and allows 1,000 writes a day).
 * It stores daily totals and a salted hash per visitor. It never stores an IP
 * address or a message, and everything resets at midnight UTC.
 */
import { LIMITS } from "../../assets/js/ask-david-config.js";

async function hash(text) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(bytes).slice(0, 12)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export class UsageLimiter {
  constructor(state) {
    this.storage = state.storage;
    this.queue = Promise.resolve();
  }

  // One request at a time, so two visitors can never be counted as one.
  fetch(request) {
    const result = this.queue.then(() => this.handle(request));
    this.queue = result.catch(() => {});
    return result;
  }

  async handle(request) {
    const { action, visitor, mainSpent } = await request.json();
    const now = Date.now();
    const day = new Date(now).toISOString().slice(0, 10);
    const salt = await this.saltFor(day);
    const visitorId = visitor ? await hash(salt + visitor) : null;

    let use = await this.storage.get("use");
    if (!use || use.day !== day) use = { day, main: 0, backup: 0, visitors: {} };
    const result = action === "backup" ? this.takeBackup(use, mainSpent) : this.takeMain(use, visitorId, now);
    await this.storage.put("use", use);
    return Response.json(result);
  }

  async saltFor(day) {
    const saved = await this.storage.get("salt");
    if (saved && saved.day === day) return saved.value;
    const value = crypto.randomUUID();
    await this.storage.put("salt", { day, value });
    return value;
  }

  takeMain(use, visitorId, now) {
    const windowStart = now - LIMITS.visitorWindowSeconds * 1000;
    for (const id of Object.keys(use.visitors)) if (use.visitors[id].since < windowStart) delete use.visitors[id];
    const seen = (use.visitors[visitorId] ||= { since: now, count: 0 });
    if (seen.count >= LIMITS.messagesPerVisitor) return { allowed: false, reason: "visitor" };
    seen.count++;
    if (use.main < LIMITS.answersPerDay) {
      use.main++;
      return { allowed: true, service: "main" };
    }
    return this.takeBackup(use, false);
  }

  takeBackup(use, mainSpent) {
    // Cloudflare said its allowance is gone: stop calling it until tomorrow.
    if (mainSpent) use.main = LIMITS.answersPerDay;
    if (use.backup >= LIMITS.backupAnswersPerDay) return { allowed: false, reason: "daily" };
    use.backup++;
    return { allowed: true, service: "backup" };
  }
}

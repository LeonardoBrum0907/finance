const MAX_FAILURES = 5;
const LOCK_MS = 15 * 60 * 1000;
const MAX_KEYS = 1000;

type Entry = { failures: number; lockedUntil: number };

/**
 * Trava da tela de login do MCP: cinco senhas erradas seguram aquela chave por 15 minutos.
 * Quem chama usa duas chaves por tentativa, o e-mail e o IP, e a tela trava se qualquer uma travar.
 */
export class LoginAttempts {
  private readonly entries = new Map<string, Entry>();

  lockedFor(key: string, now: number): number {
    const entry = this.entries.get(key);
    return entry && entry.lockedUntil > now ? entry.lockedUntil - now : 0;
  }

  fail(key: string, now: number): void {
    if (this.entries.size >= MAX_KEYS && !this.entries.has(key)) this.prune(now);
    const entry = this.entries.get(key) ?? { failures: 0, lockedUntil: 0 };
    entry.failures += 1;
    if (entry.failures >= MAX_FAILURES) {
      entry.failures = 0;
      entry.lockedUntil = now + LOCK_MS;
    }
    this.entries.set(key, entry);
  }

  succeed(key: string): void {
    this.entries.delete(key);
  }

  private prune(now: number): void {
    for (const [key, entry] of this.entries) {
      if (entry.lockedUntil <= now) this.entries.delete(key);
    }
  }
}

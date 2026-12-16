// Token accounting for one provider, fed from each response's headers and usage object. The quota
// is unlimited on a loopback server; otherwise it is what the rate-limit headers last said.
export class TokenMeter {
  constructor() {
    this.used = 0;
    this.reported = false;
    this.remaining = null;
    this.limit = null;
  }

  headers(h) {
    const num = (k) => { const s = h?.get?.(k); const v = Number(s); return s != null && s !== "" && Number.isFinite(v) ? v : null; };
    const remaining = num("x-ratelimit-remaining-tokens");
    if (remaining != null) { this.remaining = remaining; this.limit = num("x-ratelimit-limit-tokens") ?? this.limit; }
  }

  usage(u) {
    const n = u?.total_tokens ?? (u ? (u.prompt_tokens ?? 0) + (u.completion_tokens ?? 0) : 0);
    if (n > 0) { this.used += n; this.reported = true; }
  }

  snapshot(local) {
    const quota = local ? { kind: "unlimited" }
      : this.remaining != null ? { kind: "remaining", remaining: this.remaining, limit: this.limit }
      : { kind: "unknown" };
    return { used: this.reported ? this.used : null, quota };
  }
}

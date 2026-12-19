// HTTP client for the account server's /api/openskydive/* calls (docs/account.md). Answers are
// JSON; a 4xx or 5xx becomes an Error carrying `status` and the server's `code`.
export class AccountApiError extends Error {
  constructor(status, code, message) {
    super(message || code || `HTTP ${status}`);
    Object.assign(this, { status, code: code ?? `http_${status}` });
  }
}

export class AccountApi {
  constructor(base, fetchImpl = globalThis.fetch) {
    this.base = String(base).replace(/\/+$/, "");
    this.fetch = fetchImpl;
  }

  async call(method, path, { token, body, timeoutMs = 15000 } = {}) {
    const headers = { accept: "application/json" };
    if (token) headers.authorization = `Bearer ${token}`;
    if (body !== undefined) headers["content-type"] = "application/json";
    let res;
    try {
      res = await this.fetch(`${this.base}${path}`, {
        method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (e) {
      // undici says only "fetch failed"; its cause (ECONNRESET, ECONNREFUSED, a timeout) says why.
      const why = e.cause?.code ?? e.cause?.message;
      throw new AccountApiError(0, "unreachable", `account server unreachable: ${e.message}${why ? ` (${why})` : ""}`);
    }
    const text = await res.text();
    let data = {};
    try { data = text ? JSON.parse(text) : {}; } catch { data = { message: text.slice(0, 200) }; }
    if (!res.ok) throw new AccountApiError(res.status, data.error, data.message);
    return data;
  }
}

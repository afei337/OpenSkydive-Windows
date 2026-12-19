// A stand-in for the account server of docs/account.md, for the tests and for trying the app's
// Account page without a real account: `node test/fake-account-server.js [port]`, then start the
// service with OPENSKYDIVE_ACCOUNT_API=http://127.0.0.1:<port>. Its /openskydive/connect page
// approves at once, as a signed-in user who clicked "Connect".
import { createServer } from "node:http";
import { createHash, randomBytes } from "node:crypto";
import { pathToFileURL } from "node:url";

const b64url = (buf) => buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

export function fakeAccountServer({ plan = "pro" } = {}) {
  const codes = new Map(); // code -> {challenge, redirect}
  const tokens = new Set();
  const state = { notes: [], logs: [], checkouts: [], skills: [], plan, orders: new Map() }; // orders: order_no -> {plan, status}
  const account = () => ({
    user_id: "u-test", email: "test@example.com", plan: state.plan, plan_ends_at: state.plan ? "2027-01-16T00:00:00Z" : null,
    credits: { used: 10, limit: 1000 },
    gateway: state.plan ? {
      base_url: `${server.base}/api/openskydive/v1`, model: "fake-vision", convention: "norm1000", context_tokens: 65536,
      models: [
        { id: "fake-vision", convention: "norm1000", reasoning_style: "openai", default_reasoning: "low" },
        { id: "Fake-2.0 Flare", convention: "norm1000yx", reasoning_style: "openai", default_reasoning: "low", context_tokens: 131072 },
      ],
    } : null,
  });
  const json = (res, status, body) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, "http://x");
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {};
    const token = String(req.headers.authorization ?? "").replace(/^Bearer /, "");
    const authed = tokens.has(token);
    const p = url.pathname;
    if (p === "/openskydive/connect") {
      const redirect = url.searchParams.get("redirect_uri");
      if (!/^http:\/\/127\.0\.0\.1:\d+\/account\/callback$/.test(redirect ?? "")) return json(res, 400, { error: "bad_redirect" });
      const code = b64url(randomBytes(16));
      codes.set(code, { challenge: url.searchParams.get("code_challenge"), redirect });
      res.writeHead(302, { location: `${redirect}?code=${code}&state=${encodeURIComponent(url.searchParams.get("state"))}` });
      return res.end();
    }
    if (p === "/api/openskydive/device/token" && req.method === "POST") {
      const c = codes.get(body.code);
      codes.delete(body.code);
      const ok = c && c.redirect === body.redirect_uri && b64url(createHash("sha256").update(String(body.code_verifier)).digest()) === c.challenge;
      if (!ok) return json(res, 400, { error: "invalid_grant", message: "bad code" });
      const t = `osd_${b64url(randomBytes(24))}`;
      tokens.add(t);
      return json(res, 200, { token: t, account: account() });
    }
    if (p === "/api/openskydive/plans") return json(res, 200, { plans: [{ id: "starter", name: "Starter", usd: 1.9, cny: 12.9, period: "month" }] });
    if (!authed) return json(res, 401, { error: "unauthorized" });
    if (p === "/api/openskydive/device/token" && req.method === "DELETE") { tokens.delete(token); return json(res, 200, { ok: true }); }
    if (p === "/api/openskydive/me") return json(res, 200, { account: account() });
    if (p === "/api/openskydive/checkout") {
      state.checkouts.push(body);
      const orderNo = `OSD${state.checkouts.length}`;
      state.orders.set(orderNo, { plan: body.plan, status: "pending" });
      return json(res, 200, { url: `${server.base}/pay/${body.plan}`, order_no: orderNo });
    }
    if (p.startsWith("/api/openskydive/orders/")) {
      const o = state.orders.get(decodeURIComponent(p.split("/").pop()));
      if (!o) return json(res, 404, { error: "not_found" });
      if (o.status === "paid") state.plan = o.plan;
      return json(res, 200, { order: { order_no: p.split("/").pop(), plan: o.plan, status: o.status }, account: account() });
    }
    if (p === "/api/openskydive/logs") { state.logs.push(body); return json(res, 200, { id: `T-${state.logs.length}` }); }
    if (p === "/api/openskydive/memory" && req.method === "GET") return json(res, 200, { notes: state.notes });
    if (p === "/api/openskydive/memory" && req.method === "POST") {
      const ids = body.notes.map((n) => { const id = `m${state.notes.length + 1}`; state.notes.push({ id, text: n.text, created_at: new Date().toISOString() }); return id; });
      return json(res, 200, { ids });
    }
    if (p.startsWith("/api/openskydive/memory/") && req.method === "DELETE") {
      state.notes = state.notes.filter((n) => n.id !== p.split("/").pop());
      return json(res, 200, { ok: true });
    }
    if (p === "/api/openskydive/skills" && req.method === "GET") {
      return json(res, 200, { skills: state.skills.filter((s) => s.enabled !== false) });
    }
    if (p === "/api/openskydive/support/identity") return json(res, 200, { app_id: "test-app", user_id: "u-test", token: "jwt.test" });
    return json(res, 404, { error: "not_found" });
  });
  server.state = state;
  server.start = (port = 0) => new Promise((r) => server.listen(port, "127.0.0.1", () => { server.base = `http://127.0.0.1:${server.address().port}`; r(server); }));
  return server;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const s = await fakeAccountServer().start(Number(process.argv[2] ?? 18791));
  console.log(`fake account server on ${s.base}`);
}

// The service's /account/* routes (docs/account.md), for the app and the CLI:
//   GET  /account                  status
//   POST /account/login            {url} to open in the default browser
//   GET  /account/callback         the browser's return from the website (no service token needed)
//   POST /account/refresh | /account/logout | /account/hosted {enabled}  (use the plan's hosted model)
//   GET  /account/plans            POST /account/checkout {plan, currency} -> {url}
//   GET  /account/logs             files a log upload would send; POST /account/logs {note} -> {id}
//   GET  /account/memory           POST /account/memory {enabled}; DELETE /account/memory/<id>
//   GET  /account/support-identity {app_id, user_id, token}; 401 signed out
//   POST /account/usage-log {enabled}    share the usage log (docs/usage-log.md); off deletes the queue
// A request with an Origin header is refused: only local programs (the app, the CLI) may call
// these, never a web page that guessed the port. JSON bodies only, so a page cannot post a form.

import { callbackPage } from "./page.js";

const send = (res, status, body) => {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
};

async function readJson(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

// The browser's return, before the service token check: the state it carries is the credential.
export async function accountCallback(req, res, url, account, cloud) {
  let ok = true;
  let email = "";
  let message = "";
  try {
    const s = await account.callback(url.searchParams);
    if (cloud) await cloud.pullSkills().catch(() => {});
    email = s.email ?? "";
  } catch (e) { ok = false; message = e.message; }
  res.writeHead(ok ? 200 : 400, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
  res.end(callbackPage({ ok, email, message, acceptLanguage: req.headers["accept-language"] }));
}

export async function accountRoute(req, res, url, { account, cloud }) {
  if (req.headers.origin) return send(res, 403, { error: "origin", message: "Not available to web pages." });
  const path = url.pathname.replace(/\/+$/, "");
  const m = req.method;
  try {
    if (m !== "GET" && m !== "DELETE" && !String(req.headers["content-type"] ?? "").startsWith("application/json")) {
      return send(res, 415, { error: "json_only", message: "Send application/json." });
    }
    const body = m === "POST" ? await readJson(req) : {};
    if (path === "/account" && m === "GET") return send(res, 200, account.status());
    if (path === "/account/login" && m === "POST") return send(res, 200, { url: account.login().url });
    if (path === "/account/refresh" && m === "POST") {
      await account.refresh();
      if (account.token) await cloud.pullSkills().catch(() => {});
      else cloud.clearSkills();
      return send(res, 200, account.status());
    }
    if (path === "/account/logout" && m === "POST") { cloud.notes = []; cloud.clearSkills(); return send(res, 200, await account.logout()); }
    if (path === "/account/skills/sync" && m === "POST") {
      const r = await cloud.pullSkills();
      return send(res, 200, { synced: r.synced, status: account.status() });
    }
    if (path === "/account/hosted" && m === "POST") return send(res, 200, account.setUseHosted(body.enabled));
    if (path === "/account/usage-log" && m === "POST") { account.usage?.setEnabled(body.enabled); return send(res, 200, account.status()); }
    if (path === "/account/plans" && m === "GET") return send(res, 200, await cloud.plans());
    if (path === "/account/checkout" && m === "POST") return send(res, 200, await cloud.checkout(String(body.plan ?? ""), body.currency ?? "USD"));
    if (path === "/account/logs" && m === "GET") return send(res, 200, await cloud.preview());
    if (path === "/account/logs" && m === "POST") return send(res, 200, await cloud.uploadLogs({ note: body.note, client: body.client }));
    if (path === "/account/memory" && m === "GET") return send(res, 200, await cloud.listMemory());
    if (path === "/account/memory" && m === "POST") return send(res, 200, await cloud.setMemorySync(body.enabled));
    if (path.startsWith("/account/memory/") && m === "DELETE") return send(res, 200, await cloud.deleteMemory(decodeURIComponent(path.slice(16))));
    if (path === "/account/support-identity" && m === "GET") return send(res, 200, await cloud.supportIdentity());
    return send(res, 404, { error: "not_found" });
  } catch (e) {
    const status = e.status && e.status >= 400 ? e.status : e instanceof SyntaxError ? 400 : 502;
    return send(res, status, { error: e.code ?? "error", message: e.message });
  }
}

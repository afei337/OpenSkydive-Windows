// OpenSkydive feedback relay: receives {type, text, content, version} from the HUD feedback
// window and creates a GitHub Issue in REPO. The GitHub token stays here (Cloudflare secret),
// never in the desktop client.

const MAX_TEXT = 4000;
const MAX_CONTENT = 12000;

function corsHeaders() {
  return {
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "POST, OPTIONS",
    "access-control-allow-headers": "content-type",
  };
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...corsHeaders() },
  });
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders() });
    if (request.method === "GET") return json({ ok: true, service: "openskydive-feedback" });
    if (request.method !== "POST") return json({ ok: false, error: "method not allowed" }, 405);
    if (!env.GITHUB_TOKEN) return json({ ok: false, error: "server not configured: GITHUB_TOKEN secret is missing" }, 500);

    let body;
    try { body = await request.json(); } catch { return json({ ok: false, error: "invalid JSON body" }, 400); }
    const type = ["问题反馈", "功能建议", "其他"].includes(body.type) ? body.type : "问题反馈";
    const text = String(body.text ?? "").trim();
    if (!text) return json({ ok: false, error: "feedback text is required" }, 400);
    if (text.length > MAX_TEXT) return json({ ok: false, error: "feedback text is too long" }, 400);
    const content = String(body.content ?? "").trim();
    const title = `[反馈] ${type} - ${text.replace(/\s+/g, " ").slice(0, 40)}`;
    const issueBody = (content || text).slice(0, MAX_CONTENT);
    const repo = env.REPO || "afei337/OpenSkydive-Windows";

    let res;
    try {
      res = await fetch(`https://api.github.com/repos/${repo}/issues`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${env.GITHUB_TOKEN}`,
          accept: "application/vnd.github+json",
          "x-github-api-version": "2022-11-28",
          "user-agent": "openskydive-feedback-worker",
          "content-type": "application/json",
        },
        body: JSON.stringify({ title, body: issueBody }),
      });
    } catch (e) {
      return json({ ok: false, error: "GitHub request failed: " + (e?.message || e) }, 502);
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return json({ ok: false, error: data.message || `GitHub HTTP ${res.status}` }, 502);
    return json({ ok: true, number: data.number, issue_url: data.html_url });
  },
};

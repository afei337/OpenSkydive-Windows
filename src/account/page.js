// The page the browser shows on its return from the website's sign-in (GET /account/callback).
// It matches the website's OpenSkydive sign-in card (marsdata.ai, DesktopAuthPanel): the Silk still behind a
// white 24 px rounded card, 340 px of content inside 40/32 px padding, the 84 px app icon centred above a
// 32 px title, grey pills and the orange 48 px capsule button. English, Simplified or Traditional Chinese
// from the browser's Accept-Language. Assets: ./assets (Silk stills from Mars CRM web/public/silk).
import { readFileSync } from "node:fs";

const asset = (name, type) => `data:${type};base64,${readFileSync(new URL(`./assets/${name}`, import.meta.url)).toString("base64")}`;
const ICON = asset("icon.png", "image/png");
const SILK_DAY = asset("day.webp", "image/webp");
const SILK_NIGHT = asset("night.webp", "image/webp");

const COPY = {
  en: {
    okTitle: "OpenSkydive is connected", failTitle: "Sign-in did not finish",
    okBody: "You can close this tab and return to OpenSkydive.", failBody: "Return to OpenSkydive and try again.",
    signedIn: "Signed in as", button: "Open OpenSkydive",
  },
  "zh-Hans": {
    okTitle: "OpenSkydive 已连接", failTitle: "登录未完成",
    okBody: "可以关闭此页，回到 OpenSkydive。", failBody: "请回到 OpenSkydive 重试。",
    signedIn: "已登录", button: "打开 OpenSkydive",
  },
  "zh-Hant": {
    okTitle: "OpenSkydive 已連線", failTitle: "登入未完成",
    okBody: "可以關閉此頁，回到 OpenSkydive。", failBody: "請回到 OpenSkydive 重試。",
    signedIn: "已登入", button: "開啟 OpenSkydive",
  },
};

export function pageLanguage(acceptLanguage = "") {
  const first = String(acceptLanguage).split(",")[0].trim().toLowerCase();
  if (!first.startsWith("zh")) return "en";
  return /hant|-tw|-hk|-mo/.test(first) ? "zh-Hant" : "zh-Hans";
}

const escape = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// Colours are Mars CRM tokens: bg-canvas, bg-control, text-primary/secondary, accent-orange, status colours.
const STYLE = `:root{--canvas:#fff;--control:#f2f2f7;--text:#171719;--muted:#6e6e73;--orange:#ff8a00;--ok:#34c759;--fail:#ff3b30;--silk:url(${SILK_DAY})}
@media(prefers-color-scheme:dark){:root{--canvas:#121212;--control:#2c2c2e;--text:#f2f2f7;--muted:#aeaeb2;--ok:#30d158;--fail:#ff453a;--silk:url(${SILK_NIGHT})}}
*{box-sizing:border-box}html,body{margin:0;min-height:100%}
body{background:#000 var(--silk) center/cover no-repeat fixed;color:var(--text);
font:16px/23px -apple-system,BlinkMacSystemFont,"SF Pro Text","PingFang SC","PingFang TC",system-ui,sans-serif;-webkit-font-smoothing:antialiased}
main{min-height:100dvh;display:flex;padding:65px 16px}
.card{box-sizing:content-box;width:min(340px,calc(100% - 96px));margin:auto;padding:40px 32px;border-radius:24px;
background:var(--canvas);display:flex;flex-direction:column;align-items:center;text-align:center}
.card img{width:84px;height:84px;margin-bottom:16px}
h1{margin:0;font-size:32px;line-height:34px;font-weight:600}
p{margin:8px 0 0;font-size:14px;line-height:20px;color:var(--muted)}
.pill{display:inline-flex;align-items:center;gap:8px;max-width:100%;min-height:36px;margin-top:24px;padding:8px 16px;
border-radius:999px;background:var(--control);font-size:14px;line-height:20px;text-align:left;overflow-wrap:anywhere}
.pill i{flex:none;width:8px;height:8px;border-radius:50%;background:var(--ok)}.pill.fail{border-radius:18px}.pill.fail i{background:var(--fail)}
.button{display:flex;align-items:center;justify-content:center;width:100%;min-height:48px;margin-top:24px;padding:0 14px;border-radius:999px;
background:var(--orange);color:#fff;font-size:14px;font-weight:600;text-decoration:none}
.button:active{opacity:.8}
@media(max-width:480px){main{padding:24px 16px}.card{box-sizing:border-box;width:100%;padding:40px 16px}h1{font-size:28px;line-height:32px}}`;

/** The callback page: `ok` after a finished sign-in, with `email` when the account has one; else `message`. */
export function callbackPage({ ok, email = "", message = "", acceptLanguage = "" }) {
  const lang = pageLanguage(acceptLanguage);
  const c = COPY[lang];
  const pill = ok
    ? `<span class="pill"><i></i>${email ? `${c.signedIn} ${escape(email)}` : c.signedIn}</span>`
    : message ? `<span class="pill fail"><i></i>${escape(message)}</span>` : "";
  return `<!DOCTYPE html><html lang="${lang}"><head><meta charset="utf-8"><title>OpenSkydive</title>
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark">
<link rel="icon" href="${ICON}"><style>${STYLE}</style></head><body><main>
<section class="card"><img src="${ICON}" alt="OpenSkydive" width="84" height="84">
<h1>${ok ? c.okTitle : c.failTitle}</h1><p>${ok ? c.okBody : c.failBody}</p>${pill}
<a class="button" href="openskydive://settings">${c.button}</a></section>
</main></body></html>`;
}

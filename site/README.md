# OpenSkydive homepage

Live at <https://openskydive.bot>. A static page with no build step and no external fonts or libraries:
`index.html`, `style.css`, `assets/` and `CNAME`, in three languages (see Languages). Its own scripts are
`nav.js` and `nav.css`, the top navigation (below), `theme.js`, the scroll reveal of stats and chart rows, and `showcase.js`, the hero showcase (home pages only).
The one outside script is the Intercom support launcher (`support.js` on the home and pricing pages; workspace `ehh8276t`, loaded after `load`): it boots
as a visitor only, takes `--orange` as its colour and follows the theme switch; the shared workspace brand in its header is swapped for “OpenSkydive Support”
(exact text match only; “OpenSkydive 客服” on the Chinese pages, whose messenger follows `<html lang>`). Signed-in support is in the app.
It has five parts: the introduction with the showcase (three demos behind tabs, 剪映 five cursors, Excel five cursors and the Notes drawing; each plays once and hands over to the next, the active tab's underline fills as it plays, playback pauses off screen, and reduced motion shows posters with controls instead), a scrolling wall of the clients checked end to end
(each client's icon and name, the list twice in one CSS-animated track; hover pauses it, reduced motion shows one still list), the background-mode demo, how it works (with the
measured numbers and two comparison charts in HTML bars that take their colours from the theme variables), and
getting started.

## Languages

Every page exists in English (the site root), Simplified Chinese (`zh-CN/`) and Traditional Chinese (`zh-TW/`,
Taiwan wording), as separate static HTML so crawlers and AI search read each language without script:

| Page | English | 简体中文 | 繁體中文 |
|---|---|---|---|
| Home | `index.html` | `zh-CN/index.html` | `zh-TW/index.html` |
| Wiki | `wiki.html` | `zh-CN/wiki.html` | `zh-TW/wiki.html` |
| Context hub | `context-hub.html` | `zh-CN/context-hub.html` | `zh-TW/context-hub.html` |
| Benchmarks | `benchmarks.html` | `zh-CN/benchmarks.html` | `zh-TW/benchmarks.html` |
| Pricing | `pricing.html` | `zh-CN/pricing.html` | `zh-TW/pricing.html` |

- A new page ships in all three languages at once, with the same file name in each folder. Chinese wording follows
  `README.zh-CN.md` and `README.zh-TW.md` (命令栏 / 指令列, 后台 / 背景, 辅助功能 / 輔助使用); do not translate word for word.
- Each page has `<html lang>` (`en`, `zh-CN`, `zh-TW`), a canonical to itself, `hreflang` links to all three
  versions plus `x-default` to English, and `og:locale` with the other two as `og:locale:alternate`. Its FAQ and
  other JSON-LD are in the page's own language.
- The top navigation follows the Mars CRM landing header and is the same on every page: the brand on the left, five
  page links centred (How it works, Get started, Benchmarks, Context hub, Pricing; the current page is marked with
  `aria-current="page"`), and on the right the language menu (`<details class="lang">`: the current language's short
  code, EN / 简 / 繁, and a chevron), the GitHub mark and the Console pill. Past most of the first screen the bar
  becomes a glass capsule. Below 1100px `nav.js` moves the links into a full-screen menu with language and theme rows.
  The theme switch (Auto, Dark, Light) sits in the footer and in that menu: Auto follows `prefers-color-scheme`, Dark
  and Light pin `<html data-theme>` and `localStorage` (`theme`); `nav.js` sends a `themechange` event that
  `support.js` passes to Intercom. Language links store the choice in `localStorage` (`lang`) and keep the `#anchor`.
  The site never redirects by browser language.
- Pages in `zh-CN/` and `zh-TW/` reference shared files from the root (`/style.css`, `/nav.css`, `/nav.js`, `/assets/…`, `/theme.js`);
  English pages keep relative paths.
- `pricing.js` defaults to yuan on the Simplified Chinese page (and for a zh-CN browser on the English page), US
  dollars otherwise, until the visitor picks one.
- `bench/site.js` regenerates the tool chart and the benchmarks page in every language; its text is in
  `bench/site-strings.js`. It keeps each benchmarks page's head and footer and rewrites only the description, the
  Dataset JSON-LD and `<main>`.
- `sitemap.xml` lists every language version with `xhtml:link` alternates; `llms.txt` lists the Chinese pages.

## Preview

```sh
npx --yes serve site                          # http://localhost:3000
```

Check a change at 1440 px and at a 390 px phone viewport (no horizontal scroll), in both themes and all three languages (Playwright
`colorScheme: "light" | "dark"`). Colours come from the custom properties at the top of `style.css`; never hardcode one. Headless Chrome's
`--window-size` cannot go below about 500 px, so use a real mobile viewport (Playwright `viewport` +
`isMobile`) for the phone check.

## Keep it true

Every claim on the page comes from the repository `README.md`. When one of these changes, update the page with it:

| Page section | Source |
|---|---|
| Introduction, background mode | `README.md` "Features", "Background mode", "Product interface" |
| How it works cards | `README.md` "Features", "Our own kernel" |
| Numbers | `README.md` "Speed against traditional computer use" and its tool comparison table |
| Chart "One call per intent vs a model turn per click" | `README.md` "Measured" table, headless Claude row (medians of 4 runs, 2026-12-15); same numbers as `docs/charts/build.js` `LOOP`. Bar length is each value over the step-by-step value |
| Chart "Same background tasks, three computer-use tools" | `bench/compare/results/tools/<backend>.json` read with `loadTools` from `docs/charts/tools.js` (median `wallMs` of 3 runs, run of 2026-12-16 SGT); bar length is ms / 5000. The table under it is the README tool comparison table (runs passed, fastest of the three, event taps). Re-read the medians with that loader when the results change |
| Pricing page (`pricing.html`, `pricing.css`, `pricing.js`, `pricing-field.js`) | `README.md` "Account and plans"; prices and monthly credits also in `docs/account.md` "Plans" and `src/account/cloud.js` `FALLBACK_PLANS`. The page reads live prices, credits and cloud storage (`storage_gb`: Starter 1, Pro 20, Max 100) from `GET /api/openskydive/plans` and keeps its own numbers when that fails; the server enforces storage (MarsDataAI `openskydive_plan.storage_gb`, founder 2026-12-17). Layout follows the MarsDataAI pricing page: cards on shared rows, the chosen card (Pro by default; tabs on phones) with the rising glyph field of `pricing-field.js` (canvas, paused off screen, still with reduced motion), then the comparison table whose only differing rows are usage |
| Console link (every page's nav, after Pricing) | `docs/account.md` "Web console": `https://openskydive.bot/console/usage`. Hidden on phones with the other plain nav links |
| Context hub page (`context-hub.html` and its translations) | `docs/context-hub.md`; keep its status line true to what ships (today: long-term memory for the command bar only). Its FAQ text is repeated in the page's FAQPage JSON-LD; change both together, in every language |
| Client wall (under the introduction) | `README.md` "Supported platforms" (only clients marked Verified); edit both copies of the list in every language |
| Get started | `README.md` "Quick start" |
| Mac and Windows download (hero buttons and the Get started line, home pages only) | `download.js` shows both downloads to every desktop visitor (Mac, Windows, Linux user agents; not phones or iPad): the visitor's own platform is the primary pill with its note (`Macintosh` with at most one touch point = Mac, `Windows NT` = Windows, its button moved first), the other platform a ghost pill, View on GitHub a ghost pill; Linux visitors get both as ghost pills. The links are `https://github.com/Mars-CRM-Agent/OpenSkydive/releases/latest/download/OpenSkydive.dmg` and `…/OpenSkydive-Setup.exe`, which `node bin/release.js publish` keeps pointing at the newest release (`docs/releasing.md`). Phones and tablets keep View on GitHub and Get started |

## Assets

Every demo video ships in two takes, light and dark (founder 2026-12-17: a white sheet in the middle of the dark page
glares, so dark-theme visitors get a dark take). Record the same flow twice, once with macOS Appearance on Light and
once on Dark (System Settings › Appearance; Excel, Notes and TextEdit follow it; an app with a fixed dark UI such as
剪映 still gets its own dark-desktop take), then cut both with the same crop, speed and encoder settings. Name the dark
files `<name>-dark.mp4` and `<name>-dark.jpg` beside the light ones and mark the `<video>` in every language with
`data-src-dark` and `data-poster-dark`; `theme.js` plays the take that matches the page's theme (Auto, Dark or Light)
and swaps it, keeping the play position, when the theme changes. A video without those attributes plays its light take
in both themes.

| File | Source |
|---|---|
| `assets/openskydive-512.png`, `assets/favicon-64.png` | `design/icon/AppIcon.appiconset/` (`icon_256x256@2x`, `icon_32x32@2x`) |
| `assets/demo/demo-notes-pelican.mp4` | the original English Notes take (Mars_studio `projects/202612-openskydive-talk/material/screen/en-r1-pelican.mov`, 4096x2304, 120 fps, not in this repository) from 0.8 s, with the speed-ups of `docs/images/demo-notes-pelican.gif` (0-11.3 s at 3x, 11.3-59.7 at 16x, 59.7-93.7 at 4x, 93.7-103.6 at 2x, 2 s hold). Framed 16:9 so it fills the showcase: crop 2987:1680:245:10 centred on the Notes window (x 723-2753, top 49), 2048x1152; the window stays sharp through a rounded-rect alpha mask, and the real wallpaper around it is blurred (scaled to 256x144, `gblur` sigma 5, scaled back, brightness -0.05, saturation 0.85), which also hides the desktop widget, menu bar and icons. 30 fps, `h264_videotoolbox -q:v 62`, faststart |
| `assets/demo/demo-background-calculator.mp4` | the original English background take (5120x2880, not in this repository): crop 2470:1470:820:100 as the GIF, 1760x1048, 30 fps, same encoder settings |
| `assets/demo/demo-jianying-five-cursors.mp4`, `-en.mp4`, `-zh-tw.mp4` | Simplified Chinese (2026-12-17 multi-cursor talk takes) plus English (spoken command-bar prompt with a live voice waveform) and Traditional Chinese (typed prompt) Retina 2× (5120×2880) retakes, five localized cursors, and a 2× push-in on the native 5K five-cursor drag; 2048×1152, 30 fps, `h264_videotoolbox -q:v 65`, faststart |
| `assets/demo/demo-excel-five-cursors.mp4`, `-en.mp4`, `-zh-tw.mp4` | Simplified Chinese, English (ARR in $B), and Traditional Chinese (Taiwan wording) Retina 2× (3840×2160) takes with five localized cursors; 2048×1090, 30 fps, `h264_videotoolbox -q:v 70`, faststart |
| `assets/demo/demo-jianying-five-cursors*.jpg`, `demo-excel-five-cursors*.jpg` | frame at 18 s (pushed in on the five cursors) and the last frame of their MP4s |
| `assets/demo/demo-notes-pelican.jpg` | frame at 20.5 s of its MP4 (drawing finished) |
| `assets/demo/demo-background-calculator.jpg` | last frame of its MP4 |
| `assets/clients/*` | each client's own mark, shown beside its name on the client wall (36 px, rounded by `style.css`). PNGs are the macOS app icons of WorkBuddy, Doubao, Grok Bot and Cindy (icon area cropped, 96 px) and Hermes Agent (`assets/icon-master.svg` in its repository, 96 px); SVGs are the published marks of Claude, DeepSeek, OpenCode, Oh My Pi and OpenClaw, set on a square tile. A new verified client gets its icon here too |

## Deploy

The Cloud Build trigger `osd-site` (`ci/gcp/site.sh`, [docs/ci.md](../docs/ci.md)) publishes `site/` on every push to
`main` that touches it: it syncs the folder to `gs://mars-crm-public-media/openskydive-site` in our GCP project.
To publish again without a push, run `ci/gcp/run.sh site <sha on main>`.
The openskydive.bot edge (our production load balancer, `136.82.3.221`; `www` redirects to the apex) serves those
files and routes `/console/*`, `/openskydive/connect`, `/openskydive/checkout` and the account API to the MarsDataAI
web app, so a visitor never leaves openskydive.bot. The pricing page reads plans and links checkout on
`https://openskydive.bot` (`pricing.js`). `pages.yml` and `CNAME` are left from the GitHub Pages period.

## Search engines

`sitemap.xml` lists every public page and `robots.txt` points at it. Add a `<url>` (with `lastmod` and the three
`xhtml:link` alternates plus `x-default`) for each language of a new page, and bump `lastmod` when a page's content changes.

`indexnow-15bd2c83dbbbae18cac32530bcfd8136.txt` is the IndexNow key file (the same public key as marsdata.ai):
maintainers push new and changed sitemap URLs to IndexNow (Bing, Yandex, Naver, Seznam) with it.
`BingSiteAuth.xml` and `google0d5c67fcd1ef3af7.html` verify the site in Bing Webmaster Tools and Google Search Console;
keep both, or the site loses its verification.

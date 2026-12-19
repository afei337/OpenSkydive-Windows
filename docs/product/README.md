# Official OpenSkydive product documentation

`openskydive-guide.md` (capabilities, virtual cursors, background and active modes, multi-agent MCP,
specialized workflows and Context hub) and `openskydive-settings.md` (permissions, command bar,
shortcuts, voice input, models, in-place settings, platforms and troubleshooting) are the authored
sources for OpenSkydive's self-knowledge tool (`product_docs`), the website Wiki (`/wiki.html`,
`/zh-CN/wiki.html`, `/zh-TW/wiki.html`) and customer support (`Mars_support/knowledge/openskydive/`).

## Authoring rules

- Keep an ISO `<!-- updatedAt: YYYY-MM-DD -->` comment and stable second-level (`##`) section titles.
- Each section begins with `<!-- keywords: ... -->` carrying Simplified Chinese, Traditional Chinese
  and English search terms. `src/agent/product-docs.js` strips keyword comments before returning a
  section to a model and also matches Chinese character bigrams.
- Describe verified current behavior only; verify against source before changing a section.
- Do not include internal hostnames, private paths, credentials, test accounts, unverified roadmap
  dates or customer data.
- Keep each document concise (aim for 200 lines or fewer, hard limit 300).

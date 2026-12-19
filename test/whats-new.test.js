// The What's New feed (app/WhatsNew/whats-new.json) the macOS app shows: every update has its copy in each
// interface language and, when it has a shot, a screenshot per language (app/whats-new-shots.js writes them).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { LANGUAGES, largestWindow } from "../app/whats-new-shots.js";

const DIR = fileURLToPath(new URL("../app/WhatsNew/", import.meta.url));
const feed = JSON.parse(readFileSync(join(DIR, "whats-new.json"), "utf8"));
const items = feed.releases.flatMap((r) => r.items);

test("releases are dated, newest first, and not empty", () => {
  assert.ok(feed.releases.length > 0);
  for (const r of feed.releases) {
    assert.match(r.version, /^\d+\.\d+\.\d+$/);
    assert.match(r.date, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(r.items.length > 0, `${r.version} has no updates`);
  }
  const dates = feed.releases.map((r) => r.date);
  assert.deepEqual(dates, [...dates].sort().reverse());
});

test("every update has a unique slug, a known tag and its copy in every language", () => {
  assert.equal(new Set(items.map((i) => i.slug)).size, items.length);
  for (const i of items) {
    assert.match(i.slug, /^[a-z0-9-]+$/);
    assert.ok(["new", "improved", "fixed"].includes(i.tag), `${i.slug}: tag ${i.tag}`);
    for (const field of ["heading", "lead", "body"].filter((f) => f !== "body" || i.body)) {
      for (const lang of LANGUAGES) assert.ok(i[field]?.[lang]?.trim(), `${i.slug}: ${field} lacks ${lang}`);
    }
  }
});

test("every update with a shot ships its screenshot in every language", () => {
  for (const i of items.filter((i) => i.shot)) {
    assert.equal(i.shot[0], "--show", `${i.slug}: a shot opens a surface`);
    for (const lang of LANGUAGES) assert.ok(existsSync(join(DIR, `${i.slug}.${lang}.webp`)), `${i.slug}.${lang}.webp`);
  }
});

test("the shot tool captures the largest window the app listed", () => {
  assert.equal(largestWindow("running 12 NSPanel 600x120 key=false\nrunning 13 NSWindow 64x64 key=false\n"), 12);
  assert.equal(largestWindow(""), undefined);
});

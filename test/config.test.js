import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig, DEFAULT_PROVIDER } from "../src/config.js";
import { saveAgentSettings } from "../src/agent/settings.js";

function tmpConfig(raw) {
  const file = join(mkdtempSync(join(tmpdir(), "osd-cfg-")), "config.json");
  writeFileSync(file, typeof raw === "string" ? raw : JSON.stringify(raw, null, 2));
  return file;
}

test("loadConfig recovers when persisted provider name no longer matches providers[]", () => {
  const file = tmpConfig({
    provider: "zen",
    providers: [{ name: "deepseek", baseUrl: "https://api.deepseek.com/v1", model: "deepseek-chat", convention: "norm1000", stream: true }],
  });
  const cfg = loadConfig({ OPENSKYDIVE_CONFIG: file });
  assert.equal(cfg.provider.name, "deepseek");
  assert.match(cfg.configWarning ?? "", /zen/);
});

test("loadConfig still throws when explicit OPENSKYDIVE_PROVIDER env is missing", () => {
  const file = tmpConfig({
    provider: "deepseek",
    providers: [{ name: "deepseek", baseUrl: "https://api.deepseek.com/v1", model: "deepseek-chat", convention: "norm1000", stream: true }],
  });
  assert.throws(() => loadConfig({ OPENSKYDIVE_CONFIG: file, OPENSKYDIVE_PROVIDER: "missing" }), /provider "missing" not in/);
});

test("loadConfig recovers from empty providers array, corrupt JSON, BOM, and bad file convention", () => {
  const emptyFile = tmpConfig({ provider: "zen", providers: [] });
  const emptyCfg = loadConfig({ OPENSKYDIVE_CONFIG: emptyFile });
  assert.equal(emptyCfg.provider.name, DEFAULT_PROVIDER.name);

  const corruptFile = tmpConfig("{ not valid json");
  const corruptCfg = loadConfig({ OPENSKYDIVE_CONFIG: corruptFile });
  assert.equal(corruptCfg.provider.name, DEFAULT_PROVIDER.name);
  assert.ok(corruptCfg.configError, "reports configError for corrupt JSON");

  const bomFile = tmpConfig("\uFEFF" + JSON.stringify({
    provider: "custom",
    providers: [{ name: "custom", baseUrl: "http://127.0.0.1:8130/v1", model: "m", convention: "norm1000" }],
  }));
  assert.equal(loadConfig({ OPENSKYDIVE_CONFIG: bomFile }).provider.name, "custom");

  const badConvFile = tmpConfig({
    provider: "custom",
    providers: [{ name: "custom", baseUrl: "http://127.0.0.1:8130/v1", model: "m", convention: "bogus" }],
  });
  const badConvCfg = loadConfig({ OPENSKYDIVE_CONFIG: badConvFile });
  assert.equal(badConvCfg.provider.convention, "norm1000");
  assert.throws(
    () => loadConfig({ OPENSKYDIVE_CONFIG: bomFile, OPENSKYDIVE_CONVENTION: "bogus" }),
    /convention must be one of/,
  );
});

test("saveAgentSettings handles BOM and does not overwrite corrupt config.json", () => {
  const bomFile = tmpConfig("\uFEFF" + JSON.stringify({ provider: "q", providers: [DEFAULT_PROVIDER] }));
  const rt = { cfg: { file: bomFile, provider: DEFAULT_PROVIDER, providers: [DEFAULT_PROVIDER], agent: {} } };
  saveAgentSettings(rt, { decider: "local" });
  assert.equal(JSON.parse(readFileSync(bomFile, "utf8")).agent.decider, "local");

  const corruptFile = tmpConfig("{ broken");
  const rtCorrupt = { cfg: { file: corruptFile, provider: DEFAULT_PROVIDER, providers: [DEFAULT_PROVIDER], agent: {} } };
  saveAgentSettings(rtCorrupt, { decider: "local" });
  assert.equal(readFileSync(corruptFile, "utf8"), "{ broken", "corrupt file is preserved untouched");
});

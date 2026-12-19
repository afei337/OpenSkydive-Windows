// Scenario modules come from scenarios/ (the fixtures: {id, apps, instruction, setup, readback,
// reset}); a module in standin/ (not kept in the repository) is used only while scenarios/ has
// none for that id. `app` (one bundle id) is accepted as well as `apps`. A scenario that sets
// `ownsAppearance` keeps the appearance its setup chooses; `park: false` leaves its windows alone.
const tryImport = async (rel) => {
  const url = new URL(rel, import.meta.url);
  try { return await import(url); } catch (e) {
    if (e.code === "ERR_MODULE_NOT_FOUND" && String(e.message).includes(url.pathname)) return null;
    throw e;
  }
};

export async function loadScenario(id) {
  for (const dir of ["../scenarios/", "../standin/"]) {
    const m = await tryImport(`${dir}${id}.js`);
    if (!m) continue;
    const s = m.default ?? m;
    const apps = [s.apps ?? s.app ?? []].flat().filter(Boolean);
    for (const f of ["setup", "readback", "reset"]) if (typeof s[f] !== "function") throw new Error(`scenario ${id}: no ${f}()`);
    return { ...s, id: s.id ?? id, apps, source: dir.includes("standin") ? "standin" : "scenarios" };
  }
  throw new Error(`no scenario module for ${id} in scenarios/ or standin/`);
}

// Scenario ids in their published order: scenarios/index.js (SCENARIOS) when it loads, else none.
export async function scenarioOrder() {
  const m = await tryImport("../scenarios/index.js").catch(() => null);
  const list = m?.SCENARIOS ?? m?.order ?? m?.ids ?? m?.scenarios ?? m?.default;
  if (!Array.isArray(list)) return [];
  return list.map((x) => (typeof x === "string" ? x : x?.id)).filter(Boolean);
}

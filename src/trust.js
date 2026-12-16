// `openskydive trust`: list, allow or revoke the apps the executor may control. The executor already
// approves an app a task names (src/executor/approvals.js); this is the manual form, for setup
// scripts and tests that clean up after themselves. Apps are keyed by bundle id on macOS and by
// lower-case image name or AppUserModelID on Windows (src/platform/).
import { approve, revoke, listApproved } from "./executor/approvals.js";
import { platform } from "./platform/index.js";

// The approvals key of an app argument: on macOS a bundle id as given, or the id inside an .app path.
export function bundleIdOf(arg, os = platform) { return os.appId(arg); }

export function trust([action, app], { path, log = console.log, os = platform } = {}) {
  try {
    if (action === "list" && !app) { for (const id of listApproved(path)) log(id); return 0; }
    if (!app || !["allow", "revoke"].includes(action)) throw new Error(`usage: openskydive trust allow|revoke ${os.appIdUsage} | list`);
    const id = bundleIdOf(app, os);
    if (action === "allow") {
      if (!approve(id, path)) throw new Error(`${id} is high risk (a browser, password manager or terminal); OpenSkydive does not control it`);
      log(`allowed: ${id}`);
    } else {
      log(revoke(id, path) ? `revoked: ${id}` : `${id} was not allowed`);
    }
    return 0;
  } catch (e) {
    console.error(`openskydive trust: ${e.message}`);
    return 2;
  }
}

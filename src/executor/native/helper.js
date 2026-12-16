// Where the native helper lives and how it starts, per platform (src/platform/): on macOS the
// OpenSkydiveNative.app bundle, started through LaunchServices; on Windows openskydive-native.exe,
// spawned detached and hidden (docs/windows-executor.md). Discovery order is in the platform module.
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { platform } from "../../platform/index.js";

export const HELPER = platform.helperName;
export const DEFAULT_SOCKET = platform.defaultSocket();

const here = dirname(fileURLToPath(import.meta.url));
// src/executor/native -> service root (repo root, or <App>/Contents/Resources/service)
const serviceRoot = resolve(here, "../../..");

export function helperCandidates(explicit, os = platform) {
  return os.helperCandidates(explicit, os.name === "darwin" ? serviceRoot.replaceAll("\\", "/") : serviceRoot);
}

// First candidate that exists, or null.
export function findHelper(explicit, exists = existsSync, os = platform) {
  if (explicit) return exists(explicit) ? explicit : null;
  return helperCandidates(undefined, os).find((p) => exists(p)) ?? null;
}

// Start the helper hidden and without activating it; resolves once it is on its way.
export function launchHelper(path, run, { socket, os = platform } = {}) {
  return run ? os.launchHelper(path, { socket }, run) : os.launchHelper(path, { socket });
}

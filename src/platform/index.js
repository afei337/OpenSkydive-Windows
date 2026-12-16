// The running operating system's side of the service. Modules ask `platform` instead of testing
// process.platform themselves; darwin.js keeps the macOS behaviour, win32.js is wave 1 of Windows
// (docs/windows-executor.md). Tests import either one directly to check it on any host.
import { darwin } from "./darwin.js";
import { win32 } from "./win32.js";

export const platform = process.platform === "win32" ? win32 : darwin;
export { darwin, win32 };

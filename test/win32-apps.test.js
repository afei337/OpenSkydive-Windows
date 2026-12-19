import test from "node:test";
import assert from "node:assert/strict";
import { findStartApp } from "../src/platform/win32-apps.js";

test("findStartApp matches Start menu names by prefix, so 微信 does not pick 企业微信", async () => {
  let command = "";
  const out = await findStartApp("微信", { run: (exe, args, opts, cb) => { command = args.at(-1); cb(null, "D:\\Program Files\\Tencent\\Weixin\\Weixin.exe\r\n"); } });
  assert.equal(out, "D:\\Program Files\\Tencent\\Weixin\\Weixin.exe");
  assert.match(command, /Name -like "\$n\*"/);
  assert.ok(!command.includes('Name -like "*$n*"'));
  assert.match(command, /'微信' 'weixin' 'wechat'/);
  assert.ok(command.indexOf("Get-Process -Name $p") < command.indexOf("Get-StartApps"), "process aliases are checked before the slow Start menu query");
});

test("findStartApp keeps exact Start menu names for 企业微信 and skips paths, AUMIDs and failed lookups", async () => {
  let command = "";
  const out = await findStartApp("企业微信", { run: (exe, args, opts, cb) => { command = args.at(-1); cb(null, "D:\\WXWork\\WXWork.exe\n"); } });
  assert.equal(out, "D:\\WXWork\\WXWork.exe");
  assert.match(command, /'企业微信'$/);
  let called = 0;
  const run = (exe, args, opts, cb) => { called++; cb(null, ""); };
  assert.equal(await findStartApp("C:\\Apps\\x.exe", { run }), null);
  assert.equal(await findStartApp("Microsoft.WindowsCalculator_8wekyb3d8bbwe!App", { run }), null);
  assert.equal(called, 0);
});

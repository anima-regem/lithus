import assert from "node:assert/strict";
import { mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { loadConfig, regenerateToken, saveConfig } from "../src/config.js";

test("defaults are created once and settings survive reloading the overridden directory", async (t) => {
  const dir = await mkdtemp(join(homedir(), ".lithus-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const previousDir = process.env.LITHUS_CONFIG_DIR;
  process.env.LITHUS_CONFIG_DIR = dir;
  t.after(() => {
    if (previousDir === undefined) delete process.env.LITHUS_CONFIG_DIR;
    else process.env.LITHUS_CONFIG_DIR = previousDir;
  });
  const defaults = loadConfig();
  assert.deepEqual(defaults, {
    port: 8765, token: defaults.token, autoCopyOtp: true, soundEnabled: true, mutedApps: [],
  });
  assert.match(defaults.token, /^[0-9a-f]{32}$/);
  assert.equal(loadConfig().token, defaults.token);
  const updated = { ...defaults, token: regenerateToken(), autoCopyOtp: false, mutedApps: ["example.app"] };
  assert.notEqual(updated.token, defaults.token);
  saveConfig(updated);
  assert.deepEqual(loadConfig(), updated);
  assert.equal((await stat(join(dir, "config.json"))).mode & 0o777, 0o600);
});

test("rejects malformed configuration JSON", async (t) => {
  const dir = await mkdtemp(join(homedir(), ".lithus-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(join(dir, "config.json"), "{");
  assert.throws(() => loadConfig(dir), SyntaxError);
});

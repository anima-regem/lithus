import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { loadConfig, regenerateKey, saveConfig } from "../src/config.js";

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
    port: 8765, key: defaults.key, autoCopyOtp: true, soundEnabled: true, autoSendClipboard: true, mutedApps: [],
  });
  assert.match(defaults.key, /^[\w-]{43}$/);
  assert.equal(loadConfig().key, defaults.key);
  const updated = { ...defaults, key: regenerateKey(), autoCopyOtp: false, mutedApps: ["example.app"] };
  assert.notEqual(updated.key, defaults.key);
  saveConfig(updated);
  assert.deepEqual(loadConfig(), updated);
  assert.equal((await stat(join(dir, "config.json"))).mode & 0o777, 0o600);
});

test("replaces legacy pairing credentials without losing settings", async (t) => {
  const dir = await mkdtemp(join(homedir(), ".lithus-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(join(dir, "config.json"), JSON.stringify({ token: "a".repeat(32), soundEnabled: false }));
  const config = loadConfig(dir);
  assert.match(config.key, /^[\w-]{43}$/);
  assert.equal(config.soundEnabled, false);
  assert.equal(Object.hasOwn(JSON.parse(await readFile(join(dir, "config.json"), "utf8")), "token"), false);
});

test("rejects malformed configuration JSON", async (t) => {
  const dir = await mkdtemp(join(homedir(), ".lithus-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(join(dir, "config.json"), "{");
  assert.throws(() => loadConfig(dir), SyntaxError);
});
